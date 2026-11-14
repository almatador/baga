# BAGAZA — Implementation Status

Last updated: 2026-11-14

This file is the honest scoreboard: what is **done and verified**, what is
**built but not yet proven**, and what is **not started**.

---

## 1. Where we are

The backend now runs the complete vertical slice of the business:

> publish a product → receive an order from WhatsApp → approve → reserve stock →
> prepare → assign a courier → deliver with cash collection → post the ledger →
> settle the courier's cash.

Everything above is exercised end-to-end against the **real database** by
`scripts/smoke-commerce.ts` (36 checks, all passing) and by 135 automated
unit/route tests (`npx vitest run`). `npm run build` is clean.

---

## 2. Done and verified

### 2.1 Foundation

- [x] Repository cleaned: 426 dead files removed (empty JS/TS stubs, backups,
      duplicated schema, `dist`, `coverage`).
- [x] Legacy schema frozen in migration `20261114000000_baseline`.
- [x] Commerce/auth schema added in `20261114010000_auth_and_commerce_core`
      (55 Prisma models total, **zero DROP statements**).
- [x] Applied to the production database; `prisma generate` clean.
- [x] Rotated `JWT_SECRET`; removed `.env.development` / `.env.production`.
- [x] Backup artefacts: `backups/db-snapshot-2026-11.sql`, JSON snapshots,
      archived reference schema in `docs/archive/`.

### 2.2 Auth & security

- [x] `auth_users`, `auth_roles`, `auth_permissions`, `auth_sessions`, audit logs.
- [x] Access token (15 min) + rotating refresh token (30 days, hashed at rest).
- [x] 5 failed logins → 15-minute lock.
- [x] Password change / deactivation revokes active sessions.
- [x] One query validates session + user status per request (latency fix).
- [x] 51 permissions, route→permission map covered by `tests/route-permissions.test.ts`.
- [x] Agent portal identity always comes from the token, never from the body/URL.
- [x] Rate limiting, Helmet, CORS registered in `src/app.ts`.

### 2.3 Catalog & stock

- [x] Products with code, brand, material, status, promotional price.
- [x] Variants (colour + size) with unique SKU generation, buy/sell price.
- [x] Stock movements ledger (`stock_movements`) for receive / adjust / reserve /
      release / sale / return / damage.
- [x] `SELECT … FOR UPDATE` on the variant row; guarded atomic updates.
- [x] Publish text always contains the product code; single renderer shared by
      preview and distribution (`publish.service.ts`).
- [x] Inventory endpoints for variant stock and movement history.

### 2.4 Orders

- [x] `orders` + `order_items` with price snapshots (cost, sell, total).
- [x] Four independent state axes: `status`, `payment_status`,
      `supplier_status`, `deliveries.status`.
- [x] Explicit transition table; illegal jumps → `409 INVALID_STATUS_TRANSITION`.
- [x] `order_status_history` written for every transition, with actor + reason.
- [x] Legacy `product_id` / `quantity` / `total_price` kept in sync from the
      first item (dual-write, backward compatible).
- [x] Approve → reserve stock + open customer receivable.
- [x] Cancel → release reservation exactly once (idempotent).
- [x] Supplier confirmation endpoints (`supplier-request` / `supplier-response`).

### 2.5 Money & couriers

- [x] All money is `DECIMAL(10,2)` + `Prisma.Decimal`; `Number()` is banned in
      money paths (enforced by `tests/commerce-core.test.ts`).
- [x] Ledger (`ledger_entries`) is the only source of third-party balances:
      customer receivables, supplier payables, courier cash.
- [x] Revenue and cost come from order item snapshots, not from the ledger.
- [x] COD: delivery collects cash and debits `agent_cash:<id>`.
- [x] Settlements are capped by the courier's ledger balance; over-settlement is
      rejected with `409`.
