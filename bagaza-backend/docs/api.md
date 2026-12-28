# API

> **نطاق الإصدار الحالي (2026-12-11):** WhatsApp هو قناة البيع الوحيدة، والتحصيل COD فقط للطلبات الجديدة. لا متجر مستقل ولا بوابات دفع إلكترونية للإطلاق. تبقى APIs وسجلات الدفع القديمة محفوظة؛ `POST /orders` يرفض `payment_method=prepaid`، وإنشاء Payment Intent لطلب COD يرفض. توثيق Payment Intent/Webhook أدناه للتوافق التاريخي وإعادة الاستخدام فقط.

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
| Orders | `GET/POST /orders`, `GET /orders/:id`, `GET /orders/:id/supplier-link`, `PATCH /orders/:id`, `POST /orders/intake`, `POST /orders/:id/approve`, `POST /orders/:id/cancel`, `POST /orders/:id/assign`, `POST /orders/:id/dispatch`, `POST /orders/:id/supplier-request`, `POST /orders/:id/supplier-response`, `POST /orders/:id/return`, `GET /orders/:id/returns` |
| Supplier confirmation (public) | `POST /supplier-confirm/api/lookup`, `POST /supplier-confirm/api/respond`; page at `/supplier-confirm/#<token>` |
| Payments | `GET/POST /payments/orders/:id/intents`, `POST /payments/intents/:reference/paid`, `POST /payments/intents/:reference/failed`, `POST /webhooks/payments/:provider` |
| Invoices | `GET/POST /invoices`, `GET/PATCH /invoices/:id` |
| Deliveries (admin) | `GET /deliveries`, `GET /deliveries/agents`, `POST /deliveries/agents`, `PATCH /deliveries/agents/:id`, `PATCH /deliveries/:orderId/reassign` |
| Agent portal | `GET /agent/orders`, `GET /agent/summary`, `POST /agent/orders/:id/picked-up`, `POST /agent/orders/:id/delivered`, `POST /agent/orders/:id/failed` |
| Settlements | `GET /settlements`, `GET /settlements/outstanding`, `POST /settlements` |
| Finance | `GET /finance/balances`, `GET /finance/ledger`, `GET /finance/trial-balance?from&to`, `GET /finance/summary`, `GET /finance/intents`, `GET /finance/returns`, `GET /finance/payables`, `GET /finance/export/orders.csv`, `GET /finance/export/ledger.csv`, `GET /finance/export/returns.csv`, `GET /finance/agents/:agentId/balance`, `GET /finance/customers/:customerId/balance` |
| Dashboard & analytics | `GET /dashboard/summary`, `GET /dashboard/trend?days=14`, `GET /dashboard/health`, `GET /analytics/summary`, `GET /analytics/workspace?days=30&from&to`, `GET /analytics/workspace/export.csv` |
| WhatsApp | `GET/POST /whatsapp/groups`, `PATCH /whatsapp/groups/:id`, `GET/POST /whatsapp/messages`, `GET /whatsapp/settings`, `POST /whatsapp/simulate`, `GET /whatsapp/events`, `GET /whatsapp/sessions`, `GET /whatsapp/phone-preview`, `GET /whatsapp/connection`, `POST /whatsapp/connection/exchange`, protected inbox/outbox routes (`/threads`, `/templates`, retry), Control Center routes (`/quick-replies`, `/threads/:id/notes|status|customer-candidates|customer/create|attachments`, `/templates/list|local|sync|status-mappings|test-send`, `/automation*`, `/health`, `/events/:id/reprocess`, `/messages/:id/reprocess`) |
| Distribution | `POST /distribution/broadcast`, `GET /distribution/queue` |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all` |
| Users & roles | `GET /users`, `GET /users/roles`, `POST /users`, `PATCH /users/:id` |
| AI image studio | `GET /ai/status`, `GET /ai/jobs`, `POST /ai/jobs`, `GET /ai/jobs/:id`, `POST /ai/jobs/:id/apply`, `GET /ai/jobs/:id/original`, `POST /ai/local-images` |
| Settings & audit | `GET /settings/conversation`, `PUT /settings/conversation/:key`, `GET/PUT /settings/whatsapp`, `GET /settings/overview`, `GET /settings/audit-logs?page&limit&q&action&entity_type&actor_id&from&to&sortDir` |
| Ops | `GET /health`, `GET /metrics` |

## Notes on the newest routes

### `POST /orders`

Supports `Idempotency-Key: <8–80 chars>` (header) or `idempotency_key` in the body.
The first request returns `201`; an identical retry returns `200` with the same
order. A different payload with the same key is rejected by the unique index.
New orders support COD only. Passing `payment_method: "prepaid"` returns `409`;
omit the field or send `cod`.

### Supplier confirmation link

`POST /orders/:id/supplier-request` creates a single-use token and returns it
with the confirmation. The admin order screen builds the public link
`/supplier-confirm/#<token>`; the token stays in the URL fragment and is sent
to the API only in a POST body, so it is not part of the page request log.

