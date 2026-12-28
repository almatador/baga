# BAGAZA — Implementation Status

> **Current release scope (approved 2026-12-11):** WhatsApp-only customer sales,
> COD-only collection for new orders, and no commission system. This document
> contains historical descriptions of prepaid payment functionality; payment
> records and reusable code remain, but they are not release requirements.

Last reviewed: 2026-12-26 (WhatsApp local receiving update; sections below remain historical snapshots)

> **WhatsApp update 2026-12-26:** official Meta inbound webhook → durable worker → Arabic admin Inbox verified on the local development machine with a real message. Migration 004 was applied manually to the local dev DB only and is still outside `prisma/migrations/`. Live sending stays disabled; secret rotation and `WHATSAPP_META_ACCESS_TOKEN` are pending, and isolated Staging/Production validation has not run. Current verification: build, lint, SPA syntax, and **30 files / 326 tests** pass. Older status/test figures below are historical.

> Current correction: historical database and browser smoke results below are
> not evidence of the current Staging environment. Prisma migrations/seeding are
> disabled, and no current Staging DB or backup/restore drill is verified.

This file is the honest scoreboard: what is **done and verified**, what is
**built but not yet proven**, and what is **not started**.

---

## 1. Where we are

The backend plus the admin SPA now run the full operating loop:

> publish a product → receive an order from WhatsApp (DM or group) → ask for the
> missing colour/size → ask for the address → approve → reserve stock → prepare →
> assign a courier → deliver with cash collection → post the ledger → settle the
> courier → accept a return (refund + restock) → export the books.

Verification on 2026-11-15:

- `npm run build` — clean.
- `npx vitest run` — **147 tests green** (7 files).
- `npx tsx scripts/smoke-commerce.ts` — **60 checks green** against the
  real database, including conversational intake, idempotency, returns, payment
  intents, notifications, image upload, CSV exports, metrics and distribution caps.
- `npx tsx scripts/smoke-admin.ts` — SPA + auth + metrics served.

---

## 2. Done and verified

### 2.1 Foundation

- [x] Repository cleaned: 426 dead files removed.
- [x] Migrations, additive only, **zero DROP**:
      `20261114000000_baseline`, `20261114010000_auth_and_commerce_core`,
      `20261115000000_operations_extensions`.
- [x] Applied to the production database; `prisma generate` clean.
- [x] Rotated `JWT_SECRET`; removed `.env.development` / `.env.production`.
- [x] Backup artefacts in `backups/`, reference schema in `docs/archive/`.

### 2.2 Auth & security

- [x] Users, roles, permissions, sessions, audit logs.
- [x] Access token (15 min) + rotating refresh token (30 days, hashed at rest).
- [x] 5 failed logins → 15-minute lock.
- [x] Password change / deactivation revokes active sessions.
- [x] **56 permissions**; route→permission map tested by `tests/route-permissions.test.ts`.
- [x] Public payment webhooks are **outside** the authenticated tree and verify an
      HMAC-SHA256 of the raw body in constant time.
- [x] Uploads are validated by magic bytes (JPEG/PNG/WebP), not by `Content-Type`.
- [x] Rate limiting, Helmet, CORS registered in `src/app.ts`.

### 2.3 Catalog, stock & media

- [x] Products with code, brand, material, status, promotional price.
- [x] Variants (colour + size) with unique SKU generation.
- [x] Stock movements ledger (`reserve` / `release` / `sale` / `return_in` / …).
- [x] `SELECT … FOR UPDATE` on the variant row.
- [x] Publish text always contains the product code (single renderer).
- [x] **Image upload** (`POST /products/:id/images/upload`, multipart) with
      `@fastify/multipart`, disk storage under `UPLOAD_DIR`, served at `/uploads`,
      absolute URLs through `PUBLIC_BASE_URL`; deleting a row deletes the file.
- [x] Uploaded images are automatically included in the WhatsApp broadcast.

### 2.4 Orders

- [x] `orders` + `order_items` with price snapshots.
- [x] Four independent state axes; explicit transition table; history rows.
- [x] Legacy columns mirrored from item #1.
- [x] Approve → reserve; cancel → release; deliver → sale.
- [x] **Compare-and-set** on approve / cancel / advance / dispatch / deliver /
      fail / supplier-response: concurrent requests lose cleanly with `409`.
- [x] **Idempotency-Key** on `POST /orders` (unique index + replay → `200`).
- [x] Supplier confirmation endpoints.
- [x] **Returns** (`POST /orders/:id/return`): delivered → returned, optional
      restock (`return_in`), refund posting, `order_returns` audit row.
      Repeated returns are rejected with `409`.

### 2.5 Money, payments & couriers

- [x] All money is `DECIMAL(10,2)` + `Prisma.Decimal`.
- [x] Ledger for third-party balances; revenue/cost from snapshots.
- [x] COD collection and courier settlements (over-settlement → `409`).
- [x] **Payment intents** (`payment_intents`) for prepaid money:
      create → pending, provider-agnostic (`instapay`, `vodafone_cash`, `fawry`,
      `paymob`, `stripe`, `manual`), manual confirmation or signed webhook.
      Marking paid is compare-and-set and posts cash exactly once.
- [x] **Webhook** `POST /webhooks/payments/:provider` with HMAC verification,
      idempotent replay, `paid` / `failed` handling.
- [x] **CSV exports** with UTF-8 BOM and formula-injection protection:
      `/finance/export/orders.csv`, `/ledger.csv`, `/returns.csv`.