- [x] Dashboards: `/dashboard/summary`, `/finance/balances`, `/analytics/summary`.
- [x] Courier management: list/create/update agents, reassign a delivery.
- [x] Agent portal: own orders only, summary, pickup, delivered, failed.

### 2.6 WhatsApp

- [x] Transport-agnostic inbound handler (`inbound.service.ts`):
      idempotency via `whatsapp_events.wa_message_id`, phone normalisation,
      intake, customer confirmation, outbound logging.
- [x] Deterministic intake v0 (`intake.parser.ts`, pure, no LLM):
      code + colour + size matching, Arabic orthography folding, Arabic-Indic
      digits, quantity parsing, asks for missing fields instead of guessing.
- [x] **Price is never read from the customer message.**
- [x] `POST /whatsapp/simulate` runs the exact production code path.
- [x] `POST /orders/intake` for manual/API intake (201 / 200 needs_info / 422 ignored).
- [x] Baileys worker (`scripts/whatsapp-worker.ts`) with QR flow, reconnect,
      session status persisted in `whatsapp_sessions`, mock transport.
- [x] Group broadcast queue: leases, retries with backoff, per-target circuit
      breaker, daily idempotency, `GET /distribution/queue`.

### 2.7 Operations

- [x] `GET /health` performs a real `SELECT 1` and reports `degraded` without
      leaking connection details.
- [x] `docs/RUNBOOK.md` — install, migrate, seed, run, test, WhatsApp, incidents.
- [x] `docs/PRD-vertical-slice.md` — endpoint contract.
- [x] `docs/GAP-ANALYSIS.md` — gap inventory and blockers.
- [x] Seed is idempotent; admin password is never silently overwritten.

---

## 3. Built but not yet proven

| Area | Status | What is missing |
| --- | --- | --- |
| Baileys transport | Code complete, **never connected** | `npm i @whiskeysockets/baileys`, one QR scan on the bot phone, a real inbound message |
| Supplier confirmation | Endpoints + statuses implemented | Not covered by the smoke script yet; business flow needs a real supplier |
| Prepaid flow | `payment_status = prepaid` modelled and approvable | No payment gateway / receipt upload; admin marks it manually |
| Media on publish | Image URLs are stored and sent | No upload/CDN endpoint; images must already have a public URL |
| Circuit breaker | Implemented | Only exercised in code review, not yet by a failing real group |

---

## 4. Not started

- **Frontend / admin UI.** The API is complete enough to build against; no screens exist.
- **Customer-facing WhatsApp flows beyond ordering** (order status, address
  capture, returns). Intake only creates the order; address is collected by a human.
- **LLM assistance.** Intentionally absent from the order path. Could later be
  added as a *fallback* that only proposes a match; the deterministic parser
  stays authoritative.
- **Payments integration** (cards/wallets). COD and prepaid-by-transfer only.
- **Multi-store / SaaS.** Explicitly out of scope: one store, no `store_id`.
- **Returns workflow beyond the `returned` status** (restock + refund posting).
- **Observability**: no metrics/tracing backend; logs only.
- **Automated DB backups.** Manual `scripts/snapshot-data.mjs` only.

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
9. Idempotency: `whatsapp_events.wa_message_id` and distribution idempotency keys.
10. `npx vitest run`, `npm run build` and `smoke-commerce.ts` stay green.

---

## 6. Verification commands

```powershell
cd bagaza-backend
npm run build
npx vitest run
npx tsx scripts/smoke-auth.ts
npx tsx scripts/smoke-commerce.ts <admin-password>
```

Expected: build silent, 135 tests green, smoke scripts print `Vertical slice passed.`

---

## 7. What the owner needs to do

1. Change the initial admin password (printed once by `npm run db:seed`).
2. Install Baileys and scan the QR with the dedicated bot number.
3. Add the real WhatsApp group JIDs as `platform_targets` (`active = 1`).
4. Provide public image URLs for products (until an upload endpoint exists).
5. Decide the first real supplier contact so the supplier-confirmation flow can go live.
