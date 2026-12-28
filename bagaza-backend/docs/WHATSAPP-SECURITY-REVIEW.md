# WhatsApp Implementation Security Review

**Scope:** local review of the WhatsApp provider, webhook, inbox/outbox, admin APIs/UI, retention code, and proposed schema, updated 2026-12-26 after real local-development inbound verification. This is not a penetration test, Meta live-send verification, or Staging migrated-MySQL concurrency assessment.

## Controls implemented

- Meta POST requests are capped at 256 KiB, rate-limited, and HMAC-SHA256 checked against the exact raw body using timing-safe comparison before persistence. GET challenge comparison is timing-safe. Invalid signatures do not reach the inbox.
- Normalization discards unrelated request fields and media/profile payloads. The durable event key is a SHA-256 hash; application logs do not include message bodies, full phone numbers, access tokens, or webhook signatures.
- Provider errors avoid raw response bodies and credentials. A successful provider HTTP response is recorded as `accepted`; only status callbacks can set `sent`, `delivered`, `read`, or `failed`.
- Unique event/provider/idempotency keys and lease-token compare-and-set protect duplicate events and multi-worker claims. Ambiguous sends and expired in-flight leases become `unknown`, never automatic retries.
- Customer matching requires one exact normalized international phone. Manual linking uses an atomic unlinked-row check. Order creation is explicit, COD-only, and requires order/product/WhatsApp permissions; messages never auto-create orders.
- Admin routes use existing permission guards; sensitive operations write minimized audit details. Message templates are constrained to configured approved name/locale pairs.
- Retention durations are owner-configured independently. Unset values cause no automatic deletion/redaction. Proposed attempt-history foreign keys use `RESTRICT`.
- Live transport defaults off. The worker exits unless the Meta provider is explicitly enabled and requires complete provider configuration plus explicit live-send enablement before draining the outbox. Production deployment, Staging/Production migration, and live sends were not performed; only local-development inbound receiving was verified.
- Embedded Signup phase 1 exchanges the one-time code server-side only; the exchanged token is used transiently to verify WABA/phone ownership and is discarded, never returned, logged, or stored. The status endpoint returns only env-derived readiness and never the App Secret. The exchange route requires `whatsapp.manage`, is rate-limited, validates identifier shape, and audits only outcome codes/flags.
- Admin Embedded Signup accepts session messages only from exact Facebook HTTPS origins (never suffix matching), loads the SDK only from `https://connect.facebook.net`, and uses a narrow CSP with COOP `same-origin-allow-popups`. The feature and webhook-subscription flags default off; no live Meta call was made in tests.

## Residual risks and go-live blockers

1. `prisma/proposed-migrations/004_whatsapp_inbox_outbox.sql` was applied manually to the local development database only and is not tracked by `_prisma_migrations` or installed under `prisma/migrations/`. ORM/runtime behavior, foreign-key/index compatibility, lease contention, transaction semantics, and legacy backfill still need isolated Staging migration and validation after owner approval.
2. No retention period was supplied. Until approved values are configured, message bodies, normalized phone numbers, event metadata, and delivery metadata remain stored according to the host's database retention/backup controls.
3. Meta app/WABA/phone IDs are configured on local development and a real inbound webhook was accepted on 2026-12-26. No system-user access token is configured, no templates are approved, and outbound Meta calls/live delivery remain unverified. Fake-fetch tests do not establish live provider compatibility for sending.
4. The local development admin browser session and Inbox were verified; no isolated Staging DB, Staging admin account, or Staging browser validation exists yet.
5. The common audit writer is best-effort and intentionally does not fail business operations if audit persistence is unavailable. Operations must monitor audit storage health before relying on audit completeness.
6. Ambiguous sends require operator/provider reconciliation. There is no automated provider-side lookup that can prove whether an unknown send was delivered.
7. Order-status text is queued idempotently; outside the 24-hour service window it is not sent as free-form text. Before activation, map business events to actual Meta-approved templates and validate their parameter requirements.
8. The App Secret previously exposed in chat is still the one in use for local inbound verification. It must be rotated in Meta and updated in `.env`/secret config, then the API restarted, before production or Embedded Signup use. Phase 1 is env-based, stores no connection/token record, and has not been exercised against real Meta popups, a real Configuration ID, or a Tech Provider/Solution Partner review. Local `.env` alias support does not establish Meta-side readiness.

## Required release gates

- Explicit owner approval of retention windows and of a versioned migration path/rollback that reconciles the manually applied local-dev 004 schema without re-applying it or touching Staging/Production without backup and approval.
- Isolated Staging identity/grants, Production host denylist, verified backup/restore, and separately reviewed single-proposal migration path.
- Rotate the exposed Meta App Secret, use canonical secret names, and provision a least-privilege system-user access token plus approved templates through a secret manager.
- HTTPS callback challenge/signature verification, duplicate processing, customer/order association, retry/unknown reconciliation, and browser/RBAC/audit tests on Staging.
- Explicit approval for the first real internal Staging message. Keep Production sending disabled until separately authorized.