- `POST /supplier-confirm/api/lookup` — body `{ "token": "<32 hex chars>" }`.
  Returns the order number, supplier name and item colour/size/quantity only.
  Customer name, phone, address, prices and costs are never returned.
- `POST /supplier-confirm/api/respond` — body
  `{ "token": "...", "response": "available|available_low_qty|unavailable|price_changed|timeout",
  "confirmed_price": "250.00", "confirmed_qty": 2, "raw_reply": "..." }`.
  The first valid response claims the confirmation with a compare-and-set;
  concurrent or repeated responses receive `410`/`409`. Expired links,
  answered links and orders that left the editable lifecycle return `410`.
- Links expire after `SUPPLIER_CONFIRMATION_TTL_HOURS` (default `168`, maximum
  `720`). Responses are rate-limited (20 lookups / 10 responses per minute per
  IP) and audited as `order.supplier_response.public` without the token, note
  body or customer data.
- `GET /orders/:id` never includes the confirmation `token`; the web UI and
  any client must fetch `GET /orders/:id/supplier-link` (requires
  `orders.supplier`) to receive the copyable token. That route returns `404`
  when no pending confirmation exists and `410` when the link expired or the
  order left the editable lifecycle.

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

Historical compatibility endpoint. New COD orders cannot create payment intents
(`409`). Existing prepaid orders/intents and their history remain readable and
can be reconciled; gateway integration is outside the current release scope.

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
The provider in the URL must match the payment intent. If `amount` is included,
it must exactly match the intent amount or the webhook is rejected.

### `POST /products/:id/images/upload`

`multipart/form-data` with:

- `file` — JPEG / PNG / WebP (validated by magic bytes, capped by `MAX_UPLOAD_MB`)
- `color` — optional label

Returns the created `product_images` row with an absolute URL when
`PUBLIC_BASE_URL` is set. Files are served from `GET /uploads/<file>`.

### WhatsApp bot & outbox

`POST /whatsapp/simulate` runs the inbound handler without a provider and is
disabled in Production. It can create business/customer/conversation/event rows
in non-production; use isolated Staging for end-to-end simulations. It returns
mock replies in the API response and does not record them as provider-delivered.
The bot answers Arabic DMs for greetings, catalogue/price questions, order status,
thanks, complaints (with an admin notification), and falls back to clear ordering
instructions. Group chats only create orders from a complete product code; they
do not receive small-talk replies.

`POST /whatsapp/messages` requires `whatsapp.send`, writes a customer message
with `status = pending`, and audits a redacted queue event. Text is capped at
4096 characters; caller-supplied metadata is ignored. Live delivery is disabled,
so pending rows must not be interpreted as sent/delivered. Order lifecycle
notifications can queue through the legacy table but no Meta worker drains it.

The public Meta webhook is `GET/POST /webhooks/whatsapp` (challenge and raw-body
HMAC verification). See `WHATSAPP-META-INTEGRATION.md` for the inbox/outbox
contract and storage proposals.

### Meta Embedded Signup (phase 1)

- `GET /whatsapp/connection` (requires `whatsapp.read`) returns env-derived
  readiness: `enabled`, `ready`, `missing` variable names, `appId`, `configId`,
  `graphVersion`, configured WABA/phone flags, webhook readiness, and the live
  flags. It never returns the App Secret or any access token. Responses are
  `cache-control: no-store`.
- `POST /whatsapp/connection/exchange` (requires `whatsapp.manage`, rate-limited
  5/minute) accepts `{ code, waba_id, phone_number_id }`. It returns `503`
  (`EMBEDDED_SIGNUP_DISABLED` / `EMBEDDED_SIGNUP_NOT_CONFIGURED`) while
  `WHATSAPP_EMBEDDED_SIGNUP_ENABLED` is false or required env is missing. When
  enabled, it exchanges the one-time Authorization Code server-side, verifies
  the WABA and phone-number ownership with the transient token, optionally
  subscribes the app (`WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE=true`), and returns
  `{ verified, wabaId, phoneNumberId, configuredMatch, subscribed }`.
  `configuredMatch` is `matched`, `mismatch`, or `not_configured` relative to
  optional `WHATSAPP_META_WABA_ID` / `WHATSAPP_META_PHONE_NUMBER_ID`.
