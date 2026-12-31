# WhatsApp Inbox/Outbox Operations

## Readiness

Live sending is disabled (`WHATSAPP_LIVE_SEND_ENABLED=false`). On the local development database only, the WhatsApp schema (`004_whatsapp_inbox_outbox`) was applied manually and is not tracked by `_prisma_migrations`; the durable worker processes inbound events and the Arabic admin Inbox displays real received messages. This local state is **not** an approved Staging or Production migration. The App Secret must be rotated, `WHATSAPP_META_ACCESS_TOKEN` is not configured, the callback is a temporary Quick Tunnel, retention durations are undecided, and Staging has not been validated. Do not deploy or send live messages until those gates are closed and the owner explicitly approves.

## Admin workflows

- Open the Arabic **واتساب** inbox to search conversations and review recent messages, order links, unread count, and delivery status.
- Link a customer only after the server confirms the exact normalized phone match. Multiple candidate matches remain unlinked until an operator resolves them. An unknown phone stays unlinked until a matching customer record exists.
- Create an order only through the explicit conversation action. It requires a linked customer, stock item, `orders.create`, `products.read`, and `whatsapp.read`; it creates COD only.
- Queue text only within 24 hours of the latest inbound message. Otherwise select an approved template configured in `WHATSAPP_APPROVED_TEMPLATES`.
- Use manual retry only for a definitively rejected rate-limited message. The existing message and idempotency key are reused.
- Opening a thread calls `POST /whatsapp/threads/:id/read` and resets its unread count to zero; the read is audited.

## Delivery state interpretation

| State | Meaning / operator action |
| --- | --- |
| `queued` | Durable outbound row is waiting for the worker. |
| `sending` | A worker holds a time-limited claim. |
| `accepted` | Meta accepted the API request and returned a provider message ID; this is not delivery. |
| `sent` | A provider status callback confirmed sending. |
| `delivered` / `read` | A provider callback confirmed delivery/read. |
| `failed` | Definite rejection or terminal error. Only eligible rate-limit failures can be retried in the current UI/API. |
| `unknown` | Provider outcome is ambiguous or a worker lease expired. Do not retry blindly; reconcile with provider status/support before any new send. |
| `received` | Inbound customer message persisted in the Inbox; the worker queues an automatic customer-service reply in the outbox when eligible, but never creates an order automatically. |

Webhook inbox events have `pending`, `processing`, `retry`, `processed`, or `dead` states. The worker uses bounded retry/backoff and moves exhausted events to `dead`; inspect safe error codes before replaying or changing state. On 2026-12-26 the local DB had one processed real inbound event and one dead quarantined Meta documentation sample event.

## Automatic replies

- The Meta webhook only stores normalized events in the durable inbox. Automatic replies are produced by `bagaza-worker` while it processes each new inbound text message, then queued as outbound rows (`sender=bot`, `status=queued`) for the worker's outbox stage.
- Reply precedence is: active Control Center keyword trigger (text or template) → out-of-hours message → welcome message (greetings only) → legacy intent bot (greeting, catalog/price, order status, thanks, complaint, safe fallback). Configure or disable the first three in the admin **WhatsApp → Automation** tab.
- Each inbound provider message gets at most one reply: the outbox row uses a deterministic `auto-reply:<hash>` idempotency key derived from the Meta message ID, so inbox retries and duplicate webhook deliveries never queue a second reply. Bot rate limiting suppresses additional replies after 20 in five minutes per phone.
- Non-text messages (images/system notices) are persisted but do not receive an automatic reply. Automatic replies never create orders or merge customers.
- Queued replies are sent only when the worker runs with `WHATSAPP_LIVE_SEND_ENABLED=true` and a complete Meta provider configuration. Text replies still require the customer's 24-hour service window; template replies must match `WHATSAPP_APPROVED_TEMPLATES`. Until live sending is enabled they stay `queued`.
- The API service alone does not process the inbox/outbox; a running worker service (or local `bagaza-worker`) is required for both receiving persistence and automatic replies.

## Worker controls

Run the worker through PM2 using the `bagaza-worker` app in `ecosystem.config.cjs` (do not use a non-existent `whatsapp-worker` name):

```powershell
pm2 start ecosystem.config.cjs --only bagaza-worker
pm2 logs bagaza-worker
pm2 describe bagaza-worker
```

The worker loads `.env` (`import 'dotenv/config'`), validates that the Meta provider is explicitly enabled, and exits with code `78` when disabled. Inbox processing runs when Meta is enabled. Outbox processing additionally requires live sending to be explicitly enabled and complete Meta provider configuration. The worker no longer validates a Staging database identity before Prisma; database isolation and migration safety are enforced by the separate migration workflow and environment controls.

The worker checks retention hourly. It redacts message content, delivery metadata, and normalized webhook metadata only when the respective owner-approved environment duration is set. Blank values intentionally disable redaction; there is no default retention period.

On the current Windows development machine the API is still run manually with `tsx src/server.ts` (port `3001`), and a temporary proxy on port `3000` forwards the Quick Tunnel. PM2 logs show the worker occasionally being restarted after a console/SIGINT event (`3221225786`), with automatic recovery and no worker errors; for real operation use a supervised OS service/container and monitor restarts.

## Troubleshooting

- **GET challenge returns 503:** Meta enablement or verify token is missing; keep the endpoint unconfigured until secrets are provisioned.
- **GET challenge returns 403:** verify Meta's exact mode/token; do not log the token.
- **POST returns 401:** verify the App Secret and that the raw request body is preserved end to end; never disable signature validation. After rotating the Meta App Secret, update `.env` and restart the API before expecting webhooks to pass.
- **POST returns 400:** inspect normalized safe error details; do not save or log the full raw webhook. A `200` with an `ignored` count means the payload was acknowledged but did not match configured identities or contained no processable items.
- **Inbox returns `503 SCHEMA_NOT_READY`:** the target database lacks the WhatsApp schema; apply it only through the approved migration path for that environment.
- **Text fails outside the 24-hour window:** use an approved configured template; do not override the time check.
- **Message is `unknown`:** no automatic resend. Reconcile through provider message ID/status evidence.
- **No automatic redaction:** confirm the owner has approved a duration and the corresponding secret-managed variable is set.
- **Inbound message appears but no automatic reply is sent:** verify the worker is alive (Control Center health/heartbeat), the webhook event reached `processed`, the bot was not rate-limited, an outbox row was queued, `WHATSAPP_LIVE_SEND_ENABLED=true`, and the Meta access token/phone number ID are configured. Check the queued outbox row's `status` and `error_code` for `outside_service_window`, `template_not_approved`, or provider errors.
- **Real inbound works but Graph API checks fail:** provision `WHATSAPP_META_ACCESS_TOKEN`; inbound webhook verification uses the App Secret and does not require that token.

Current event counts, event history, and per-attempt details live in the `whatsapp_*` tables; do not expose raw payloads or secrets when diagnosing them.