- [x] Dashboards: `/dashboard/summary`, `/finance/balances`, `/analytics/summary`.

### 2.6 WhatsApp

- [x] Transport-agnostic inbound handler, idempotent by `wa_message_id`.
- [x] Deterministic intake (no LLM); price never read from the message.
- [x] **Multi-turn conversations** (`whatsapp_conversations`, keyed by phone,
      30-minute TTL):
      asks for the missing colour/size using the real catalog options, asks for
      the address before creating a DM order, accepts a new order while waiting,
      honours “إلغاء”, and never turns a pricing question into an order.
- [x] Group messages create the order immediately and promise a private follow-up;
      DMs collect the address first.
- [x] `POST /whatsapp/simulate` runs the exact production code path.
- [x] Offline simulation and deterministic inbound handler.
- [ ] Official Meta Cloud API provider wiring: provider interface, mock adapter,
      text/template request builder, signature/challenge verification and event
      normalizer are implemented and offline-tested; webhook route, durable
      inbox/outbox, workers, admin conversation UI and real delivery are not.
- [x] Broadcast queue: leases, retries, circuit breaker, per-target
      `daily_cap` / `cooldown_seconds` / `rate_limit_per_min` with explicit
      `skipped` reasons and `nextRunAt`.

### 2.7 Operations & UI

- [x] `GET /health` real DB check; `GET /metrics` Prometheus text (optional bearer token).
- [x] Admin notifications (`admin_notifications`) emitted on new order, return,
      delivery failure and supplier problem; list / unread count / mark read.
      The SPA polls the unread badge every 30 seconds.
- [x] **Admin SPA** (`/admin/`): Arabic RTL, login, dashboard, orders (filters,
      details, approve/cancel/advance/assign/dispatch/return, payment intents),
      products (search, publish preview, image upload), notifications, finance
      (balances, ledger, CSV downloads), WhatsApp simulator + event log.
- [x] Dockerfile + entrypoint; startup migrations reject, direct Prisma uses a
      fail-closed config gate, and the approved runner is read-only only.
- [x] `ecosystem.config.cjs` for PM2 (API + worker).
- [ ] CI/release workflows: no `.github/workflows` files were found during the
      2026-12-12 repository review; this historical claim is unverified.
- [x] Docs: RUNBOOK, DEPLOYMENT, api, architecture, database.

---

## 3. Built but not yet proven

| Area | Status | What is missing |
| --- | --- | --- |
| Meta WhatsApp | Provider primitives only; live worker disabled | Complete durable inbox/outbox + route/API/UI; provision Meta app/phone/secrets/templates and prove a Staging round trip |
| Payment providers | Historical provider-agnostic intents + signed webhook | Out of current COD-only release scope; no credentials or sandbox required |
| Supplier confirmation | Endpoints + statuses + notifications | Not exercised against a real supplier |
| Circuit breaker | Implemented | Not yet tripped by a failing real group |
| Frontend | Admin SPA complete | No customer-facing storefront (one-store WhatsApp business) |
| Automated backups | Manual scripts | A scheduled job owned by the hosting account |

---

## 4. Deliberately not built

- **LLM in the order path.** The parser stays deterministic; an LLM could only
  propose a match later.
- **Multi-store / SaaS.** One store, no `store_id`.
- **Customer status bot beyond ordering.** The bot answers, clarifies and cancels;
  order-status questions are still handled by the team.
- **Full double-entry accounting.** The ledger tracks third-party balances only.

---

## 5. Invariants that must not regress

1. No `DROP` / destructive migration without a backup and explicit approval.
2. Money is `DECIMAL(10,2)` + `Prisma.Decimal`. Never `Number()` arithmetic.
3. `orders` is the source of truth; legacy columns are mirrors of item #1.
4. Stock changes only through `stock_movements`, inside a transaction.
5. Reservations are created on approval, consumed on delivery, released on cancel — once.
6. The publish message always contains the product code.
7. Intake never trusts a price from the message and never guesses colour/size.
8. Couriers can only touch their own deliveries; identity comes from the token.
9. Idempotency: `wa_message_id`, `orders.idempotency_key`, payment intent status,
   distribution idempotency keys.
10. Payment webhooks must verify the HMAC before touching money.
11. `npx vitest run`, `npm run build`, `smoke-commerce.ts` and `smoke-admin.ts`
    stay green.

---

## 6. Verification commands

```powershell
cd bagaza-backend
npm run build
npx vitest run
npm run smoke:auth
npm run smoke:commerce
npm run smoke:admin
```

---

## 7. What the owner needs to do

1. Change the initial admin password.
2. Provision an official Meta WhatsApp Business app, dedicated number, phone-number ID,
   supported Graph API version, scoped token, App Secret, webhook verify token,
   approved templates, public HTTPS callback, and a Staging recipient. Keep live
   delivery disabled until the durable outbox and webhook verification pass.
3. Confirm account eligibility and the supported Meta Groups API before migrating
   legacy group distribution. Do not enable Baileys or unofficial automation.
4. Set `PUBLIC_BASE_URL` so uploaded images get absolute URLs in WhatsApp.
5. Open `/admin/` and confirm the SPA loads behind the real domain/HTTPS.

Online payment provider credentials and `PAYMENT_WEBHOOK_SECRET` are not
required for the current COD-only release. Historical payment reconciliation
remains available for existing records.