- The transient token is discarded and never returned or stored. No connection
  state or token record is persisted; minimized audit rows are best-effort and
  never block the response. Dashboard-managed persistence is deferred.
  "Verified" is not "live": `WHATSAPP_LIVE_SEND_ENABLED` stays false and no
  WhatsApp message is sent by these endpoints.
- Until migration `004_whatsapp_inbox_outbox` is applied to a target database,
  inbox endpoints that query the new schema return `503 SCHEMA_NOT_READY`
  (missing table/column `P2021`/`P2022`, without table details) and the admin
  WhatsApp screen renders a migration-pending notice. The current local
  development database has the schema applied manually and serves the real
  Inbox; the file remains outside `prisma/migrations/`. The Settings Embedded
  Signup card remains available.

### WhatsApp Control Center (phase 3)

The `/admin/` WhatsApp screen is a four-tab Control Center (Live Inbox,
Templates, Automation, Settings & Health) backed by protected `/whatsapp`
routes. Legacy endpoints remain unchanged; the control-center additions are
listed below.

- Inbox: `GET /whatsapp/threads?filter=all|unread|linked|unlinked|open|closed`
  (each item carries `service_window`), `GET /whatsapp/threads/:id` (linked
  orders, internal notes, customer summary), `PATCH /whatsapp/threads/:id/status`
  (`open`/`closed`), quick replies `GET/POST /whatsapp/quick-replies`,
  `PATCH/DELETE /whatsapp/quick-replies/:id`, and internal notes
  `GET/POST /whatsapp/threads/:id/notes`, `DELETE /whatsapp/threads/:id/notes/:noteId`
  (notes are never queued as WhatsApp messages).
- Customer linking: `GET /whatsapp/threads/:id/customer-candidates?q=...`
  (`whatsapp.read`) and `POST /whatsapp/threads/:id/customer/create`
  (`customers.create`; phone must match the thread normalized phone).
- Attachments: `POST /whatsapp/threads/:id/attachments` (`whatsapp.send`)
  only prechecks MIME/size/URL via `media-policy.ts` and records metadata in
  `whatsapp_attachment_queue` (`queued=false`); it does not upload or send media.
- Templates: `GET /whatsapp/templates/list`, `POST/DELETE /whatsapp/templates/local`
  (`/local/:id`), `POST /whatsapp/templates/sync` (requires Meta token + WABA;
  otherwise `409 META_NOT_CONFIGURED`), `GET/PUT /whatsapp/templates/status-mappings`
  for the six order statuses, and `POST /whatsapp/templates/test-send`
  (honors `WHATSAPP_LIVE_SEND_ENABLED`; returns `queued:false` when disabled).
- Automation: `GET /whatsapp/automation`, `PUT /whatsapp/automation/settings`
  (welcome, out-of-hours, business hours/timezone, order-status notification
  toggle), and `GET/POST/PATCH/DELETE /whatsapp/automation/keyword-triggers`.
- Settings & Health: `GET /whatsapp/health` reports webhook state, worker
  heartbeat visibility (`alive`/`stale`/`not_tracked`), event/outbound counts,
  six env variables as `configured`/`missing` only (never values), and
  dead-event/failed-message tables. Reprocessing: `POST /whatsapp/events/:id/reprocess`
  (`whatsapp.manage`) and `POST /whatsapp/messages/:id/reprocess`
  (`whatsapp.send`), both keeping `WHATSAPP_LIVE_SEND_ENABLED=false` safe.
- Proposed migration `006_whatsapp_control_center.sql` (outside
  `prisma/migrations/`) is not applied. Endpoints that need its tables return
  `503 SCHEMA_NOT_READY` or degrade to safe defaults; the admin UI shows a
  migration-pending notice instead of raw errors.

### AI image jobs

`POST /ai/jobs` returns `503 AI_PROVIDER_NOT_CONFIGURED` unless both
`AI_IMAGE_ENDPOINT` and `AI_IMAGE_API_KEY` are set. The local crop/resize/
watermark tools run in the browser and post their output to
`POST /ai/local-images`; the source image is never overwritten.

