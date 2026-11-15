# BAGAZA — Runbook

Everything an operator needs to install, migrate, run, test and troubleshoot the
backend. Arabic summary at the end. Commands are PowerShell-friendly.

---

## 1. Prerequisites

| Requirement | Version | Notes |
| --- | --- | --- |
| Node.js | 20 LTS or newer | `node -v` |
| npm | 10+ | ships with Node |
| MySQL | 8.0+ | managed Clever Cloud instance is what we use today |
| WhatsApp bot number | — | a dedicated SIM/phone for Baileys |

No Docker is required for the current database (it is remote). Tests run entirely
in-process with mocked Prisma; the smoke scripts hit the real database.

---

## 2. Install

```powershell
cd bagaza-backend
npm install
Copy-Item .env.example .env
```

Edit `.env`:

```ini
DATABASE_URL="mysql://USER:PASSWORD@HOST:3306/DATABASE?connection_limit=5"
JWT_SECRET="<64+ random characters>"
```

Generate a secret:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

> **Never commit `.env`.** It is git-ignored. `.env.development` / `.env.production`
> were removed on purpose: one file per machine, no silent overrides.

---

## 3. Database

### 3.1 Apply migrations

Migrations are forward-only and already applied to the current database. To
apply them to a fresh database:

```powershell
npx prisma migrate deploy
npx prisma generate
```

Two migrations exist:

| Migration | What it does |
| --- | --- |
| `20261114000000_baseline` | freezes the legacy 37-table schema |
| `20261114010000_auth_and_commerce_core` | adds auth, variants, order items, history, deliveries, settlements, ledger, WhatsApp tables |
| `20261115000000_operations_extensions` | adds conversation state, notifications, returns, payment intents, order idempotency |

**Policy:** never edit an applied migration. Add a new one. No `DROP` without a
written backup and explicit approval.

### 3.2 Seed

```powershell
npm run db:seed
```

Creates:

- 56 permissions (`src/core/security/permissions.ts` is the source of truth)
- roles `admin` and `delivery_agent`
- the first `admin` user, **only if it does not exist**

If `SEED_ADMIN_PASSWORD` is unset the seed prints a generated password **once**.
Copy it, log in, then change it:

```powershell
# PATCH /users/1  { "password": "<new long password>" }
```

Re-running the seed never overwrites an existing admin password.

### 3.3 Inspect without `prisma db pull`

`prisma db pull` hangs against this instance. Use:

```powershell
node scripts/db-inspect.mjs
node scripts/snapshot-data.mjs   # JSON snapshot into backups/
```

---

## 4. Run the API

```powershell
npm run dev      # tsx watch
npm run build    # tsc → dist/
npm start        # node dist/server.js
```

Default address: `http://localhost:3000`.

Health check (public, never requires a token):

```powershell
curl.exe http://localhost:3000/health
# {"success":true,"status":"ok","service":"bagaza-backend","database":"ok",...}
```

`database: "down"` (HTTP 200, `status: "degraded"`) means the API is alive but the
MySQL connection failed — check `DATABASE_URL`, IP allow-list, and the
connection limit.

Swagger UI is registered by `registerSwagger` (see `src/core/plugins/swagger.ts`).

The admin SPA is served by the same process:

- `http://localhost:3000/` → redirects to `/admin/`
- `http://localhost:3000/admin/` → login + operations centre
- `http://localhost:3000/uploads/…` → uploaded product images
- `http://localhost:3000/metrics` → Prometheus text (bearer token if `METRICS_TOKEN` is set)

---

## 5. Tests

```powershell
npx vitest run          # 147 unit/route tests, no database required
npm run build           # type-check must stay clean
```

End-to-end against the real database (creates and removes its own records):

```powershell
npx tsx scripts/smoke-auth.ts
npx tsx scripts/smoke-commerce.ts <admin-password>
npx tsx scripts/smoke-admin.ts <admin-password>
```

`smoke-commerce.ts` proves, in order:

