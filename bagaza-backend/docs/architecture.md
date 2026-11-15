# Architecture

A single Fastify application backed by MySQL through Prisma, plus a separate
worker process for WhatsApp. No microservices, no queues outside MySQL, and no
in-memory state that matters.

```
HTTP (Fastify)
  ├─ core/        config, database singleton, errors, security, plugins, metrics
  └─ domains/     one folder per bounded context
        auth · users · products · categories · inventory · customers
        orders · reservations · shipping · finance · payments
        whatsapp · notifications · marketing(distribution) · analytics · settings

public/admin/     Arabic RTL SPA served at /admin/ (vanilla JS, no build step)
scripts/
  whatsapp-worker.ts   Baileys socket + distribution loop
  smoke-*.ts           end-to-end checks against the real database
  db-inspect.mjs       safe schema inspection (db pull hangs)
```

## Processes

| Process | Entry point | Responsibility |
| --- | --- | --- |
| API | `dist/server.js` | HTTP, SPA, uploads, webhooks, migrations on boot (Docker) |
| Worker | `scripts/whatsapp-worker.ts` | Baileys socket, inbound events, distribution queue |

Both share one MySQL database and one `.env`. The worker is the only process that
holds a WhatsApp session; the API never talks to WhatsApp directly, so scaling the
API cannot create two sessions for the same number.

## Request path

1. `src/app.ts` registers Helmet, CORS, rate limit, Swagger, multipart, static
   (uploads + `/admin/`), metrics and the error handler.
2. Protected prefixes go through `registerProtectedRoutes`
   (`core/security/auth-guards.ts`): verify JWT → resolve session + user in one
   query → map route to permission → handler.
3. Handlers validate input with Zod and return `{ success, data }`.
4. Errors are normalised by `core/errors/error-handler.ts` (`BAD_REQUEST`,
   `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`,
   `INVALID_STATUS_TRANSITION`, …).

The only routes outside the authenticated tree are `GET /health`, `GET /metrics`
(unless `METRICS_TOKEN` is set), `/auth/*` and
`POST /webhooks/payments/:provider` (HMAC instead of a bearer token).

## Commerce model

- `products` → `product_variants` (colour + size, SKU, buy/sell price, stock).
- `orders` → `order_items` carry **price snapshots**; legacy columns on `orders`
  mirror item #1 so old screens keep working.
- Four independent state axes: order status, payment status, supplier status,
  delivery status. Only order status has a transition table.
- `stock_movements` is the only way stock changes. Reservations are created on
  approval, consumed on delivery, released on cancel — each exactly once. A
  return writes `return_in`.
- `ledger_entries` tracks third parties only: `receivable:customer:<id>`,
  `supplier:<id>`, `agent_cash:<id>`, `cash`.
  Revenue and cost are derived from order snapshots, never from the ledger.
- Money is `DECIMAL(10,2)` / `Prisma.Decimal` end to end.

## Concurrency

Every state-changing operation is a **compare-and-set** inside a transaction
(`updateMany` with the expected status in the `where` clause) instead of
read-then-write. Approve, cancel, advance, dispatch, deliver, fail, supplier
response, return and payment confirmation all behave this way — a concurrent
second request gets `409` and changes nothing.

Stock uses `SELECT … FOR UPDATE` on the variant row for the same reason: two
approvals can never oversell the last unit.

## Idempotency

| Path | Key |
| --- | --- |
| WhatsApp inbound | `whatsapp_events.wa_message_id` (unique) |
| Manual orders | `orders.idempotency_key` (unique; replay → `200`) |
| Payment confirmations | `payment_intents.status` compare-and-set |
| Broadcasts | `distribution_jobs.idempotency_key` (unique) |

Each one is enforced by a database constraint, not by application memory, so it
survives restarts and multiple API instances.

## WhatsApp

`inbound.service.ts` is transport-agnostic: idempotency (`whatsapp_events`),
phone normalisation, conversation state, deterministic intake, reply, outbound
audit. The Baileys worker and `POST /whatsapp/simulate` call the same function, so
the simulator exercises production logic.

Multi-turn state lives in `whatsapp_conversations`, keyed by phone with a
30-minute TTL. A DM order waits for the address; a group order is created at once
and the reply promises a private follow-up.

Outbound group posts go through `distribution_jobs`: leased rows, retry with
backoff, per-target circuit breaker, daily idempotency, and per-target
`daily_cap` / `cooldown_seconds` / `rate_limit_per_min` limits that report explicit
`skipped` reasons. The worker drains the queue with the same socket that receives
messages.

## Payments

`payment_intents` is provider-agnostic: create → `pending`, then either an admin
confirmation or a signed webhook flips it to `paid` and posts cash once. Adding a
real gateway means mapping its payload to that shape, not changing the order
engine.

## Admin SPA

`public/admin/` is plain HTML/CSS/JS served by `@fastify/static` at `/admin/`. It
logs in with `/auth/login`, stores the access token in `localStorage`, and uses
`fetch` for everything else. Notifications use a 30-second poll of
`/notifications/unread-count` — no websockets, because the load does not justify
them.

## Deliberate non-goals

Multi-store/SaaS, a customer storefront, and LLM-based parsing. See
[`IMPLEMENTATION-STATUS.md`](./IMPLEMENTATION-STATUS.md) §4.