Jobs are persisted to `AI_JOB_STORE_PATH` (default `data/ai-jobs.json`) with
atomic writes, so they survive a restart for up to 24 hours, subject to the
durability of the mounted local volume. This is a single-process file store,
not a shared store for horizontally scaled API instances. Set
`AI_JOB_STORE_PATH=:memory:` to disable file persistence. `GET /ai/status`
reports `jobStorage: "file" | "memory"`. Applied results are permanent product
images and are not affected by job expiry.

The file store retains at most 200 jobs and expires jobs 24 hours after their
creation. Provider job status is refreshed when `GET /ai/jobs/:id` is called;
there is no background polling worker.

### Categories

Deleting a category that still has products returns `409`; move the products
or delete them first. Category create/update/delete are audited.

### Settings & audit

- `GET /settings/overview` returns `{ conversation, whatsapp, audit }` in one
  call for the settings screen. `audit` has `total`, `last_at`, `last_action`.
- `PUT /settings/conversation/:key` upserts a key/value setting
  (`value` 1–100 chars). Every write adds an `audit_logs` row.
- `GET/PUT /settings/whatsapp` reads or updates the single business settings
  row (`group_name`, `retry_days`, `auto_send_whatsapp_enabled`).
  `session_status` is owned by the WhatsApp worker, not this endpoint.
- `GET /settings/audit-logs` is read-only and paginated. Filters: `q`,
  `action`, `entity_type`, `actor_id`, `from`, `to`, `page`, `limit`,
  `sortDir`. An inverted date range returns `400`.
- All routes require `settings.read`; mutations require `settings.manage`.
- Audit writes never block the business operation: a storage failure is
  swallowed and the action still succeeds.
- Invoice creation and status updates write `invoice.create` and
  `invoice.update` audit events after the invoice operation succeeds.

### `GET /finance/trial-balance`

Builds a trial balance from `ledger_entries` and verifies every
`ref_type + ref_id` independently:

```json
{
  "accounts": [{ "account": "cash", "debit": "100.00", "credit": "0.00", "balance": "100.00" }],
  "totals": { "debit": "100.00", "credit": "100.00", "difference": "0.00" },
  "balanced": true,
  "references": 1,
  "unbalancedRefs": { "count": 0, "rows": [] }
}
```

Optional `from` / `to` restrict by `created_at`. `balanced` is false when the
grand total differs **or** any single reference is unbalanced.

### Conversion metric

`GET /analytics/workspace` includes:

```json
{
  "conversion": {
    "whatsappContacts": 3,
    "orderCustomers": 3,
    "convertedCustomers": 2,
    "rate": 66.7
  }
}
```

Definition: distinct customers with an **incoming** WhatsApp message in the
selected period who also created a non-cancelled order in the same period,
divided by all distinct WhatsApp contacts in that period. `rate` is `null`
when there were no contacts. This is not storefront visit tracking.

### Analytics exports and operations reports

`GET /analytics/workspace` includes supplier performance and delivery-agent
performance for the selected period. `GET /analytics/workspace/export.csv`
exports summary, top products, supplier totals, delivery counts/collections,
and WhatsApp group performance as separate CSV sections. Agent collections are
grouped from delivered records; they are not commission calculations.

### Customer detail

`GET /customers/:id` includes the customer's orders and each order's payment
intents (`provider`, `reference`, `amount`, `status`, `paid_at`, `created_at`).
The admin detail panel uses these rows as a payment history; it does not infer
payments from order status.

### CSV exports

`GET /finance/export/{orders,ledger,returns}.csv` accept `from`, `to`, and
(status/account/ref_type) filters. Responses are UTF-8 with a BOM (Excel Arabic)
and neutralise formula injection.

Operational examples (login, orders, dispatch, settlements, broadcast) are in
[`RUNBOOK.md`](./RUNBOOK.md). Deployment is in [`DEPLOYMENT.md`](./DEPLOYMENT.md).

## Supplier activation

- `GET /suppliers?status=active|inactive|all` filters by status; omitted status defaults to `all` for historical visibility.
- `PATCH /suppliers/:id/status` with `{ "is_active": boolean }` requires `suppliers.manage` and writes `supplier.activate` or `supplier.deactivate` audit event.
- Inactive suppliers cannot receive new `POST /suppliers/orders` or `POST /suppliers/:id/products`; existing supplier orders, payments, debts, and history remain readable/operational.
- Prisma schema support is present in code. Migration `prisma/proposed-migrations/001_supplier_is_active.sql` is proposed only and must be owner-approved before deployment.