product → variant → SKU → publish (with product code) → DM intake asks for the
address → idempotent replay → address answer creates the order → group intake
creates immediately → cancel message → deterministic intake → manual order →
idempotency-key replay → approval + reservation → receivable ledger → preparing →
ready → assign → dispatch → agent delivery → reservation converted to sale →
agent cash → over-settlement rejected → settlement → return (refund + restock) →
double-return rejected → payment intent → mark paid once → unsigned webhook
rejected → notifications → CSV exports → image upload / static serving / delete →
metrics → group broadcast → worker drains queue → daily cap skips a second post.

`smoke-admin.ts` proves `/admin/` and its assets are served, login works, and
`/metrics` responds.

It cleans up everything it created, in `finally`, even when a check fails.

**Rule:** run the smoke script after any change to orders, stock, ledger,
deliveries, settlements, intake or distribution.

---

## 6. WhatsApp worker

### 6.1 Without WhatsApp (safe default)

```powershell
$env:WHATSAPP_TRANSPORT="mock"
npx tsx scripts/whatsapp-worker.ts
```

This marks the session `connected` and starts the distribution loop. Messages can
be fed through the API instead of a phone:

```powershell
curl.exe -X POST http://localhost:3000/whatsapp/simulate `
  -H "Authorization: Bearer <admin-token>" `
  -H "Content-Type: application/json" `
  -d '{\"text\":\"عايزة BGZ-P12 أسود مقاس 30cm\",\"chat_jid\":\"201012345678@s.whatsapp.net\"}'
