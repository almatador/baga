# WhatsApp Cloud API Setup Guide

**Status (2026-12-26):** local-development receiving is verified end to end through the official Cloud API: a real signed Meta webhook POST was accepted, processed by `bagaza-worker`, and shown in the Arabic admin Inbox. Migration `004_whatsapp_inbox_outbox` was applied manually to the local development database only and is still outside `prisma/migrations/`; Staging/Production were not touched. Live sending remains disabled. The phase-1 Embedded Signup preparation stays offline-tested only with its flags off, and the App Secret still needs rotation before live Embedded Signup or production use.

The admin WhatsApp Inbox works on the current local development database. On a database where migration 004 has not been applied, the screen still shows an explicit migration-pending notice (`503 SCHEMA_NOT_READY`) rather than a server error. The Embedded Signup card on the Settings screen works from environment readiness alone and does not require that migration.

## Current state

Local development has a working official Meta webhook receiver, durable inbox worker, and admin Inbox; it is not a Staging or Production deployment. The schema change was hand-applied to the dev database and the public callback uses a temporary Cloudflare Quick Tunnel. `WHATSAPP_META_ACCESS_TOKEN` is still missing, so Graph API verification, template management, and live send tests are blocked. The project still has no approved migration-apply command for other environments. Do not connect this application to Staging or Production, run SQL/migrations there, or enable live sends as part of this guide without separate owner authorization.

## Official Embedded Signup (phase 1)

The admin settings screen uses Meta's official Embedded Signup flow (`FB.login` with `config_id` and `response_type: 'code'`) from the Facebook JS SDK. It does not use Baileys, QR pairing, or a custom OTP form; Meta performs business-number verification.

- The browser receives only the public App ID and Configuration ID. The Authorization Code is posted to `POST /whatsapp/connection/exchange`, and the server exchanges it immediately (codes expire after 5 minutes). The exchanged token is used transiently to verify that the WABA and phone number belong to it, then discarded; it is never returned to the browser, logged, or stored. A separate system-user token for live sending remains pending confirmation.
- `GET /whatsapp/connection` reports env-derived readiness and never returns the App Secret. Readiness does not mean connected: the UI shows "verified" only after a successful server-side exchange and ownership check.
- Phase 1 does not persist WABA/phone/connection state in the database. Dashboard-managed persistence is deferred to a future migration 005 review; migration 004 was applied manually to the local development database only and remains outside `prisma/migrations/`, while the other SQL proposals remain unapplied.
- Both Embedded Signup v4 session info (`waba_id`, `phone_number_id`) and v5 session info (`messaging_account_ids`, `phone_number_id`) are accepted; the code does not force a version. `FINISH` and `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` are handled, and cancel/error events clear the pending attempt.
- Helmet allows only the exact HTTPS origins required by the Facebook JS SDK (`connect.facebook.net`, `www.facebook.com`, `web.facebook.com`, `graph.facebook.com`) and sets COOP to `same-origin-allow-popups` so the login popup can return its result. No `unsafe-inline` or `unsafe-eval` script execution is allowed.
- `WHATSAPP_EMBEDDED_SIGNUP_ENABLED` and `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE` default to `false`. Live sending (`WHATSAPP_LIVE_SEND_ENABLED`) and the Meta provider stay off by default.

### Embedded Signup environment variables

Configure secrets only through protected Staging configuration or the local untracked `.env`, never in tracked files, logs, docs, tests, or chat:

- `WHATSAPP_EMBEDDED_SIGNUP_ENABLED=true` only when the owner is ready to test the flow; leave `false` until then.
- `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE=true` only when the app should call `POST /{waba-id}/subscribed_apps` after verification; leave `false` until webhook subscription is approved.
- `WHATSAPP_META_APP_ID` — Meta App ID (public browser value).
- `WHATSAPP_META_CONFIG_ID` — Configuration ID of the Embedded Signup Facebook Login for Business configuration (public browser value).
- `WHATSAPP_META_APP_SECRET` — server-only; must be the rotated secret, never the previously exposed value.
- `WHATSAPP_META_GRAPH_VERSION` — an API version Meta currently supports at provisioning time (the code defaults to `v27.0`; set it explicitly when Meta advances versions).
- `WHATSAPP_META_WABA_ID` and `WHATSAPP_META_PHONE_NUMBER_ID` — optional expected identifiers. When configured, a verified session whose identifiers differ is reported as `mismatch` instead of `matched`.
- The shorter local `.env` spellings `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, and `META_GRAPH_VERSION` are accepted as aliases; canonical `WHATSAPP_META_*` values win when both exist.
- Existing webhook settings (`WHATSAPP_META_ENABLED`, `WHATSAPP_META_VERIFY_TOKEN`, `WHATSAPP_META_APP_SECRET`, `WHATSAPP_PROVIDER`, `WHATSAPP_META_ACCESS_TOKEN`) remain required for inbound webhooks and live sending. `WHATSAPP_LIVE_SEND_ENABLED` stays `false` during phase 1.

### Before any live Embedded Signup test

1. Rotate the Meta App Secret that was exposed in chat, update the local/secret-managed value, and confirm the old secret is revoked. Do not reuse the exposed value.
2. Confirm the App ID and Configuration ID belong to the intended Meta app, the configuration uses the Embedded Signup variation, and the app has the required `whatsapp_business_management` / `whatsapp_business_messaging` advanced access and business verification/Tech Provider status as applicable.
3. Confirm the staging HTTPS origin is registered in the Meta app's allowed domains / OAuth settings and that the app is not in a mode that blocks the selected business assets.
4. Confirm the callback `https://<staging-origin>/webhooks/whatsapp` is reachable over HTTPS, subscribes to `messages`, and passes the GET challenge. `account_update` can be subscribed; the current webhook safely ignores it.
5. Decide the token strategy before enabling sending: the transient Embedded Signup token is not stored, so a system-user token for Cloud API sending must be provisioned separately and confirmed.
6. Confirm how phone-number registration/PIN handling will be completed in Meta's flow (Meta handles onboarding/OTP; BAGAZA does not collect or store a PIN).
7. Use only an internal/disposable staging recipient and keep `WHATSAPP_LIVE_SEND_ENABLED=false` until a separate explicit approval. Offline tests do not prove live Meta compatibility.

