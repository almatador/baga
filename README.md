# BAGAZA

Operations system for a WhatsApp-first handbag business: catalog and stock, orders
that arrive from WhatsApp messages, courier dispatch, cash collection and
settlement, returns, prepaid payments, and a bookkeeping ledger that stays
balanced — plus an Arabic admin SPA to run all of it.

```
newbagaza/
├─ bagaza-backend/       Fastify + Prisma + MySQL API, WhatsApp worker, admin SPA
└─ .github/workflows/    CI (build + tests) and GHCR image release
```

## Quick start

```powershell
cd bagaza-backend
npm install
npx prisma generate
# .env is untracked; migration and seed commands are intentionally disabled
# in the current workflow. A fresh database needs the approved Staging
# migration/seed procedure; the current local dev DB is already provisioned.
npm run dev
```

| URL | What it is |
| --- | --- |
| <http://localhost:3000/admin/> | Arabic operations centre (login, orders, products, finance) |
| <http://localhost:3000/health> | liveness + database round-trip |
| <http://localhost:3000/metrics> | Prometheus text (optional `METRICS_TOKEN`) |
| <http://localhost:3000/docs> | Swagger UI |

## What the system does

- **Catalog & stock** — products, colour/size variants, unique SKUs, image upload,
  and an append-only `stock_movements` ledger. Stock only changes inside the
  transaction that causes it.
- **WhatsApp intake** — a deterministic parser (no LLM) reads product code, colour
  and size. It asks for what is missing instead of guessing, collects the address
  before creating a DM order, creates group orders immediately, and never reads a
  price from the message.
- **Order lifecycle** — four independent axes (`status`, `payment_status`,
  `supplier_status`, `deliveries.status`) with an explicit transition table,
  compare-and-set concurrency, and full status history.
- **Fulfilment** — courier assignment, dispatch, delivery with COD collection,
  failed deliveries, and cash settlement per courier.
- **Returns** — delivered → returned with optional restock, refund posting and an
  `order_returns` audit row; a second return is rejected.
- **Money** — third-party balance ledger, prepaid payment intents with a signed
  webhook, and CSV exports (orders, ledger, returns) that open correctly in Excel.
- **Operations** — admin notifications with an unread badge, publishing preview that
  always includes the product code, and a rate-limited broadcast queue.

## Verify

```powershell
cd bagaza-backend
npm run build
npm run lint
npx vitest run                                   # 30 files / 326 tests, no database needed
node --check public/admin/app.js
```

The `smoke:*` scripts are Staging-gated checks and currently require an approved isolated Staging environment; do not run them against Production. The current local-dev WhatsApp state is documented in `bagaza-backend/docs/WHATSAPP-SETUP-CHECKLIST.md`: real inbound receiving → admin Inbox is verified on local dev, while migration 004 remains outside versioned migrations, secret rotation/access-token provisioning are pending, and live sending is disabled.

## Documentation

| Document | Purpose |
| --- | --- |
| [`bagaza-backend/docs/RUNBOOK.md`](bagaza-backend/docs/RUNBOOK.md) | install, migrate, run, WhatsApp worker, daily operations, incidents |
| [`bagaza-backend/docs/DEPLOYMENT.md`](bagaza-backend/docs/DEPLOYMENT.md) | Docker, PM2, Nginx, webhooks, uploads, scraping, checklist |
| [`bagaza-backend/docs/RAILWAY.md`](bagaza-backend/docs/RAILWAY.md) | Railway Root Directory, Dockerfile, service variables, fresh-database bootstrap |
| [`bagaza-backend/docs/IMPLEMENTATION-STATUS.md`](bagaza-backend/docs/IMPLEMENTATION-STATUS.md) | what is done, proven, and still missing |
| [`bagaza-backend/docs/api.md`](bagaza-backend/docs/api.md) | route index and newest endpoint contracts |
| [`bagaza-backend/docs/architecture.md`](bagaza-backend/docs/architecture.md) | how the pieces fit together |
| [`bagaza-backend/docs/database.md`](bagaza-backend/docs/database.md) | migrations, tables, invariants |
| [`bagaza-backend/docs/PRD-vertical-slice.md`](bagaza-backend/docs/PRD-vertical-slice.md) | endpoint contract and flows |

## Core rules

- Stock moves only through `stock_movements`, inside transactions.
- Money is `DECIMAL(10,2)` and `Prisma.Decimal` — never floats.
- Orders are the source of truth; legacy columns are mirrors of the first item.
- The WhatsApp intake parser is deterministic: it never takes the price from the
  message and asks instead of guessing colour/size.
- Idempotency everywhere money or stock moves: `wa_message_id`,
  `orders.idempotency_key`, payment intent status, distribution keys.
- Migrations are additive only — no `DROP` without a backup and explicit approval.
