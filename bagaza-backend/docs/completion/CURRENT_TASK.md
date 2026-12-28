# BAGAZA — Continuation checkpoint

## Current mission — WhatsApp Control Center (phase 3, 2026-12-28)

**Status:** Control Center backend, proposed migration, admin UI, and offline tests are implemented. No database, migration, live Meta, or live-send operation was performed; `WHATSAPP_LIVE_SEND_ENABLED=false` remains the default. Proposed `006_whatsapp_control_center` is NOT applied.

- Backend: added `control-center.policy.ts`, `control-center.service.ts`, and `control-center.routes.ts`; extended thread list/detail/order routes (`service_window`, internal notes, customer summary, linked orders, `cod_confirmed`), inbound automation hook, outbox non-text/template guard, customer order-status template mapping + notification toggle, worker heartbeat upsert, and route-permission mappings for every new endpoint. Quick replies CRUD, internal notes (never queued), thread open/closed, customer candidate search/create-from-thread (requires `customers.create`), attachment precheck (`media-policy.ts`, metadata only, not sent), template catalog/local/sync/status mappings/test-send, automation settings + keyword triggers, health dashboard counts/env presence, and dead-event/failed-message reprocessing.
- Admin UI: `/admin/` WhatsApp screen now has four tabs (Live Inbox, Templates, Automation, Settings & Health) with filters, 24h service-window countdown + expired alert, message states/failure/retry, quick replies usable in chat, internal notes, customer/order side panel (create/link customer, multi-item quick order with required COD confirmation), approved/local templates + status mappings + test-send gating, automation business hours/timezone/triggers, and health/error reprocessing. Migration-pending state degrades gracefully (`SCHEMA_NOT_READY` -> Arabic notice). Cache-bust updated to `v=20261228a`.
- Schema proposal: added eight 006 models to `prisma/schema.prisma` and local Prisma Client generated; SQL/rollback/README live only in `prisma/proposed-migrations/006_whatsapp_control_center.sql` (plus `.rollback.sql`). No migration was copied into `prisma/migrations/`; do not re-run manually applied `004_whatsapp_inbox_outbox.sql` and do not apply `005`/`005b` or `006`.
- Tests: new policy/routes/service/customer-status test files plus expanded outbox durability, route/permission, and updated Embedded Signup SPA marker (`whatsAppSchemaPendingHtml`) tests. No real DB, Meta API, template sync, or live message was exercised. Local dev DB lacks 006 tables, so browser/live verification is limited to degraded mode.
- Verification (2026-12-28): Build PASS, Lint PASS, worker TypeScript check PASS, full Vitest **46 files / 450 tests** PASS (run without concurrent heavy jobs; migration-gate spawn tests exceeded 15s only under earlier parallel load and passed isolated), admin SPA syntax PASS, `git diff --check` PASS (advisory LF/CRLF only). Real DB migration/Staging/Meta sync/live send/media upload: BLOCKED / NOT TESTED.
- Safety invariants preserved: single-tenant architecture; Batch 3 helpers (`credential-cipher`, `webhook-routing`, `media-policy`, `retention-policy`) unchanged in contract; no secrets/token values exposed; no data deletion; no commit/push/deploy.

## Previous checkpoint — Production Readiness & Multi-Tenant Completion

**Status:** Phase 0 discovery, Phase 1 local production hardening, and Phase 2 tenancy proposal/context foundation are complete offline; no DB/migration/live-send/secret changes.

