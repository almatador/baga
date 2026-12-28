# BAGAZA — Implementation Progress

**Last updated:** 2026-12-26
**Working tree:** preserved pre-existing uncommitted/untracked work; no commit, push, deploy, SQL application, DB write, secret rotation, or live send performed.

## Status dashboard

| Phase | Status | Evidence / notes |
|---|---|---|
| 0. Discovery | PASS | Read-only review of repo, schema (64 models), migrations/proposals, staff env/docs, security gates, tests, workers, completion docs |
| 1. Local production hardening | PASS | Build/lint/SPA syntax/Vitest passed offline; no DB or live provider call |
| 2. Tenancy model & migration proposal | PASS (offline proposal; SQL NOT TESTED) | `TENANCY-GAP-MAP.md`; `005` foundation + rollback; `005b` tenant-scoped uniques + rollback; README/preflight/rollback limits; tenant context helpers; optional validated JWT `tid`; no migration applied |
| 3. Tenant identity/auth foundation | BLOCKED | Offline scaffolding only: Tenant AsyncLocalStorage context, ownership helpers, optional signed `tid` validation; login/membership issuance, tenant-aware guards, route wiring, and composite FKs NOT IMPLEMENTED |
| 4. Tenant-scoped domains | BLOCKED | Requires approved tenancy migration and Phase 3/4 wiring; no runtime tenant scoping exists yet |
| 5. Per-tenant WhatsApp connections | BLOCKED | Offline helpers only (`credential-cipher.ts`, `webhook-routing.ts`, `media-policy.ts`, `retention-policy.ts`); no env/DB/runtime wiring. Connection readiness remains env-global; access token missing; Embedded Signup live NOT TESTED |
| 6. Inbox media/retention | BLOCKED | Offline media validation and explicit retention validation/cutoff helpers pass tests; no media download/storage/preview/audit or deletion; retention durations/media storage policy undecided |
| 7. Worker/outbox operations | PASS (offline local hardening) / NOT TESTED (real MySQL) | Stage-isolated errors + heartbeat + graceful stop hardened; real MySQL lease/dead-letter/tenant-isolation verification NOT TESTED |
| 8. Test expansion | PASS (offline) | 42 files / 383 offline tests; Staging/MySQL/real Meta tests NOT TESTED |
| 9. Staging rehearsal | BLOCKED | No isolated Staging identity, backup/restore, HTTPS, or migration approval |
| 10. Master report | BLOCKED | `PRODUCTION-READINESS-MASTER-REPORT.md` records current honest status; finalization blocked by phases 3–9 |

## 2026-12-26 — Batch 1: Phase 1 production readiness hardening

### Changed / added files

- `src/core/config/production-policy.ts` (new): CORS origin normalization/validation, JWT secret weakness check, live-send configuration gate.
- `src/core/config/env.ts`: added `TRUST_PROXY`; validates production policy at boot and fails closed.
- `src/core/plugins/cors.ts`: production rejects wildcard/non-HTTPS/malformed origins.
- `src/core/metrics.ts`: constant-time token check; production `/metrics` returns 404 without `METRICS_TOKEN`; `no-store`; safe 503 on DB errors; added dead-letter/outbox gauges.
- `src/core/logger/logger.ts`: pino redaction list for headers, cookies, passwords, tokens, secrets, database URLs; exported options builder.
- `src/core/errors/safe-error.ts` (new): log-safe error descriptor (name/code only; no message/stack/meta).
- `src/core/errors/error-handler.ts`: 5xx logs use safe error context + method/route/requestId, not raw error.
- `src/app.ts`: `trustProxy` wiring; public `/ready` readiness endpoint (503 when DB down).
- `src/server.ts`: graceful shutdown with 10s timeout, second-signal force exit, Windows `SIGBREAK`, fatal rejection/exception handling, safe errors.
- `scripts/whatsapp-worker.ts`: safe structured logger, heartbeat every 30s (plus non-empty cycles), isolated inbox/outbox/retention failure handling, bounded shutdown, Windows `SIGBREAK`, fail-closed invalid live-send provider config.
- `src/core/plugins/static.ts`: upload path/extension allowlist, traversal rejection, dotfiles deny, `nosniff`/CSP sandbox/CORP headers.
- `src/domains/auth/services/auth.service.ts`: `changePassword` with current-password verification, bcrypt 12, revocation of other sessions, audit events without secrets.
- `src/domains/auth/routes/auth.routes.ts`: `POST /auth/change-password` (authenticated, rate-limited 5/min, strict body validation).
- `ecosystem.config.cjs`: restart policy, `min_uptime`, exponential backoff, `kill_timeout`.
- `.env.example`: `TRUST_PROXY`, production metrics/origin guidance.
- Tests added: `tests/production-policy.test.ts`, `tests/metrics-access.test.ts`, `tests/readiness.test.ts`, `tests/logging-safety.test.ts`, `tests/auth-change-password.test.ts`, `tests/worker-lifecycle.test.ts`; updated `tests/cors-policy.test.ts`, `tests/auth-security.test.ts`.
- Docs created: `docs/completion/EXECUTION-PLAN.md`, `docs/completion/TENANCY-GAP-MAP.md`, `docs/completion/IMPLEMENTATION-PROGRESS.md`, `docs/completion/PRODUCTION-READINESS-MASTER-REPORT.md`.

