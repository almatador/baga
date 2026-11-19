# API

The authoritative endpoint contract for the commerce vertical slice lives in
[`PRD-vertical-slice.md`](./PRD-vertical-slice.md). For the live schema, start the
API and open Swagger UI (registered by `src/core/plugins/swagger.ts`).

```powershell
npm run dev
# then open the Swagger route printed at boot (default /docs)
```

## Conventions

- Authentication: every protected route requires
  `Authorization: Bearer <access-token>`.
- Public routes: `GET /health`, `GET /metrics` (unless `METRICS_TOKEN` is set),
  `POST /auth/login`, `POST /auth/refresh`, and
  `POST /webhooks/payments/:provider` (HMAC instead of a token).
- Response envelope:

```json
{ "success": true, "data": { } }
{ "success": false, "error": { "code": "CONFLICT", "message": "…", "details": { } } }
```

- Money is always a **string** with 2 decimals (`"250.00"`).
- Validation errors → `400`; missing records → `404`; illegal state → `409`;
  permission → `403`; unauthenticated → `401`.

## Route index

| Area | Routes |
| --- | --- |
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| Products | `GET/POST /products`, `GET/PATCH/DELETE /products/:id`, `POST /products/:id/variants`, `PATCH /products/:id/variants/:variantId`, `POST /products/:id/images`, `POST /products/:id/images/upload`, `DELETE /products/:id/images/:imageId`, `POST /products/:id/publish` |
| Categories | `GET/POST /categories`, `GET/PATCH/DELETE /categories/:id` |
| Customers | `GET/POST /customers`, `GET/PATCH/DELETE /customers/:id` |
| Inventory | `GET /inventory/variants`, `GET /inventory/movements`, `POST /inventory/variants/:id/receive`, `POST /inventory/variants/:id/adjust` |
| Orders | `GET/POST /orders`, `GET /orders/:id`, `PATCH /orders/:id`, `POST /orders/intake`, `POST /orders/:id/approve`, `POST /orders/:id/cancel`, `POST /orders/:id/assign`, `POST /orders/:id/dispatch`, `POST /orders/:id/supplier-request`, `POST /orders/:id/supplier-response`, `POST /orders/:id/return`, `GET /orders/:id/returns` |
| Payments | `GET/POST /payments/orders/:id/intents`, `POST /payments/intents/:reference/paid`, `POST /payments/intents/:reference/failed`, `POST /webhooks/payments/:provider` |
| Invoices | `GET/POST /invoices`, `GET/PATCH /invoices/:id` |
| Deliveries (admin) | `GET /deliveries`, `GET /deliveries/agents`, `POST /deliveries/agents`, `PATCH /deliveries/agents/:id`, `PATCH /deliveries/:orderId/reassign` |
| Agent portal | `GET /agent/orders`, `GET /agent/summary`, `POST /agent/orders/:id/picked-up`, `POST /agent/orders/:id/delivered`, `POST /agent/orders/:id/failed` |
| Settlements | `GET /settlements`, `GET /settlements/outstanding`, `POST /settlements` |
| Finance | `GET /finance/balances`, `GET /finance/ledger`, `GET /finance/export/orders.csv`, `GET /finance/export/ledger.csv`, `GET /finance/export/returns.csv`, `GET /finance/agents/:agentId/balance`, `GET /finance/customers/:customerId/balance` |
| Dashboard & analytics | `GET /dashboard/summary`, `GET /dashboard/trend?days=14`, `GET /dashboard/health`, `GET /analytics/summary` |
| WhatsApp | `GET/POST /whatsapp/groups`, `PATCH /whatsapp/groups/:id`, `GET/POST /whatsapp/messages`, `GET /whatsapp/settings`, `POST /whatsapp/simulate`, `GET /whatsapp/events`, `GET /whatsapp/sessions`, `GET /whatsapp/phone-preview` |
| Distribution | `POST /distribution/broadcast`, `GET /distribution/queue` |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all` |
| Users & roles | `GET /users`, `GET /users/roles`, `POST /users`, `PATCH /users/:id` |
| Settings | `GET /settings`, `PUT /settings` |
| Ops | `GET /health`, `GET /metrics` |

## Notes on the newest routes

### `POST /orders`

Supports `Idempotency-Key: <8–80 chars>` (header) or `idempotency_key` in the body.
The first request returns `201`; an identical retry returns `200` with the same
order. A different payload with the same key is rejected by the unique index.

### `POST /orders/:id/return`

Only `delivered` orders. Body:

```json
{ "reason": "العميل رفض بعد الفتح", "restock": true, "refund_source": "agent", "refund_amount": "500.00" }
```

- `restock` defaults to `true` → each item gets a `return_in` stock movement.
- `refund_amount` defaults to the collected amount (`deliveries.collected_amount`).
- `refund_source` is `agent` (courier cash) or `cash` (company cash).
- Writes `order_returns`, reverses revenue/COGS, sets `status = returned` and
  `payment_status = refunded` when money was refunded.
- A second return → `409`.

### `POST /payments/orders/:id/intents`

```json
{ "provider": "instapay", "amount": "250.00", "reference": "optional-custom-ref" }
```

Providers: `manual`, `cod`, `instapay`, `vodafone_cash`, `fawry`, `paymob`, `stripe`.

### `POST /webhooks/payments/:provider`

Public. Requires `x-bagaza-signature: sha256=<hex HMAC-SHA256 of the raw body>`
using `PAYMENT_WEBHOOK_SECRET`.

```json
{ "reference": "INSTAPAY-12-AB12CD", "status": "paid", "paid_at": "2026-11-15T10:00:00Z" }
```

`status` may be `paid`, `failed` or `pending`. Replays return `200` and post
nothing twice. Unsigned → `401`; no secret configured → `503`.

### `POST /products/:id/images/upload`

`multipart/form-data` with:

- `file` — JPEG / PNG / WebP (validated by magic bytes, capped by `MAX_UPLOAD_MB`)
- `color` — optional label

Returns the created `product_images` row with an absolute URL when
`PUBLIC_BASE_URL` is set. Files are served from `GET /uploads/<file>`.

### WhatsApp bot & outbox

`POST /whatsapp/simulate` runs the production inbound handler without a socket.
The bot answers Arabic DMs for greetings, catalogue/price questions, order status,
thanks, complaints (with an admin notification), and falls back to clear ordering
instructions. Group chats only create orders from a complete product code; they
do not receive small-talk replies.

`POST /whatsapp/messages` writes a customer message with `status = pending`.
The worker drains that queue every 5 seconds (`drainOutbox`) and retries a
transient failure twice before marking it `failed`. Order lifecycle transitions
queue customer updates automatically through the same outbox (`confirmed`,
`preparing`, `ready`, `out_for_delivery`, `delivered`, `cancelled`, `returned`).

### CSV exports

`GET /finance/export/{orders,ledger,returns}.csv` accept `from`, `to`, and
(status/account/ref_type) filters. Responses are UTF-8 with a BOM (Excel Arabic)
and neutralise formula injection.

Operational examples (login, orders, dispatch, settlements, broadcast) are in
[`RUNBOOK.md`](./RUNBOOK.md). Deployment is in [`DEPLOYMENT.md`](./DEPLOYMENT.md).