- New docs: `docs/completion/EXECUTION-PLAN.md` (file-linked phases + approval gates), `docs/completion/IMPLEMENTATION-PROGRESS.md` (running log), `docs/completion/TENANCY-GAP-MAP.md` (64-model inventory + legacy tenant backfill plan), `docs/completion/PRODUCTION-READINESS-MASTER-REPORT.md` (draft honest status).
- Phase 1 code: fail-closed production config policy; `TRUST_PROXY=false`; token/hidden `/metrics` with constant-time comparison and 503 safety; `/ready` probe; secret-safe error logging + pino redaction; graceful API/worker shutdown with Windows `SIGBREAK` and worker heartbeat/stage isolation; upload static allowlist/headers; `POST /auth/change-password`; PM2 restart policy.
- Phase 2 proposals/foundation: `prisma/proposed-migrations/005_multi_tenancy_foundation.sql` + rollback (tenants, deterministic `bagaza-legacy` / `BAGAZA Legacy`, `tenant_id` backfill/FK on 60 tables); `005b_multi_tenancy_uniques.sql` + rollback (tenant-scoped composite uniques, `conversation_settings(tenant_id,key)` PK, per-tenant `whatsapp_settings` preflight, intentionally global callback/provider/relation keys); README dependencies/risks; `src/core/tenancy` AsyncLocalStorage context; optional validated `tid` in `verifyAccessToken`.
- Phase 5/6 offline foundation (Batch 3): `src/core/security/credential-cipher.ts` (tenant-bound AES-256-GCM keyring/rotation), `src/domains/whatsapp/services/webhook-routing.ts` (WABA+phone-id route resolver, no sender-phone routing), `media-policy.ts` (MIME/size/magic-byte + Meta media URL validation), `retention-policy.ts` (explicit day validation + cutoff; `retention.service.ts` reuses it). Pure helpers only — not wired to env/DB/routes/workers; no storage/deletion/credential persistence.
- Verification (Batch 3): Build PASS, Lint PASS, full Vitest **42 files / 383 tests** PASS, SPA syntax PASS, `git diff --check` PASS. No DB connection, migration, SQL, secret rotation, live send, media download/storage, Staging/Production access, commit/push/deploy.
- Open design decisions before applying Phase 2 migration: tenant login identity model, multi-tenant membership/platform admin policy, legacy tenant id/slug confirmation, per-tenant WhatsApp credential storage/key-management procedure, retention/media policy, `whatsapp_settings` duplicate preflight, and migration approval + isolated Staging/backup-restore.
- Next safe work: offline tenant-aware membership/authorization policy helpers and route/worker guard design (no `tid` issuance until approved schema/model); runtime tenant scoping, credential persistence, media storage, and Staging rehearsal remain blocked by approvals.
- Existing local-dev state remains: migration `004_whatsapp_inbox_outbox` manually applied only to local dev DB (outside versioned migrations, never re-run there); live send still disabled; Meta App Secret rotation and `WHATSAPP_META_ACCESS_TOKEN` still blocked externally.

## Previous checkpoint — WhatsApp receiving → Inbox verified locally (2026-12-26)

**Status:** official Meta Cloud API receiving, durable inbox processing, and the Arabic RTL admin Inbox are verified on local development. Secret rotation, system-user access token, Staging/Production migration, and live sending remain open.

- Real signed Meta webhook POST accepted (`200`) over a temporary HTTPS Quick Tunnel, persisted, processed by `bagaza-worker`, and displayed in the admin Inbox; browser login and thread read were audited. The thread is currently marked read after opening.
- Schema `004_whatsapp_inbox_outbox` was applied manually to the local development database only. It remains outside `prisma/migrations/` and is not recorded in `_prisma_migrations`; do not re-run it against the local dev DB.
- Worker runs under PM2 as `bagaza-worker`; live sending stays disabled (`WHATSAPP_LIVE_SEND_ENABLED=false`). `WHATSAPP_META_ACCESS_TOKEN` is missing, so Graph verification, template management, and live outbound tests are blocked.
- App Secret rotation in Meta and canonical `WHATSAPP_META_APP_SECRET` update are still required; the current `.env` uses aliases `META_APP_SECRET` / `META_WEBHOOK_VERIFY_TOKEN`.
- Hardened webhook normalization/identity filtering, transaction options, monotonic thread timestamps, and worker env loading; fixed date-dependent supplier-confirmation tests; updated current-state docs.
- Verification: build, lint, SPA syntax checks, and **30 files / 326 tests** pass. Staging/Production migration, live send, and live Embedded Signup have not been verified. The Cloudflare Quick Tunnel is temporary.
- Detailed prioritized project gaps are recorded in [`BLOCKERS.md`](BLOCKERS.md) and summarized in the handoff response.