### Verification (Batch 1 final)

| Check | Result | Details |
|---|---|---|
| `npm run build` | PASS | `tsc` clean |
| `npm run lint` | PASS | ESLint clean |
| `npx vitest run --reporter=dot --maxWorkers=1` | PASS | **36 files, 348 tests passed** at end of Batch 1 |
| `node --check public/admin/app.js` | PASS | exit 0 |
| `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Local env schema import | PASS | `nodeEnv=development`, `trustProxy=false`, `metricsTokenConfigured=false`, `liveSendEnabled=false` (no secrets printed) |
| MySQL/migration/live Meta | NOT TESTED | Prohibited/blocked in this batch |

### Risks and open items (Batch 1)

- Production `/metrics` without `METRICS_TOKEN` now returns 404; operators must configure a token and scrape URL accordingly.
- Production startup now rejects weak `JWT_SECRET`, wildcard/non-HTTPS `CORS_ORIGINS`, or live-send flag without Meta config. Existing production deployments must satisfy these before upgrading.
- `POST /auth/change-password` only tested with mocks; real MySQL/session rotation must be exercised on isolated Staging.
- Rate limiting with `TRUST_PROXY=false` uses socket IP; enable only behind a trusted proxy.
- Worker heartbeat is logged, not yet checked by `/ready` (multi-process orchestration remains deployment-level).
- No per-tenant isolation exists yet in runtime; single-tenant schema/behavior remains unchanged pending Phase 2–4.

## 2026-12-26 — Batch 2: Phase 2 tenancy foundation, constraints and context

### Changed / added files

- `prisma/proposed-migrations/005_multi_tenancy_foundation.sql` (new, NOT APPLIED):
  - creates `tenants` and deterministic legacy row (`bagaza-legacy` / `BAGAZA Legacy`, active);
  - adds nullable + indexed `tenant_id` to all 60 tenant-owned tables, backfills every existing row to the legacy tenant, then enforces `NOT NULL` + FK to `tenants`;
  - excludes shared infrastructure tables (`schema_migrations`, `whatsapp_sessions`, `distribution_worker_heartbeats`, `auth_permissions`);
  - depends on proposed 002/004 tables where those features are present.
- `prisma/proposed-migrations/005_multi_tenancy_foundation.rollback.sql` (new, NOT APPLIED; drops tenant assignments and `tenants`).
- `prisma/proposed-migrations/005b_multi_tenancy_uniques.sql` (new, NOT APPLIED):
  - replaces colliding tenant-generated/business unique keys with `(tenant_id, ...)` composites for customers, auth users/roles, products/variants, orders/invoices, keywords/responses, distribution jobs/targets, WhatsApp archive/groups/threads/messages/state conversations, and automation rules/events/runs;
  - changes `conversation_settings` PK to `(tenant_id, key)`;
  - adds `whatsapp_settings` uniqueness per tenant with a required duplicate preflight query.
- `prisma/proposed-migrations/005b_multi_tenancy_uniques.rollback.sql` (new, NOT APPLIED):
  - restores pre-005b global unique keys/PK; documented that it fails safely once tenants reuse colliding values;
  - leaves 005-added `idx_*_tenant` indexes intact so 005 rollback remains valid.
- `prisma/proposed-migrations/README.md`: documents 005/005b dependencies, legacy tenant slug/id rule, preflight, intentionally global keys, non-transactional MySQL DDL, apply procedure, and destructive rollback constraints.
- `src/core/tenancy/context.ts` + `src/core/tenancy/index.ts` (new): AsyncLocalStorage tenant context, positive bigint tenant validation, scoped where/data helpers, ownership assertion, safe tenant/isolation errors.
- `src/domains/auth/services/auth.service.ts`: optional signed `tid` claim validated as a positive integer and exposed as `tenantId`; login/refresh issuance and membership checks are not yet wired.
- `src/core/security/auth-guards.ts`: request auth context typing extended with optional `tenantId`.
- Tests: `tests/tenant-context.test.ts` (new), `tests/tenant-migration-proposal.test.ts` (new, 6 static SQL/rollback assertions), `tests/auth-service.test.ts` extended for malformed/valid `tid`.

### Verification (Batch 2)

| Check | Result | Details |
|---|---|---|
| `npm run build` | PASS | `tsc` clean |
| `npm run lint` | PASS | ESLint clean |
| `npx vitest run --reporter=dot --maxWorkers=1` | PASS | **38 files, 360 tests passed** |
| `node --check public/admin/app.js` | PASS | exit 0 |
| `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| MySQL/migration/Staging/live Meta | NOT TESTED | No DB connection, SQL application, or live call performed |