```

The response contains the handler result and the exact text the customer would
receive. Replaying the same `wa_message_id` returns `{"status":"duplicate"}`.

### 6.2 Real WhatsApp (Baileys)

1. Install the transport (not installed yet):

   ```powershell
   npm i @whiskeysockets/baileys
   ```

2. Set:

   ```ini
   WHATSAPP_TRANSPORT=baileys
   WHATSAPP_SESSION_LABEL=main
   WHATSAPP_SESSION_DIR=.wa-session-main
   ```

3. Start the worker:

   ```powershell
   npx tsx scripts/whatsapp-worker.ts
   ```

4. Scan the printed QR **once** with the dedicated bot phone.
   Credentials are stored in `WHATSAPP_SESSION_DIR`; keep that folder private and
   out of git.

5. Verify: `GET /whatsapp/sessions` shows `status: "connected"` and the phone number.

**Logged out?** (`401` / `logged out`) delete the session folder and restart to
re-link. The worker updates `whatsapp_sessions.last_error` so the UI can show it.

The worker also polls `distribution_jobs` every 5 seconds and sends queued
broadcasts through the same socket. It never sends more than one job per target
lease (see §8).

---

## 7. Daily operations cheat-sheet

All routes except `/auth/*` and `/health` require
`Authorization: Bearer <access-token>`.

| Task | Call |
| --- | --- |
| Login | `POST /auth/login {login,password}` |
| Refresh | `POST /auth/refresh {refreshToken}` |
| Create product | `POST /products` |
| Add colour/size + stock | `POST /products/:id/variants` |
| Preview publish text | `POST /products/:id/publish {dry_run:true}` |
| Manual order | `POST /orders {customer, items:[{variant_id, quantity}]}` |
| WhatsApp-parsed order | `POST /orders/intake {text, phone}` |
| Approve (reserves stock + receivable) | `POST /orders/:id/approve` |
| Move to preparing / ready | `PATCH /orders/:id {status}` |
| Assign agent | `POST /orders/:id/assign {agent_id}` |
| Dispatch (leaves warehouse) | `POST /orders/:id/dispatch` |
| Agent marks delivered | `POST /agent/orders/:id/delivered {collected_amount}` |
| Agent marks failed | `POST /agent/orders/:id/failed {reason}` |
| Cash handover | `POST /settlements {agent_id, amount}` |
| Return a delivered order | `POST /orders/:id/return {reason, restock, refund_source}` |
| Return history | `GET /orders/:id/returns` |
| Upload a product image | `POST /products/:id/images/upload` (multipart: `file`, optional `color`) |
| Create a prepaid intent | `POST /payments/orders/:id/intents {provider, amount}` |
| Confirm a prepaid intent | `POST /payments/intents/:reference/paid` |
| Payment webhook | `POST /webhooks/payments/:provider` (HMAC `x-bagaza-signature`) |
| Notifications | `GET /notifications`, `POST /notifications/:id/read` |
| Export orders / ledger / returns | `GET /finance/export/{orders,ledger,returns}.csv` |
| Money overview | `GET /finance/balances` |
| Operations landing page | `GET /dashboard/summary` |
| Availability & latency | `GET /health`, `GET /metrics` |
| Queue health | `GET /distribution/queue` |
| Broadcast a product | `POST /distribution/broadcast {product_id, target_ids}` |

### Status model (four independent axes)

| Axis | Values |
| --- | --- |
| `orders.status` | `draft → awaiting_supplier → awaiting_admin → confirmed → preparing → ready → out_for_delivery → delivered` (plus `cancelled`, `returned`) |
| `orders.payment_status` | `unpaid`, `cod_pending`, `paid`, `refunded` (`prepaid` is a `payment_method`, not a status) |
| `orders.supplier_status` | `not_required`, `pending`, `available`, `available_low_qty`, `unavailable`, `price_changed`, `timeout` |
| `deliveries.status` | `assigned`, `picked_up`, `out_for_delivery`, `delivered`, `failed`, `rescheduled` |

Stock is reserved on **approval**, converted to a sale on **delivery**, and
released on **cancel**. Pricing is manual and fixed; money is always
`DECIMAL(10,2)` and computed with `Prisma.Decimal` — never `Number()`.

---

## 8. Distribution queue behaviour

- One job per (idempotency key, target); re-broadcasting the same product on the
  same day is a no-op unless `idempotency_prefix` changes.
- `run_at` schedules the send; agents/workers lease a job for 90 s.
- Failures retry with exponential backoff (`2^n` seconds, capped at 300 s) up to
  `max_attempts` (default 6).
- Target-level circuit breaker: 5 consecutive failures pause that target for
  30 minutes (`platform_targets.circuit_open_until`).
- Inactive targets are skipped at enqueue time and their jobs are cancelled.
- `platform_targets.daily_cap` skips extra broadcasts at enqueue
  (`skipped[].reason = "daily_cap_reached"` with `nextRunAt`) and defers jobs at
  send time.
- `platform_targets.cooldown_seconds` pushes the next run past the cooldown;
  `rate_limit_per_min` defers a job for one minute when the target is saturated.
- The broadcast response returns `queued` and `skipped[]`, so the UI can explain
  exactly why a group was not posted to.

Adding a group: insert a `platform_targets` row with
`platform = 'wa_group'`, `external_id = '<group-jid>@g.us'`, `active = 1`.
For WhatsApp-Baileys the worker needs the same socket to be a member of that group.

---

## 9. Connection-limit note (Clever Cloud)

The managed MySQL plan allows very few simultaneous connections. Symptoms:
intermittent `500`s, `Too many connections`, or timeouts under load.

- Use the shared Prisma singleton (`src/core/database/index.ts`). Never
  `new PrismaClient()` in request paths or scripts — the smoke scripts already do
  this on purpose.
- Keep `connection_limit=5` (or lower) in `DATABASE_URL`.
- Do not run the API, the WhatsApp worker and a smoke script at the same time
  against the same small instance unless the limit allows it.
- Interactive transactions use `TRANSACTION_OPTIONS` from
  `src/core/database/prisma.ts` (`maxWait: 10s`, `timeout: 20s`) instead of
  Prisma's 2s/5s defaults: one order creation is 10+ round-trips through the
  Clever Cloud proxy, and aborting halfway is worse than waiting.
- If a request fails with `Transaction already closed` or the connector error
  `P1001`/`P2010`, it is the link, not the business logic — retry after the
  database page in the console goes green.

---

## 10. Backup and restore

Before any migration that touches existing data:

```powershell
node scripts/snapshot-data.mjs
```

Existing artefacts: `backups/db-snapshot-2026-11.sql` and JSON snapshots in
`backups/`. Restore is manual by design — there is no automated rollback.

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `Invalid environment variables` on boot | missing/short `JWT_SECRET` or `DATABASE_URL` | fix `.env` (min 32 chars) |
| `/health` → `degraded` | DB unreachable / limit reached | check URL, allow-list, `connection_limit` |
| `401` after a password change | sessions are revoked on password change | log in again |
| `403 Insufficient permissions` | role lacks the permission | adjust role grants / `PATCH /users/:id` |
| `409 INVALID_STATUS_TRANSITION` | skipped a step in the order path | follow the table in §7 |
| `409` on settlement | amount exceeds the agent's ledger cash | settle the exact outstanding amount |
| Order intake returns `422` | message has no known product code | publish products first; code is in the publish text |
| Intake returns `needs_info` | colour/size missing | reply with the listed options |
| Publish message has no code | product has no `code` yet | the endpoint assigns `BGZ-P<id>`; pass `code` to choose one |
| Worker says dependency missing | Baileys not installed | `npm i @whiskeysockets/baileys` or use `WHATSAPP_TRANSPORT=mock` |
| QR never appears | `WHATSAPP_TRANSPORT=mock` | set it to `baileys` |
| Webhook `401 INVALID_SIGNATURE` | body was re-serialised or wrong secret | sign the exact raw bytes with `PAYMENT_WEBHOOK_SECRET` |
| Webhook `503 WEBHOOK_NOT_CONFIGURED` | secret unset | set `PAYMENT_WEBHOOK_SECRET` (≥ 16 chars) |
| Upload `400 Unsupported image` | file is not JPEG/PNG/WebP bytes | re-export the image; the check reads magic bytes |
| Upload `413` | file larger than `MAX_UPLOAD_MB` | raise the limit or resize the image |
| `/admin/` → `404` | `public/admin` missing (e.g. bad Docker context) | rebuild the image / restore the folder |
| `/metrics` → `401` | `METRICS_TOKEN` is set | send `Authorization: Bearer <token>` |
| Return `409` | order is not `delivered` or already returned | returns only apply to delivered orders |

---

## 12. Deployment

See `docs/DEPLOYMENT.md` for Docker, PM2, Nginx, GitHub Actions, webhooks,
uploads, health/metrics scraping and the post-deploy checklist.

---

## 13. ملخص عربي سريع

1. `npm install` ثم انسخ `.env.example` إلى `.env` واضبط `DATABASE_URL` و`JWT_SECRET`.
2. `npx prisma migrate deploy` ثم `npm run db:seed` (يطبع باسورد الأدمن مرة واحدة).
3. `npm run dev` — وتأكد من `GET /health`.
4. `npx vitest run` للاختبارات، و`npx tsx scripts/smoke-commerce.ts <باسورد-الأدمن>` للفحص الكامل.
5. البوت: `npm i @whiskeysockets/baileys` ثم `WHATSAPP_TRANSPORT=baileys` وشغّل
   `npx tsx scripts/whatsapp-worker.ts` وامسح الـ QR من رقم البوت مرة واحدة.
   للتجربة بدون واتساب: `WHATSAPP_TRANSPORT=mock` + `POST /whatsapp/simulate`.
6. غيّر باسورد الأدمن بعد أول دخول. لا ترفع `.env` ولا مجلد الجلسة على git.
7. واجهة الإدارة جاهزة على `http://localhost:3000/admin/` (عربي RTL): طلبات،
   اعتماد/إلغاء/مرتجعات، منتجات ورفع صور، إشعارات، مالية وتصدير CSV، ومحاكاة واتساب.
8. للتحقق من الواجهة: `npx tsx scripts/smoke-admin.ts <باسورد-الأدمن>`.
9. النشر: راجع `docs/DEPLOYMENT.md` (Docker أو PM2)، واضبط `PUBLIC_BASE_URL`
   و`PAYMENT_WEBHOOK_SECRET` و`METRICS_TOKEN` عند الحاجة.