## Required owner decisions and external resources

1. Decide and approve separate retention durations for message content, delivery metadata, and webhook metadata. Leave all corresponding environment values blank until that decision exists.
2. Provision a Meta Business Portfolio/app, WhatsApp Business Account, registered business number, phone-number ID, and a least-privilege system-user token.
3. Create and approve the localized utility templates required by the business. Record exact approved template name/language pairs; do not infer names or approval.
4. Generate separate App Secret and webhook verify token in a secret manager.
5. Provision an isolated Staging database, staging-only account/grants, exact expected host/schema identity, complete Production-host denylist, and a verified isolated backup/restore.
6. Review the proposed schema/rollback and establish a separately reviewed single-proposal Staging migration procedure. Current Prisma mutation commands intentionally fail closed.
7. Provide a public HTTPS callback that routes Meta to `/webhooks/whatsapp`.

## Secret-managed runtime configuration

Set values only in protected Staging configuration, never in tracked files, logs, shell history, or chat:

- `WHATSAPP_PROVIDER=meta-cloud-api`
- `WHATSAPP_META_ENABLED=true`
- `WHATSAPP_LIVE_SEND_ENABLED=false` during webhook-only validation; sending requires a separate explicit approval.
- `WHATSAPP_META_GRAPH_VERSION` to a version supported by Meta at provisioning time.
- `WHATSAPP_META_PHONE_NUMBER_ID`, `WHATSAPP_META_ACCESS_TOKEN`, `WHATSAPP_META_APP_SECRET`, and `WHATSAPP_META_VERIFY_TOKEN`.
- `WHATSAPP_APPROVED_TEMPLATES=name:language,...` containing only approved pairs.
- `WHATSAPP_MESSAGE_CONTENT_RETENTION_DAYS`, `WHATSAPP_DELIVERY_METADATA_RETENTION_DAYS`, and `WHATSAPP_WEBHOOK_METADATA_RETENTION_DAYS` only after the owner has approved each duration.

## Staging validation sequence

1. Complete the staging identity/backup checks and migration approval first. No command in this repository currently applies the proposed SQL.
2. Apply only through the separately approved Staging procedure. Review foreign keys, unique constraints, indexes, legacy-row backfill, and rollback limitations.
3. Deploy with `WHATSAPP_LIVE_SEND_ENABLED=false`. Configure Meta's webhook subscription to the `messages` field and complete the GET challenge.
4. Verify a valid HMAC event is persisted and acknowledged; invalid signatures receive 401; malformed payloads receive 400; duplicate webhook events do not repeat effects.
5. Verify an exact unique customer match, an ambiguous/unmatched customer, manual linking, and manual COD order creation using a disposable internal conversation. Confirm no message automatically creates an order.
6. Verify outbox idempotency, text service-window restriction, template allowlist, retry scheduling, expired-lease recovery, `unknown` outcomes, and status callbacks.
7. Validate inbox permissions and audit events for read, send, retry, customer linking, and order association. Confirm audit data excludes message text and full phone numbers.
8. Only after a separate approval, enable live sending for one internal Staging recipient. Verify the provider ID and actual delivery callback. This is the first step that sends a real WhatsApp message.
9. Keep Production disabled until Staging evidence and explicit Production authorization exist.

Mock-provider and fake-fetch tests are offline tests, not live Meta verification. See `WHATSAPP-SETUP-CHECKLIST.md`, `WHATSAPP-OPERATIONS.md`, and `WHATSAPP-SECURITY-REVIEW.md`.
