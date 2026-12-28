# Meta WhatsApp Business Platform — Integration Guide

**Status (2026-12-26):** local-development receiving → Inbox is verified against the real Meta Cloud API webhook (temporary HTTPS Quick Tunnel); migration 004 was applied manually to the local development database only and is still outside `prisma/migrations/`. Phase-1 Embedded Signup remains implemented and offline-tested with flags off. `WHATSAPP_META_ACCESS_TOKEN`, rotated canonical secrets, approved templates, isolated Staging validation, and live sending remain pending; live sending is disabled.

## Embedded Signup phase 1 (env-based, no persistence)

- `GET /whatsapp/connection` returns env-derived readiness (`enabled`, `ready`, missing variable names, configured flags, webhook readiness) and never returns the App Secret. It requires `whatsapp.read`.
- `POST /whatsapp/connection/exchange` requires `whatsapp.manage`, is rate-limited, validates `code`, `waba_id`, and `phone_number_id`, and returns `503` while the feature is disabled or incomplete. It exchanges the one-time Authorization Code server-side via `https://graph.facebook.com/{version}/oauth/access_token`, then verifies with the transient token that the WABA exists and that the phone number is listed under that WABA. When `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE=true`, it also calls `POST /{waba-id}/subscribed_apps` and requires `success: true`.
- The transient exchanged token is discarded after verification; it is not returned, stored, or logged. Audit entries record only the outcome codes/flags through the existing best-effort audit writer. No message is sent and no connection/token row is written. Dashboard-managed persistence is deferred to a future migration 005 review; migration 004 is applied manually only to the local development database and remains outside `prisma/migrations/`.
- The admin settings screen loads the official Facebook JS SDK on demand, uses `FB.login` with `config_id` and `response_type: 'code'`, and accepts both v4 (`waba_id`, `phone_number_id`) and v5 (`messaging_account_ids`, `phone_number_id`) session-info payloads from exact Facebook origins (`https://www.facebook.com`, `https://web.facebook.com`, `https://facebook.com`). Meta performs phone-number OTP verification; BAGAZA never collects a PIN or uses Baileys/QR for this flow.
- `WHATSAPP_EMBEDDED_SIGNUP_ENABLED` and `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE` default to `false`. The local `.env` names `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, and `META_GRAPH_VERSION` are accepted as aliases; canonical `WHATSAPP_META_*` values win. `META_APP_SECRET` must be rotated before live testing because the earlier value was exposed in chat.
- Helmet's CSP allowlists only the exact Facebook SDK origins and API hosts, and COOP is `same-origin-allow-popups` so the login popup can return to the admin page.

## Implemented code contract

`src/domains/whatsapp/providers/meta-cloud-api.ts` provides:

- `WhatsAppProvider` with text/template operations.
- `createMetaCloudApiProvider(config, fetchImpl)` for Meta Cloud API requests. It is dependency-injected so tests use a fake fetch and never access the network.
- `metaCloudProviderFromEnv()` returns `null` unless `WHATSAPP_PROVIDER=meta-cloud-api` and `WHATSAPP_META_ENABLED=true`; incomplete explicit configuration throws without logging values.
- `POST /whatsapp/simulate` is blocked in Production and does not persist its mock replies as provider-delivered messages. In non-production it still exercises business intake and can create records, so use a disposable Staging schema.
- `verifyMetaWebhookSignature()` checks the raw body against Meta's `X-Hub-Signature-256` HMAC-SHA256 header using timing-safe equality.
- `verifyMetaWebhookChallenge()` handles the separate GET verify-token handshake.
- `normalizeMetaWebhook()` discards unrelated fields and returns normalized messages/status events with deterministic provider event keys. It does not persist or process events.
- `createMockWhatsAppProvider()` is test-only. It does not represent successful delivery by Meta.

The public `/webhooks/whatsapp` route verifies the raw-body signature before persistence. `whatsapp_events` is the durable inbox; its worker uses a unique event key and recoverable lease. Incoming messages create/update a conversation and are deduplicated by provider message ID. A single exact normalized phone match may associate a customer; ambiguous matches remain unlinked. Messages never create orders automatically.

The durable outbox uses `whatsapp_messages` plus `whatsapp_delivery_attempts`. It records provider acceptance separately from sent/delivered/read receipts, applies bounded retries only to definite retryable rejections, and marks expired in-flight sends `unknown` rather than resending. Free-form text is limited to the 24-hour service window; templates must appear in `WHATSAPP_APPROVED_TEMPLATES`.

Order status, courier assignment, delivery-failure, and COD-collection events enqueue idempotent outgoing records. Arabic RTL admin UI supports conversation search/history, exact-match customer linking, manual order creation, text/template queueing, eligible rate-limit retries, and message states. Authorization uses the existing route permission gate and audits minimize phone/message details.

## Persistence migration 004 (manual local development only)

- Schema changes are in `prisma/schema.prisma`; forward and rollback SQL are `prisma/proposed-migrations/004_whatsapp_inbox_outbox.sql` and `.rollback.sql`. The forward file was applied manually to the local development database on 2026-12-26 and is not recorded in `_prisma_migrations`; do not re-run it there.
- Tables/columns add durable threads/order links, idempotent messages, provider IDs/status timestamps, event inbox leases, attempt history, and redaction markers.
- Unique constraints cover provider message IDs, application message idempotency keys, event keys, thread/order pairs, and per-message attempt numbers. Attempt history uses `ON DELETE RESTRICT`; thread/customer links use `SET NULL`; thread/order associations use `CASCADE`.
- Rollback is destructive: it removes conversations, links, provider IDs, attempts, receipts, and redaction markers, and maps new states back to legacy enums. Do not run it without an approved recovery plan and backup.

The SQL is outside `prisma/migrations/`; it is not applied to Staging or Production. Before any other environment, it requires owner approval, an approved versioned migration path, an isolated Staging identity, and a verified backup/restore. Local development verification covers real inbound receiving and the admin Inbox; it does not prove Staging/Production migration safety, outbound Meta API compatibility, template delivery, or live sending.

## External setup and validation sequence

See [`WHATSAPP-SETUP-GUIDE.md`](WHATSAPP-SETUP-GUIDE.md) and [`WHATSAPP-SETUP-CHECKLIST.md`](WHATSAPP-SETUP-CHECKLIST.md). Provision secrets only through a secret manager, use a dedicated Staging number/recipient, approve the retention policy and template list, then complete a separately approved Staging migration and authenticated callback/send round trip. Fake-fetch/mock-provider tests are not live Meta tests.

## Official references

- [WhatsApp Business Platform Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)
- [Meta Embedded Signup v4](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4) and [v5](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5)
- [Meta webhooks: endpoint verification and signature validation](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- [WhatsApp Business Account webhook fields](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-whatsapp/)
- [WhatsApp message template reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-hsm/)
