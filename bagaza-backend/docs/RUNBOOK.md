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
| WhatsApp number | — | Dedicated Meta WhatsApp Business Platform number; official inbound receiving is verified on local development, live sending remains disabled |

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

Migrations are forward-only and already applied to the current database.

For a brand-new **empty** database (for example a new Railway MySQL service),
use the guarded one-time bootstrap in [`RAILWAY.md`](./RAILWAY.md):
`npx tsx scripts/bootstrap-fresh-database.ts --apply` with
`BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true`. It applies the schema snapshot
`prisma/bootstrap/fresh-install.sql`, refuses any non-empty schema, and is never
run at application startup. Do not use it on an existing database.

For other databases, migration commands remain disabled in the approved
workflow. Do not run direct Prisma migration or database mutation commands until
the Staging gate and a separately approved procedure are available. See
`docs/database.md` for the required explicit identity and why alternate Prisma
configs are unsupported.
For non-connecting schema validation/generation, provide a synthetic local
`DATABASE_URL`; never source it implicitly from `.env` for migration work.

Two migrations exist:

| Migration | What it does |
| --- | --- |
| `20261114000000_baseline` | freezes the legacy 37-table schema |
| `20261114010000_auth_and_commerce_core` | adds auth, variants, order items, history, deliveries, settlements, ledger, WhatsApp tables |
| `20261115000000_operations_extensions` | adds conversation state, notifications, returns, payment intents, order idempotency |

**Policy:** never edit an applied migration. Add a new one. No `DROP` without a
written backup and explicit approval.

### 3.2 Seed

`npm run db:seed` is disabled. Direct seed execution fails closed until a
protected Staging-only seed runner exists. The seed never generates or prints
an initial password; a future approved runner must inject one through a
protected environment.

```powershell
npm run db:seed
```

Creates:

- 56 permissions (`src/core/security/permissions.ts` is the source of truth)
- roles `admin` and `delivery_agent`
- the first `admin` user, **only if it does not exist**

Re-running the seed never overwrites an existing admin password.

### 3.3 Read-only Staging preflight

After an isolated Staging target and credentials are provisioned, use:

```powershell
npm run staging:preflight
npm run prisma:staging:status
```

These commands were not run in this task. `db-inspect.mjs` and
`snapshot-data.mjs` are disabled; the latter exported customer/order PII and is
not a backup.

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
npx vitest run          # offline unit/route tests
npm run build           # type-check must stay clean
```

Credentialed smoke tests may connect only to explicitly verified Staging. They
reject password command-line arguments and require a hidden prompt or protected
`STAGING_ADMIN_PASSWORD`.

```powershell
npm run smoke:auth
npm run smoke:commerce
npm run smoke:admin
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

It removes its tagged synthetic rows in `finally`. This harness is destructive
within that disposable Staging schema and must not be run without explicit
Staging owner approval.

**Rule:** run the smoke script after any change to orders, stock, ledger,
deliveries, settlements, intake or distribution.

---

## 6. WhatsApp worker

### 6.1 Offline tests and simulation

Provider behavior is tested with fake fetch and mock providers through Vitest;
these tests make no network calls. The worker exits disabled unless the official
Meta provider is explicitly enabled, and its live-send flag defaults to false.
The authenticated `/whatsapp/simulate` route is unavailable in Production and
can create business records in Development/Staging; use an isolated disposable
Staging target for end-to-end simulation:

```powershell
curl.exe -X POST http://localhost:3000/whatsapp/simulate `
  -H "Authorization: Bearer <admin-token>" `
  -H "Content-Type: application/json" `
  -d '{\"text\":\"عايزة BGZ-P12 أسود مقاس 30cm\",\"chat_jid\":\"201012345678@s.whatsapp.net\"}'
