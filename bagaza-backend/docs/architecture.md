# Architecture

A single Fastify application backed by MySQL through Prisma. No microservices,
no queues outside MySQL, and no in-memory state that matters.

```
HTTP (Fastify)
  ├─ core/        config, database singleton, errors, security, plugins
  └─ domains/     one folder per bounded context
        auth · users · products · categories · inventory · customers
        orders · reservations · shipping · finance · payments
        whatsapp · marketing(distribution) · analytics · settings

scripts/
  whatsapp-worker.ts   Baileys socket + distribution loop
  smoke-*.ts           end-to-end checks against the real database
  db-inspect.mjs       safe schema inspection (db pull hangs)
```

## Request path

1. `src/app.ts` registers Helmet, CORS, rate limit, Swagger and the error handler.
2. Protected prefixes go through `registerProtectedRoutes`
   (`core/security/auth-guards.ts`): verify JWT → resolve session + user in one
   query → map route to permission → handler.
3. Handlers validate input with Zod and return `{ success, data }`.
4. Errors are normalised by `core/errors/error-handler.ts` (`BAD_REQUEST`,
   `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`,
   `INVALID_STATUS_TRANSITION`, …).

## Commerce model

- `products` → `product_variants` (colour + size, SKU, buy/sell price, stock).
- `orders` → `order_items` carry **price snapshots**; legacy columns on `orders`
  mirror item #1 so old screens keep working.
- Four independent state axes: order status, payment status, supplier status,
  delivery status. Only order status has a transition table.
- `stock_movements` is the only way stock changes. Reservations are created on
  approval, consumed on delivery, released on cancel — each exactly once.
- `ledger_entries` is double-entry and only tracks third parties:
  `receivable:customer:<id>`, `supplier:<id>`, `agent_cash:<id>`.
  Revenue and cost are derived from order snapshots, never from the ledger.
- Money is `DECIMAL(10,2)` / `Prisma.Decimal` end to end.

## WhatsApp

`inbound.service.ts` is transport-agnostic: idempotency (`whatsapp_events`),
phone normalisation, deterministic intake, confirmation reply, outbound audit.
The Baileys worker and `POST /whatsapp/simulate` call the same function.

Outbound group posts go through `distribution_jobs`: leased rows, retry with
backoff, per-target circuit breaker, daily idempotency. The worker drains the
queue with the same socket that receives messages.

## Deliberate non-goals

Multi-store/SaaS, payment gateways, and LLM-based parsing. See
[`IMPLEMENTATION-STATUS.md`](./IMPLEMENTATION-STATUS.md) §4.