## Previous task — Meta WhatsApp Embedded Signup (phase 1)

**Status:** phase-1 preparation implemented and offline-verified; live activation is blocked and feature/live flags remain off.

- Added env-based Embedded Signup configuration (`WHATSAPP_EMBEDDED_SIGNUP_ENABLED`, `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE`, `WHATSAPP_META_APP_ID`, `WHATSAPP_META_CONFIG_ID`, optional expected WABA/phone IDs, `WHATSAPP_META_GRAPH_VERSION`). The local `.env` short names (`META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION`) are accepted as aliases; canonical names win. The webhook route also accepts the short verify-token/app-secret aliases.
- Added `GET /whatsapp/connection` (`whatsapp.read`) for env-derived readiness without secrets and `POST /whatsapp/connection/exchange` (`whatsapp.manage`, rate-limited) for server-side Authorization Code exchange, transient-token WABA/phone ownership verification, optional app subscription, minimal audit events, and no token exposure. No DB persistence or schema change; future dashboard persistence remains deferred (migration 004 stays unapplied).
- Added admin settings connection card and official Facebook JS SDK flow (`FB.login` with `config_id`, `response_type: 'code'`), exact Facebook origin checks, v4 (`waba_id`, `phone_number_id`) and v5 (`messaging_account_ids`, `phone_number_id`) handling, cancel/error handling, and status refresh. Meta performs OTP; BAGAZA does not collect a PIN.
- Added narrow Facebook CSP allowlist (`connect.facebook.net`, `www.facebook.com`, `web.facebook.com`, `graph.facebook.com`, static FB image host) and COOP `same-origin-allow-popups`; no unsafe-inline/unsafe-eval in `script-src`.
- Updated docs (setup guide, integration contract, security review, API reference) and tests. Final offline verification: `npm run build` PASS, `npm run lint` PASS, full Vitest **30 files / 319 tests passed**, Prisma validate PASS with a synthetic loopback URL, admin/public SPA syntax PASS, env/readiness check PASS without printing secrets, scan/git diff whitespace PASS.
- Local browser smoke against `http://localhost:3000/admin/` after operator login: dashboard and Settings render, and the Settings Embedded Signup card correctly shows disabled/readiness state. Because the live DB still does not have proposed migration 004 applied (`whatsapp_threads` absent), missing-schema Prisma errors `P2021`/`P2022` now map to `503 SCHEMA_NOT_READY` without table details and the WhatsApp inbox shows an explicit Arabic migration-pending state rather than `Internal Server Error`. No database schema/data change was made; the inbox remains unavailable until an approved migration is applied.
- Actual local `.env` readiness check (values not printed): `enabled=false`, `ready=false`, `webhookConfigured=true`, `metaEnabled=false`, `liveSendEnabled=false`, `subscribe=false`; WABA/phone/graph-version values are not configured.

### Blocked before live Embedded Signup testing

- Rotate the App Secret exposed in chat in Meta and update `.env`/secret manager; the current `META_APP_SECRET` may still be the exposed value.
- Confirm the Configuration ID belongs to the intended Meta app and uses the Embedded Signup variation; verify Tech Provider/Solution Partner status, advanced permissions, business verification, and staging HTTPS origin/allowed domains.
- Confirm webhook callback `/webhooks/whatsapp` reachability over HTTPS, `messages` subscription, and `account_update` handling (currently safely ignored).
- Decide/provision the system-user token for later sending (the transient Embedded Signup token is discarded), phone-number registration/PIN handling in Meta's flow, Staging DB identity/backup, and migration approval.
- Set `WHATSAPP_EMBEDDED_SIGNUP_ENABLED=true` only for an approved staging test; keep `WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE=false`, `WHATSAPP_META_ENABLED=false`, and `WHATSAPP_LIVE_SEND_ENABLED=false` until separately approved.
- No real Meta request, popup test, DB connection, migration, commit, push, or deploy occurred in this batch.