### Risks and open items (Batch 2)

- All tenancy SQL is a proposal outside `prisma/migrations/`; no database has been changed. `005`/`005b` have not been syntax- or execution-tested against MySQL.
- MySQL DDL is non-transactional across statements; partial apply is possible, and `whatsapp_settings` unique will fail if legacy duplicates exist (preflight required).
- `005b` rollback cannot succeed once multiple tenants reuse a previously global unique value; collisions need manual resolution.
- Global callback/provider keys and parent-key relation uniques are intentionally retained; runtime queries are still single-tenant and do not enforce tenant ownership on referenced rows. Composite tenant-aware FKs are not implemented.
- `tenant_id` is not yet issued by login/refresh or checked against a membership table; `tid` is only parsed/returned by `verifyAccessToken`. Existing single-tenant behavior is intentionally unchanged.
- Real isolation tests against migrated MySQL and route/worker tenant enforcement remain blocked by migration approval and Phase 3/4 implementation.

## 2026-12-26 — Batch 3: Offline Phase 5/6 foundation helpers

### Changed / added files

- `src/core/security/credential-cipher.ts` (new): tenant-bound AES-256-GCM credential cipher with strict keyring validation (32-byte base64 or raw keys), versioned envelope `v1.<keyId>.<iv>.<tag>.<ciphertext>`, AAD binding tenant id + purpose, random 12-byte IV, retained old keys for decrypt/rotation, `rotate`, canonical base64url checks, and safe error codes without secret material. Not wired to env, DB, or a credential storage model; no real credential encrypted.
- `src/domains/whatsapp/services/webhook-routing.ts` (new): pure metadata-only resolver matching `meta-cloud-api` routes on exact numeric `wabaId` + `phoneNumberId`; returns `resolved` / `invalid_metadata` / `not_found` / `disabled` / `ambiguous`; sender phone and message content are never inputs; duplicate or invalid registrations fail closed. Not wired to routes or DB.
- `src/domains/whatsapp/services/media-policy.ts` (new): MIME allowlist (JPEG/PNG/WebP/OGG/MPEG/M4A/MP4/PDF), 16 MiB default limit, magic-byte sniffing, declared-vs-downloaded type check, Meta media URL validation (HTTPS, default port, no credentials, explicit host allowlist defaulting to `lookaside.fbsbx.com`). No fetch, storage, preview, or deletion implemented.
- `src/domains/whatsapp/services/retention-policy.ts` (new): `normalizeRetentionPolicy` (1–36500 integer days, unset = keep), `hasRetentionPolicy`, `retentionCutoff`; `retention.service.ts` reuses these validators/cutoff. Existing redaction remains opt-in via env; no automatic deletion or default retention period.
- Tests (new): `tests/tenant-credential-cipher.test.ts`, `tests/whatsapp-webhook-routing.test.ts`, `tests/whatsapp-media-policy.test.ts`, `tests/whatsapp-retention-policy.test.ts` — 23 new tests.

### Verification (Batch 3)

