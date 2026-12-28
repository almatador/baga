# BAGAZA integrations

## Approved release scope

- WhatsApp is the only customer-facing sales channel. The simulator is a test tool, not a live connection.
- New orders use COD only. Historical prepaid records remain supported for compatibility.
- There is no sales, supplier, or courier commission feature.
- No integration sends real WhatsApp messages until the official Meta adapter is enabled and authenticated in an isolated environment.

## WhatsApp status

The application has a provider-independent durable inbox/outbox using the official Meta Cloud API adapter. The unofficial Baileys live transport is removed; the worker exits unless Meta is explicitly enabled, and actual sends also require live sending to be explicitly enabled (the shipped default remains `WHATSAPP_LIVE_SEND_ENABLED=false`).

`POST /whatsapp/simulate` is blocked in production and no longer writes simulated replies as `sent`. It still exercises business intake and can create customer/order/conversation/event records in a non-production database; use an isolated disposable Staging target for end-to-end simulation.

New provider-independent code is in `src/domains/whatsapp/providers/meta-cloud-api.ts`:

- Provider interface, explicit mock provider, and opt-in Meta Cloud API text/template request adapter.
- Explicit Graph API version, phone-number ID, and access token are required; no default credentials or API version are selected.
- E.164 normalization does not infer a country code.
- Meta webhook HMAC-SHA256 verification, verify-token challenge comparison, and a PII-minimized normalizer for text messages/status callbacks.
- Provider errors omit response bodies, recipient/message content, and credentials.

The public `/webhooks/whatsapp` GET/POST endpoints perform challenge/signature checks; valid events are normalized, persisted to a deduplicated inbox, then processed by a restart-safe worker. Incoming messages are deduplicated by provider ID, associated only on an exact unique normalized-phone match, and displayed in the Arabic RTL admin inbox. Orders are created only after an authorized employee explicitly submits the order workflow; ambiguous customers are never merged.

Outgoing order-status, courier assignment, delivery-failure, and COD-collection events enqueue idempotent messages. Free-form text is sent only within the service window; configured approved templates are supported. HTTP acceptance is not treated as sent/delivered; provider callbacks update status. Definite rate-limit rejections can be retried, while ambiguous outcomes are marked `unknown` and are not resent automatically.

Webhook payload retention is minimized. The route stores normalized data, not
the full raw request, profile objects, media URLs, tokens, or signatures.
Message-content, delivery-metadata, and webhook-metadata redaction are
independently configurable and remain disabled until an owner-approved duration
is supplied. The signing secret and verify token are separate secrets. HTTPS
is required at the public endpoint.

The current Prisma schema changes and SQL/rollback are under
`prisma/proposed-migrations/004_whatsapp_inbox_outbox.sql`, outside
`prisma/migrations/`. On 2026-12-26 the schema was applied manually to the local
development DB only, where a real signed Meta inbound webhook was processed and
displayed in the admin Inbox. No Staging/Production migration or validation has
been run. Offline mocks/fake-fetch tests do not replace isolated Staging and
live-send verification, and live sending stays disabled.

Meta's official Graph API reference shows the versioned `/{PHONE_NUMBER_ID}/messages` endpoint and template request shape. Meta signs notifications as `X-Hub-Signature-256: sha256=...` using the app secret; its endpoint also needs the GET verification challenge. See [Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/), [Meta webhook validation](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/), and [WhatsApp webhook fields](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-whatsapp/). Recheck the supported Graph API version at provisioning time; `v27.0` appears in current official Graph API references, but the application requires the operator to explicitly set a supported version.

Meta's current platform overview also lists an official Groups API. BAGAZA has not confirmed its account eligibility, feature access, or supported group operations, so the existing group distribution worker remains disabled until those details are checked with the business account. See the [official WhatsApp Business Platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/).

### Exact Meta provisioning values required

Provide through a protected secret manager/process environment, never chat, logs, shell history, or tracked files:

- `WHATSAPP_PROVIDER=meta-cloud-api`, `WHATSAPP_META_ENABLED=true`, and
  Live sending (kept disabled by default) only after migration, retention, Meta, and
  isolated Staging approvals; all default to disabled.
- A Meta Business app subscribed to WhatsApp Business Account webhooks, business verification as required by Meta, and a dedicated registered BAGAZA phone number.
- `WHATSAPP_META_PHONE_NUMBER_ID` and the associated WhatsApp Business Account ID (the latter is needed for template management/setup, not the send endpoint).
- A least-privilege long-lived/system-user access token with `whatsapp_business_messaging`; `whatsapp_business_management` only for template management.
- `WHATSAPP_META_GRAPH_VERSION` chosen from versions supported at that time.
- `WHATSAPP_META_APP_SECRET` for signature verification and a separately generated `WHATSAPP_META_VERIFY_TOKEN` for webhook setup.
- A public HTTPS callback URL at `/webhooks/whatsapp` and Meta webhook subscription to `messages`; an owner-approved retention window and message-template list.
- A staging phone/recipient and explicit internal permission to send one real test message; no production customer message is part of development validation.

## Payments

Payment-intent history and signed webhook validation remain for legacy records. New COD orders reject payment-intent creation; payment gateways are out of release scope. Do not configure or test a live gateway for this release.

## AI image provider

The provider adapter and job lifecycle are implemented; local crop/resize/watermark run client-side. No endpoint/API key is configured here. Select a provider, review its privacy/data-retention terms and result URL policy, then inject credentials via a secret manager before a sandbox image test.

## Automation rules

The rules engine is specification/schema only. Event fan-out worker, run executor, durable action outbox, API/UI, and runtime tests are not implemented. Proposed migrations remain unapplied. Order-event WhatsApp messages use the dedicated WhatsApp outbox; this does not imply the general automation engine is active.
