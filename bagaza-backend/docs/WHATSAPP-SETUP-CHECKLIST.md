# WhatsApp Cloud API — Owner/Administrator Checklist

**Local development status (2026-12-26):** official Cloud API receiving → Inbox works on the local development machine. A real signed Meta webhook POST was accepted (`200`) over a temporary HTTPS Quick Tunnel, persisted by the worker, and displayed in the Arabic admin Inbox (thread `#3`). The `004_whatsapp_inbox_outbox` schema was applied manually to the local development database only and is **not** tracked by `_prisma_migrations` or present in `prisma/migrations/`. No Staging or Production database was used. Live sending remains disabled (`WHATSAPP_LIVE_SEND_ENABLED=false`). The previously exposed Meta App Secret still requires rotation in Meta and in protected local/secret configuration. No system-user access token (`WHATSAPP_META_ACCESS_TOKEN`) is configured yet, so Graph API verification, template management, and live send tests remain blocked. The Cloudflare Quick Tunnel is temporary and is not a production callback.

Do not paste any secret into chat or a ticket. Provision values in the deployment secret manager and share only non-secret IDs/configuration through the approved admin channel.

## Meta account and phone

- [x] Meta app, WhatsApp Business Account, and business number are configured for local development (non-secret IDs in untracked `.env`; values are not documented here).
- [x] The app/WABA delivers `messages` webhook events for the current test number (proven by a real inbound message on 2026-12-26).
- [ ] Confirm business verification and any Tech Provider / Solution Partner requirements needed for production and Embedded Signup.
- [x] Supply the WABA ID, phone-number ID, and Graph API version explicitly in local configuration (canonical `WHATSAPP_META_*` names are preferred; aliases from the existing `.env` are still accepted).
- [ ] Provision a separate Staging/Production business number; do not reuse a personal or customer-service number without approval.
- [ ] Create and approve localized utility templates for order confirmation, preparation, dispatch, courier assignment, out-for-delivery, delivered, delivery failure, and COD collection; record exact `name:language` pairs in `WHATSAPP_APPROVED_TEMPLATES`.

## Secrets and endpoint

- [ ] **Rotate the previously exposed Meta App Secret in Meta**, update protected local/secret configuration, and restart the API. Use the canonical `WHATSAPP_META_APP_SECRET` name; the current `.env` still relies on the `META_APP_SECRET` alias. Rotating Meta first without updating the app causes `401` webhook failures until both sides match.
- [x] Webhook verify token configured; `GET /webhooks/whatsapp` challenge verified locally without logging the token.
- [x] Raw-body `X-Hub-Signature-256` verification accepted a real Meta delivery on local development.
- [ ] Provision a least-privilege system-user access token as `WHATSAPP_META_ACCESS_TOKEN` (`whatsapp_business_messaging`; add `whatsapp_business_management` only if the app must manage templates). Currently missing.
- [x] HTTPS callback reachable for local development via temporary Cloudflare Quick Tunnel.
- [ ] Provision a stable domain, TLS certificate, and permanent HTTPS callback for Staging/Production.
- [ ] Decide and approve message-content, delivery-metadata, and webhook-metadata retention days. Values are currently unset, so automatic redaction is disabled.
- [ ] Confirm webhook payload size/rate limits and Meta retry behavior with the operator owning the endpoint.

## Local development receiving gate

- [x] Schema `004_whatsapp_inbox_outbox` applied manually to the local development DB only; tables exist and Prisma validates.
- [ ] Promote/reconcile the schema into the approved versioned migration workflow after review, backup, and Staging validation. Until then, do not run SQL 004 again against the current dev DB and do not assume `prisma migrate deploy` is usable.
- [x] Worker (`bagaza-worker` under PM2) processes inbound events while live sending is off; logs show no worker errors.
- [x] Signed local/public duplicate and E2E webhook tests passed on local development; synthetic rows were cleaned up.
- [x] Real inbound message processed and visible in the admin Inbox (thread `#3`, `+201277756831`, text `دددد`, message status `received`); browser login and thread read were audited. The thread currently shows `مقروءة` because it was opened.
- [ ] Validate on an isolated Staging DB with a verified backup/restore and migrated MySQL concurrency checks.
- [ ] Verify permissions and audit records on Staging for inbox read, customer linking, order association, text/template queueing, retries, and status updates. Offline route tests exist.
- [ ] Verify signature failures and malformed payloads on Staging; offline tests exist.
- [ ] Send one separately approved real test message to an internal Staging recipient and verify its Meta message ID and delivery status callback. Blocked until secret rotation, access token, approved templates, and explicit owner approval.

## Runtime values (secret-managed; no tracked values)

- `WHATSAPP_PROVIDER=meta-cloud-api`
- `WHATSAPP_META_ENABLED=true` (currently true for local development receiving only)
- `WHATSAPP_META_GRAPH_VERSION=vNN.N` (currently configured locally; confirm Meta still supports it at provisioning time)
- `WHATSAPP_META_WABA_ID` and `WHATSAPP_META_PHONE_NUMBER_ID=<non-secret Meta IDs>`
- `WHATSAPP_META_ACCESS_TOKEN=<secret>` — currently missing
- `WHATSAPP_META_APP_SECRET=<rotated secret>` — rotation pending
- `WHATSAPP_META_VERIFY_TOKEN=<secret>`
- `WHATSAPP_LIVE_SEND_ENABLED=false` until every Staging gate passes and the owner explicitly approves sending.

Retention variables are `WHATSAPP_MESSAGE_CONTENT_RETENTION_DAYS`, `WHATSAPP_DELIVERY_METADATA_RETENTION_DAYS`, and `WHATSAPP_WEBHOOK_METADATA_RETENTION_DAYS`; do not set a duration without owner approval. Do not enable live sending merely because inbound webhooks work.