**Updated:** 2026-12-18
**Branch:** `main`
**Working tree:** contains numerous modified/untracked project files, including changes that predate this batch; all were preserved. No commit/push/deploy has occurred.

## Previous checkpoint — Durable WhatsApp Inbox/Outbox

**Status:** implementation and offline verification are complete; external activation is blocked.

- Added raw-body Meta webhook challenge/signature handling, normalized durable inbox events, duplicate-event prevention, leases, bounded retries, incoming-message persistence, exact customer matching, and delivery receipt processing.
- Added idempotent outgoing messages and per-attempt history; ambiguous outcomes and expired sending leases become `unknown` and are not resent automatically. Provider acceptance is not reported as delivery.
- Added explicit order-event notification enqueueing, protected admin APIs, Arabic RTL inbox actions, COD-only manual order creation, approved-template allowlisting, and configurable redaction with no default retention period.
- Added focused offline tests for webhook verification, inbox/outbox recovery and idempotency, customer matching, status updates, templates, retention, route permissions, admin workflows, and schema proposals.
- Final offline verification: `npm run build` PASS, `npm run lint` PASS, full Vitest **29 files / 296 tests passed**, Prisma validate/generate PASS with a synthetic loopback URL, admin/public SPA syntax PASS, and `git diff --check` PASS.
- The schema and SQL/rollback remain proposals only. No database or Staging validation was performed; live sending remains disabled. Mock/fake-fetch tests are not live Meta tests.
- Outstanding: owner-approved retention periods, reviewed migration and safe single-proposal Staging application path, isolated Staging credentials/backup/restore, Meta WABA/phone/secrets/templates/HTTPS callback, authenticated browser verification, and explicit approval for any real Staging message.

**Updated:** 2026-12-16
**Branch:** `main`
**Working tree:** contains numerous modified/untracked project files, including changes that predate this batch; all were preserved. No commit/push/deploy has occurred.

## Historical checkpoint — Staging-safe readiness before durable WhatsApp layer

**Status at this checkpoint:** اكتمل محليًا (Build/Lint/Vitest 24/266) — durable inbox/outbox was not yet implemented.

### Completed in this batch

- Implemented an offline-testable Meta Cloud API provider interface/adapter, explicit mock adapter, E.164 normalization, text/template construction, webhook HMAC/challenge verification, and minimized incoming message/status normalization.
- Disabled Baileys live transport. Mock worker mode does not connect, drain queues, persist delivery success, or claim provider connectivity. `/whatsapp/simulate` is blocked in Production and no longer records mock replies as sent.
- Added audit for manually queued WhatsApp messages with masked/minimized details; text length is bounded and caller metadata is not stored. UI says delivery is disabled.
- Added read-only Staging preflight runner for host/schema/user/server/version/grants/migration-state inspection. It was not executed. Prisma migration status runner accepts only exact `status`; alternate config and mutation arguments are rejected.
- Closed a runner-marker weakness discovered in final review: project `prisma.config.js` now rejects all Prisma mutation commands and Studio unconditionally, even if a caller supplies the runner marker/approval flags. `prisma:studio` and seed aliases are disabled; seed always fails closed. Only guarded read-only migration status remains available.
- Disabled migration npm aliases and direct seed workflow; seed no longer prints generated passwords. Disabled unguarded `db-inspect` and local PII snapshot exports. Admin/auth/commerce smoke scripts reject password CLI args and verify Staging identity before app import.
- Added workflow readiness audit, Meta integration guide/checklist, migration-security and Staging provisioning guides, and updated API/runbook/integration docs.
- Completed the supplier-confirmation loop without a schema change: a public token page (`/supplier-confirm/#<token>`) and JSON lookup/respond endpoints show only order reference + variants, claim the confirmation with a compare-and-set, enforce TTL/rate limits, and audit without the token or note body. Order payloads never include the token; `GET /orders/:id/supplier-link` (requires `orders.supplier`) returns the copyable link, and the admin order screen shows it with its expiry.

