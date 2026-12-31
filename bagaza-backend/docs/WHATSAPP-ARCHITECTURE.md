# WhatsApp Inbox/Outbox Architecture

## Status and safety boundaries

The Meta Cloud API adapter, webhook routes, inbox/outbox workers, admin API, and Arabic RTL inbox are implemented. On 2026-12-26 the official webhook received a real signed Meta message over a temporary HTTPS Quick Tunnel on the local development machine and the worker persisted it into the Arabic admin Inbox. Migration `004_whatsapp_inbox_outbox` was applied manually to that local development database only; it remains outside `prisma/migrations/`, is not recorded in `_prisma_migrations`, and has not been applied to Staging or Production. The shipped defaults remain `WHATSAPP_PROVIDER=disabled`, `WHATSAPP_META_ENABLED=false`, and `WHATSAPP_LIVE_SEND_ENABLED=false`; the current dev `.env` enables receiving only and keeps live sending false.

The implementation never creates an order from an arbitrary incoming message or automatically merges ambiguous customers. A successful Meta HTTP response means `accepted`, not `sent` or `delivered`.

Latest verification: build/lint and the offline Vitest suite pass, plus real inbound Meta webhook → Inbox on local development. All outbound/provider-send tests still use mocks or injected fake fetch; live sending and Staging/Production migration remain unverified.

## Incoming flow

1. Meta calls public `GET /webhooks/whatsapp` for challenge verification or `POST /webhooks/whatsapp` for events.
2. The POST handler buffers at most 256 KiB, verifies `X-Hub-Signature-256` against the exact raw body, and rejects invalid signatures before normalization or persistence. It normalizes only required message/status fields and discards the raw payload/profile fields.
3. Normalized events are inserted into `whatsapp_events` using a SHA-256 deduplication key and `createMany(skipDuplicates)`. The route acknowledges only after persistence succeeds.
4. The worker claims pending, retryable, or expired-lease events using an atomic status/attempt compare-and-set and a random lease token. Event effects and completion are committed in one database transaction. Inbox failures retry with bounded backoff and become `dead` after eight claims.
5. Incoming messages match a customer only when exactly one customer has the same normalized international phone. Existing messages are deduplicated by Meta provider message ID. A conversation is created as needed and its unread counter advances once.
6. For a newly inserted inbound text message, the worker resolves one automatic reply in the same transaction and queues it in the outbox with a deterministic `auto-reply:<hash>` idempotency key derived from the provider message ID (retries and duplicate webhooks cannot queue a second reply). Control Center keyword triggers win first, then out-of-hours, then the welcome message; otherwise the legacy customer-service intent bot handles greetings, catalog/price, order status, thanks, complaints, and a safe fallback. A 20-replies-per-5-minutes-per-phone bot limit still applies. Non-text messages are not auto-replied, and automatic replies never create an order.
7. Authorized staff can link an otherwise-unmatched customer only when the phone matches exactly. Creating an order is a separate, explicit COD-only admin action.

## Outgoing flow

- Order-status transitions and explicit courier/delivery/COD events enqueue messages through the order transaction. Stable idempotency keys prevent duplicate notifications.
- Automatic inbound replies are queued as `sender=bot`, `direction=outbound`, `status=queued`; the same outbox gates below decide whether they are actually sent.
- Admin text/template requests require an application idempotency key. Reusing the key with different content or template metadata conflicts.
- Text is eligible only inside the 24-hour service window. Template names/locales must match the configured `WHATSAPP_APPROVED_TEMPLATES` allowlist (`name:language`, comma-separated).
- The worker atomically claims queue rows, creates a numbered attempt record, then sends through the provider adapter. Definite rate-limit rejections can be retried up to three worker attempts. Ambiguous network/5xx outcomes become `unknown` and are never automatically resent. An expired `sending` lease is also converted to `unknown`.
- A provider response ID updates the row to `accepted`. Only normalized status webhooks advance it to `sent`, `delivered`, `read`, or `failed`; older receipts cannot move delivery state backward.

## Persistence

- `whatsapp_threads`: conversation, normalized phone, optional customer, unread count and recent message timestamps.
- `whatsapp_thread_orders`: explicit unique conversation/order associations.
- `whatsapp_messages`: inbound/outbound content, references, idempotency/provider IDs, queue lease, status timestamps, error code and redaction markers.
- `whatsapp_events`: durable normalized webhook inbox, unique event key, retry schedule, lease, processing status, and redaction marker.
- `whatsapp_delivery_attempts`: one unique record per message/attempt; `RESTRICT` preserves attempt evidence if a message deletion is proposed.

The forward SQL and rollback remain outside `prisma/migrations/`. The forward file was applied manually to the local development database only; it is not tracked in `_prisma_migrations`, and Staging/Production were not touched. The rollback is lossy: it drops thread/order associations, provider IDs, attempt records, receipts, and redaction markers, and maps new statuses back to legacy enums. Do not apply or roll it back elsewhere without owner approval, a verified backup, and an approved migration procedure.

## Admin API and interface

All `/whatsapp/*` APIs except the Meta webhook use the existing protected-route permission mapping. The Arabic RTL SPA provides conversation search, customer/message/order details, unread state, text/template queueing, safe error display, manual order creation, and retry for definite rate-limit failures. Core permissions are `whatsapp.read`, `whatsapp.send`, and `whatsapp.manage`; order creation additionally requires `orders.create`, `products.read`, and `whatsapp.read`.

## Worker and retention

The worker loads `.env`, exits with code `78` unless the Meta provider is explicitly enabled, and consumes inbox events while live sending is disabled (inbound messages are still persisted and automatic replies are queued). It drains the outbox and sends queued replies only if live sending is explicitly enabled and a fully configured Meta provider is available. It does not perform a Staging DB-identity gate itself; database isolation and migration approval are handled by the separate migration workflow. Retention runs hourly only when one or more owner-approved day values are configured. Unset retention variables mean no automatic redaction; no duration is assumed.