```

The response contains the handler result and the exact text the customer would
receive. Replaying the same `wa_message_id` returns `{"status":"duplicate"}`.

### 6.2 Official Meta integration

The unofficial Baileys live path has been removed. The public signed webhook,
durable inbox/outbox, retry/status processing, and Arabic admin inbox are
implemented. On local development the WhatsApp schema was applied manually and
real Meta inbound webhooks and the admin Inbox were verified on 2026-12-26; the
schema file is still outside `prisma/migrations/`. Live sending remains
disabled (`WHATSAPP_LIVE_SEND_ENABLED=false`). Before Staging/Production use,
the owner must approve the migration path, retention periods, Meta credentials
(rotated App Secret plus `WHATSAPP_META_ACCESS_TOKEN`), and isolated Staging
validation. Follow `docs/WHATSAPP-SETUP-GUIDE.md` and
`docs/WHATSAPP-OPERATIONS.md`. A successful HTTP request is only `accepted`;
delivery is shown only after a provider status callback.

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
| Create a prepaid intent (legacy records only) | `POST /payments/orders/:id/intents {provider, amount}`; rejected for COD orders |
| Confirm a historical prepaid intent | `POST /payments/intents/:reference/paid` |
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

Release scope: WhatsApp is the only customer-facing sales channel; COD is the
only method for new orders. For COD, the due amount is `orders.total_price`, the
courier receipt is `deliveries.collected_amount`, and the outstanding amount is
due minus collected. No commissions or online payment gateway setup is part of
release acceptance. The detailed lifecycle and reconciliation smoke must run on
isolated staging only.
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
Group broadcast through the legacy worker is disabled. Meta now documents an
official Groups API; confirm account eligibility, supported operations, and
approval before designing a replacement for the legacy distribution path.

---

## 9. Connection-limit note (Clever Cloud / shared MySQL)

The managed MySQL plan allows very few simultaneous connections (observed:
`max_user_connections = 5`). Symptoms: intermittent `500`s (for example
`/dashboard/summary`), `max_user_connections` / `Too many connections`, or
timeouts under load. `connection_limit` in Prisma is **per client process**:
`connection_limit=5` in `DATABASE_URL` lets the API and the WhatsApp worker open
up to ten sessions and collide with the shared account cap.

- Use the shared Prisma singleton (`src/core/database/index.ts`). Never
  `new PrismaClient()` in request paths or scripts — the smoke scripts already do
  this on purpose.
- `src/core/database/connection-url.ts` caps each process pool. Default is `2`
  per process; `ecosystem.config.cjs` sets `PRISMA_CONNECTION_LIMIT=3` for
  `bagaza-api` and `1` for `bagaza-worker` (total `4`, leaving one connection of
  the 5-connection budget for a preflight or read-only script).
- Keep `DATABASE_URL`'s `connection_limit` at `2` (or lower) for Prisma
  CLI/tools. The runtime cap still applies if a shared `.env` keeps `5`.
- Do not run the API, the WhatsApp worker, and a smoke/preflight script at the
  same time against the same small instance unless the limit allows it.
- Interactive transactions use `TRANSACTION_OPTIONS` from
  `src/core/database/prisma.ts` (`maxWait: 10s`, `timeout: 20s`) instead of
  Prisma's 2s/5s defaults: one order creation is 10+ round-trips through the
  Clever Cloud proxy, and aborting halfway is worse than waiting.
- If a request fails with `Transaction already closed` or the connector error
  `P1001`/`P2010`, it is the link, not the business logic — retry after the
  database page in the console goes green.

### 9.1 Verify the limit and current connections (read-only)

Run these only against isolated development/Staging credentials; they do not
modify data or print secrets:

```sql
SHOW VARIABLES LIKE 'max_user_connections';
SHOW VARIABLES LIKE 'max_connections';
SELECT COUNT(*) AS app_connections
FROM information_schema.PROCESSLIST
WHERE USER = 'YOUR_DB_USER';
-- If the account can read mysql.user (admin/DBA only):
SELECT user, host, max_user_connections
FROM mysql.user
WHERE user = 'YOUR_DB_USER';
```

### 9.2 Safely raising the limit on isolated development/Staging

Prefer provider-side sizing (Clever Cloud console/plan) or a DBA-approved
per-user change; never apply these to Production without owner approval and a
verified backup. Raising `max_user_connections` needs MySQL admin privileges, so
the application user cannot do it itself:

```sql
-- DBA/admin only; replace placeholders with the isolated dev/Staging identity.
ALTER USER 'YOUR_DB_USER'@'YOUR_HOST' WITH MAX_USER_CONNECTIONS 10;
```

If the managed plan cannot raise the cap, rely on the bounded pools above
(API `3` + worker `1`) and keep ad-hoc scripts stopped while the API and worker
are running.

### 9.3 Apply and verify with PM2 (development/Staging)

Confirm `.env` still has `WHATSAPP_LIVE_SEND_ENABLED=false` (do not rewrite
`.env` for the pool fix; `PRISMA_CONNECTION_LIMIT` is already provided by
`ecosystem.config.cjs`). Then:

```bash
npm run build
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 status
pm2 logs bagaza-api --lines 50 --nostream   # expect no max_user_connections
```

Verify `GET /health` returns `200`, an authenticated `GET /dashboard/summary`
returns `200`, and `GET /whatsapp/health` reports the expected flags and worker
status. Watch for PM2 restart loops (`↺` count) before considering the change
successful.

---

## 10. Backup and restore

Before any migration that touches existing data, require a provider-managed
encrypted backup and a successful isolated restore drill.

The old local JSON snapshot is disabled and is not database backup evidence.
No current Staging backup/restore drill is verified. See
`docs/STAGING-PROVISIONING.md`.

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
| Worker exits 78 | Meta provider is not explicitly enabled | set `WHATSAPP_PROVIDER=meta-cloud-api` and `WHATSAPP_META_ENABLED=true` only in an approved environment after schema/Staging gates; never use Baileys |
| WhatsApp webhook `401` | App Secret mismatch or body re-serialised | update rotated `WHATSAPP_META_APP_SECRET` (canonical) and preserve raw request body |
| WhatsApp Inbox `503 SCHEMA_NOT_READY` | target DB lacks schema 004 | apply only through the approved migration path for that environment |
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
2. الترحيلات معطلة في مسار المشروع المعتمد؛ لا تشغّل `prisma migrate` أو `db seed` حتى اعتماد إجراء Staging منفصل.
3. `npm run dev` — وتأكد من `GET /health`.
4. `npx vitest run` للاختبارات. لا تعمل smoke إلا على Staging موثق؛ لا تمرر كلمة مرور في CLI.
5. واتساب الرسمي يستقبل الرسائل ويعرضها في Inbox محليًا فقط عبر Quick Tunnel مؤقت؛ الإرسال الحقيقي معطّل. لا تفعّل الإرسال قبل تدوير App Secret وإضافة access token واعتماد migration/Staging/HTTPS دائم.
6. غيّر باسورد الأدمن بعد أول دخول. لا ترفع `.env` ولا مجلد الجلسة على git.
7. واجهة الإدارة جاهزة على `http://localhost:3000/admin/` (عربي RTL): طلبات،
   اعتماد/إلغاء/مرتجعات، منتجات ورفع صور، إشعارات، مالية وتصدير CSV، ومحاكاة واتساب.
8. تحقق الواجهة على Staging: `npm run smoke:admin`؛ أدخل كلمة المرور في prompt مخفي أو عبر secret manager.
9. النشر: راجع `docs/DEPLOYMENT.md` (Docker أو PM2)، واضبط `PUBLIC_BASE_URL`
   و`PAYMENT_WEBHOOK_SECRET` و`METRICS_TOKEN` عند الحاجة.