| Check | Result | Details |
|---|---|---|
| `npm run build` | PASS | `tsc` clean |
| `npm run lint` | PASS | ESLint clean |
| `npx vitest run --reporter=dot --maxWorkers=1` | PASS | **42 files, 383 tests passed** |
| `node --check public/admin/app.js` | PASS | exit 0 |
| `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| MySQL/migration/Staging/live Meta | NOT TESTED | No DB connection, SQL application, real credential encryption, or live call performed |

### Risks and open items (Batch 3)

- Cipher helpers are not wired to env/DB; no credential storage table, key-management procedure, or rotation job exists yet. Keyring material is caller-supplied and not loaded from env/secrets manager.
- Webhook routing is not wired to `/webhooks/whatsapp`; current webhook handling remains env-global/single-tenant. Wiring needs an approved connections schema and migration.
- Media policy has no downloader/storage/preview/audit integration; Meta media fetch and deletion remain unimplemented and owner-policy blocked.
- Retention helpers validate values and compute cutoffs only; tenant-scoped redaction/retention jobs and storage deletion remain pending migration approval and owner durations.
- Real MySQL isolation, Staging rehearsal, official Embedded Signup/live send, and secret rotation remain BLOCKED/NOT TESTED.

## 2026-12-28 — WhatsApp Control Center (phase 3, offline)

### Changed / added files

- `src/domains/whatsapp/services/control-center.policy.ts` (new): pure service-window, thread-filter, template status/mapping, catalog merge, business-hours/timezone, Arabic keyword matching, env-presence, media precheck, and worker-health helpers.
- `src/domains/whatsapp/services/control-center.service.ts` (new): automation settings view, keyword/out-of-hours/welcome decision resolver with missing-table fallback, and template auto-reply queueing.
- `src/domains/whatsapp/routes/control-center.routes.ts` (new): quick replies CRUD, internal notes, thread status, customer candidates/create-from-thread, attachment precheck, templates list/local/sync/status-mappings/test-send, automation settings/triggers, health, and reprocess endpoints.
- `src/domains/whatsapp/routes/whatsapp.routes.ts`: thread filters + `service_window`, richer thread detail (notes, customer summary, linked orders, delivery/failure metadata), `cod_confirmed` on quick order with audit.
- `src/domains/whatsapp/services/outbox.service.ts`: explicit fail-safe for image/unknown message types instead of text placeholder. `inbound.service.ts`: post-rate-limit automation hook before legacy intent bot. `src/domains/notifications/services/customer-messages.service.ts`: notification toggle + approved/allowlisted template mapping fallback. `scripts/whatsapp-worker.ts`: best-effort heartbeat upsert (006 optional).
- `src/core/security/permissions.ts`, `src/app.ts`: route permission mappings and registration. `public/admin/app.js`, `index.html`, `styles.css`: four-tab Control Center UI, actions/forms, migration-pending notices, styles, cache-bust `v=20261228a`.
- `prisma/schema.prisma`: eight 006 models added; `prisma/proposed-migrations/006_whatsapp_control_center.sql`, `.rollback.sql`, README updated. Proposal only; not applied.
- Tests: `tests/whatsapp-control-center-policy.test.ts`, `tests/whatsapp-control-center-routes.test.ts`, `tests/whatsapp-control-center-service.test.ts`, `tests/customer-status-whatsapp.test.ts`; expanded `tests/whatsapp-outbox-durability.test.ts`, `tests/route-permissions.test.ts`, `tests/permissions.test.ts`; updated `tests/whatsapp-embedded-signup.test.ts` SPA pending-state marker to `whatsAppSchemaPendingHtml`.
- Docs: `docs/api.md`, `docs/completion/CURRENT_TASK.md`, this log.

### Verification

| Check | Result | Details |
|---|---|---|
| `npm run build` | PASS | `tsc` clean |
| `npm run lint` | PASS | ESLint clean |
| Worker TS check | PASS | `tsc --noEmit ... scripts/whatsapp-worker.ts` clean |
| `npx vitest run --reporter=dot --maxWorkers=1` | PASS | 46 files, 450 tests (migration-gate spawn tests timeout under parallel load; pass without concurrent heavy jobs) |
| `node --check public/admin/app.js` | PASS | exit 0 |
| `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Real DB migration / Staging / Meta sync / live send / media | BLOCKED | Explicit approval, migrated DB, Meta token/templates unavailable; `WHATSAPP_LIVE_SEND_ENABLED=false` preserved |

## Previous milestones (preserved)

See `docs/completion/PROGRESS.md` for earlier verified batches (local Meta inbound → Inbox, Embedded Signup phase 1, durable inbox/outbox, supplier activation, migration gate, etc.).