### Not complete / blocked

- No public Meta webhook endpoint, durable provider inbox/outbox, worker leases/retry/status history, admin conversation UI, real Meta credentials, template approvals, or live delivery. Official Meta docs require raw-body `X-Hub-Signature-256` verification and document retries, making durable deduplication necessary; current code only supplies verification/normalization primitives.
- The public supplier confirmation page/endpoints have unit and route tests only; a real browser session against migrated Staging MySQL, including concurrent response behavior, is still unrun.
- Existing `whatsapp_messages` does not have unique app idempotency/lease/delivery-attempt schema. `whatsapp_events` has no durable retry lease. Requires a reviewed and separately approved migration.
- Staging DB identity/grants, admin account, Docker/MySQL tools, recent Staging backup and isolated restore drill are not verified. Browser QA and commerce smoke remain unrun.
- No SQL mutation command is enabled. Supplier activation SQL is outside Prisma's deployable migration directory; `migrate deploy` could apply all pending migrations, so it is not a safe single-proposal runner. Both supplier and automation SQL remain unapplied.
- Automation is specification/schema only; no event producer, fan-out worker, executor, API/UI, or runtime tests.

## Verification completed in this batch

- `npm run build`: PASS.
- `npm run lint`: PASS.
- `npx vitest run --maxWorkers=1`: PASS, 24 files / 266 tests (21 new tests in this batch, including supplier confirmation, link authorization, and route-permission coverage).
- `node --check public/admin/app.js` and `node --check public/supplier-confirm/app.js`: PASS.
- `npx prisma validate` and `npx prisma generate`: PASS with a synthetic loopback URL; neither command contacted a DB.
- `git diff --check`: exit 0; only Git LF/CRLF advisory messages.
- Adversarial direct Prisma mutation test supplies valid-looking staging settings plus a forged runner marker; `migrate deploy` is rejected in config before any database connection.
- Re-generated the supplier forward proposal from schema files after removing only the three supplier activation additions in a temporary schema copy; generated additions/defaults/index match the proposal. Read the rollback again; it discards state after use.
- A no-URL Prisma validation was also attempted and rejected because Prisma config intentionally skips implicit dotenv loading; this was not a schema failure.

## Exact next action

An administrator must provision an isolated Staging MySQL instance and dedicated staging-only principal, supply the exact expected host/port/schema/user and complete production-host denylist through protected configuration, and document a recent backup plus successful isolated restore drill. Then run only the read-only `npm run staging:preflight` after verifying those values; do not run a migration/status command yet. Before any supplier or WhatsApp migration, review and enable a dedicated single-proposal Staging apply procedure because `migrate deploy` applies the pending migration set and the current runner intentionally has no SQL-apply mode. Separately approve the WhatsApp content, delivery-metadata, and webhook-metadata retention periods; review `prisma/proposed-migrations/004_whatsapp_inbox_outbox.sql` and its destructive rollback; and provision Meta app/WABA/number/secrets/templates/HTTPS callback. The durable webhook inbox/outbox is implemented and offline-tested, but it must not be connected to Staging or enabled for live delivery until those gates and a migrated-MySQL/browser validation pass are complete.

## Safety invariants

- No database or external Meta request has been made in this batch. Synthetic `DATABASE_URL` values were used only for Prisma validate/generate; those commands do not connect.
- No production resource access/change, SQL execution, migration, seed, commit, push, or deploy.
- Secrets were not read from `.env` or printed; smoke passwords are never command-line arguments.
- Approved project workflow refuses migration/seed mutations. External Prisma `--config`, arbitrary SQL clients, and host administrators cannot be controlled by repository code; isolate network and DB grants to Staging-only.
