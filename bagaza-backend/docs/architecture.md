# Architecture

A single Fastify application backed by MySQL through Prisma, plus worker
entrypoints. The official Meta Cloud API webhook/inbox path is implemented and
verified for real inbound local development, and the optional outbox is gated by
`WHATSAPP_LIVE_SEND_ENABLED=false`. The WhatsApp schema was applied manually to
the local development database only and is not yet part of the versioned
migration history.

```
HTTP (Fastify)
  ├─ core/        config, database singleton, errors, security, plugins, metrics
  └─ domains/     one folder per bounded context
        auth · users · products · categories · inventory · customers
        orders · reservations · shipping · finance · payments
        whatsapp · notifications · marketing(distribution) · analytics · settings

public/admin/     Arabic RTL SPA served at /admin/ (vanilla JS, no build step)
scripts/
  whatsapp-worker.ts   official inbox worker when Meta is enabled; outbox send gated by live-send flag
  prisma-staging-runner.mjs  read-only Staging preflight/status only
  smoke-*.ts           gated Staging checks; never accept passwords as arguments
```

## Processes

| Process | Entry point | Responsibility |
| --- | --- | --- |
| API | `dist/server.js` | HTTP, SPA, uploads, payment webhook; no migrations on startup |
| Worker | `scripts/whatsapp-worker.ts` | Consumes the durable Meta inbound inbox when enabled; outbox stays disabled with `WHATSAPP_LIVE_SEND_ENABLED=false` and sends only after explicit approval and complete provider config |

The API uses explicit runtime configuration. Staging Prisma commands do not load
`.env`. No live WhatsApp session is held by the API or worker.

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

The only routes outside the authenticated tree include `GET /health`,
`GET /metrics` (unless `METRICS_TOKEN` is set), `/auth/*`, the public signed
Meta webhook `GET/POST /webhooks/whatsapp`, and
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

Each listed key is enforced by a database constraint. WhatsApp inbound event
dedupe prevents reprocessing the same stored message ID, but the existing table
does not supply multi-worker leases or a durable retry schedule. Do not assume a
provider webhook can yet be acknowledged safely or processed across replicas.

## WhatsApp

`inbound.service.ts` contains transport-agnostic order parsing and conversation
logic, and `POST /whatsapp/simulate` exercises that application path. The former
Baileys live transport is intentionally disabled. The official Meta adapter
supports text/template request construction, webhook signature/challenge
validation, and normalized message/status structures, but is not connected to
Fastify, persistence, or a worker; mock tests are not Meta integration tests.

Multi-turn state lives in `whatsapp_conversations`, keyed by phone with a
30-minute TTL. A DM order waits for the address; a group order is created at once
and the reply promises a private follow-up.

Outbound group posts are represented by the existing `distribution_jobs` queue,
with leases, retries, circuit breakers, and rate limits. Its former Baileys
sender is disabled. Meta's official platform now documents a Groups API; account
eligibility and supported operations must be confirmed before that queue is
connected to a provider.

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
