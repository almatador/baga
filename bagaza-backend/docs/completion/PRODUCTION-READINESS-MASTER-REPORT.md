# BAGAZA — Production Readiness Master Report

**Report date:** 2026-12-26
**Status:** DRAFT / IN PROGRESS — staged implementation underway. This report does not claim production or Staging readiness.
**Mission:** Production Readiness & Multi-Tenant Completion.

## Executive status

| Area | Status | Evidence / remaining gate |
|---|---|---|
| Local build / lint / SPA syntax | PASS | `npm run build`, `npm run lint`, `node --check public/admin/app.js`, `node --check public/supplier-confirm/app.js` |
| Offline test suite | PASS | **42 files / 383 tests** (Vitest `--maxWorkers=1`) after Batch 3 |
| Phase 1 production hardening (local code) | PASS (offline) | Config fail-closed policy, metrics access policy, `/ready`, redacted logging, graceful API/worker shutdown, upload/static hardening, self-service password change, PM2 restart policy |
| Phase 2 tenancy proposal / context | PASS (offline proposal only) | `005` foundation + `005b` tenant-scoped uniques + rollbacks + README/preflight; tenant context helpers; optional validated JWT `tid`; SQL **NOT TESTED** and **NOT APPLIED** |
| Real MySQL integration / migrations | NOT TESTED | No DB connection or SQL applied in this mission; migration approval and isolated Staging identity required |
| Multi-tenancy runtime | BLOCKED | Schema proposals + tenant context scaffold exist; login/membership issuance, tenant-scoped routes/services/workers, composite FKs, and real isolation tests remain to implement after migration approval |
| WhatsApp live send | BLOCKED | `WHATSAPP_LIVE_SEND_ENABLED=false`; missing `WHATSAPP_META_ACCESS_TOKEN`; App Secret rotation required; approved templates/retention/Staging HTTPS pending |
| WhatsApp real inbound (local dev) | PASS (prior batch, local only) | Earlier signed Meta webhook → event → worker → Arabic admin Inbox verified on local dev with temporary Quick Tunnel; not a Staging/Production validation |
| Per-tenant WhatsApp connections/media/retention | BLOCKED (helpers offline-tested) | Offline helpers: tenant-bound AES-256-GCM credential cipher/key rotation, metadata-only WABA+phone-id routing resolver, media MIME/size/magic-byte/URL policy, explicit retention validation/cutoff. Not wired to env/DB/routes/workers; no credential storage model, media download/storage/preview/audit, or deletion; retention durations/media storage undecided |
| Worker/outbox operational behavior | PASS (offline local hardening) / NOT TESTED (real MySQL) | Structured heartbeat + stage isolation + shutdown hardened offline; real MySQL lease/retry/dead-letter verification NOT TESTED |
| Staging rehearsal / backup-restore | BLOCKED | No isolated Staging DB/credentials/HTTPS, backup/restore drill, or migration approval |
| Default admin credential rotation (B-005) | BLOCKED | Requires explicit approval; self-service `POST /auth/change-password` now available for approved rotation workflow |

## Delivered in Batch 1 (Phase 1)

- Production config invariants in `src/core/config/production-policy.ts` + `src/core/config/env.ts`:
  - rejects weak/placeholder JWT secret in production;
  - rejects wildcard/non-HTTPS/malformed CORS origins in production;
  - rejects enabling live sending unless Meta Cloud API provider, Meta enabled flag, access token, and phone-number ID are present.
- `TRUST_PROXY` default `false`.
- Metrics hardening in `src/core/metrics.ts`: constant-time auth, production hidden endpoint without token, DB error 503, dead-letter/outbox gauges.
- `/ready` readiness endpoint in `src/app.ts`; `/health` preserved.
- Safe logging: `src/core/errors/safe-error.ts`, `src/core/errors/error-handler.ts`, redaction in `src/core/logger/logger.ts`.
- Lifecycle: `src/server.ts` and `scripts/whatsapp-worker.ts` graceful timeout, force-exit on second signal, Windows `SIGBREAK`, worker stage isolation/heartbeat.
- Upload security: `src/core/plugins/static.ts` extension/path allowlist + headers.
- Auth: `POST /auth/change-password` (`auth.service.ts`, `auth.routes.ts`) with current password proof, bcrypt 12, other-session revocation, audit, rate limit.
- PM2/ecosystem policy: `ecosystem.config.cjs`.
- Docs: `EXECUTION-PLAN.md`, `TENANCY-GAP-MAP.md`, `IMPLEMENTATION-PROGRESS.md`, updated progress/test/current-task docs.

## Delivered in Batch 2 (Phase 2 proposal/scaffold)

- `prisma/proposed-migrations/005_multi_tenancy_foundation.sql` + rollback:
  `tenants` table + deterministic `bagaza-legacy` / `BAGAZA Legacy` row, nullable
  `tenant_id` + index on 60 tenant-owned tables, backfill, `NOT NULL` + FK;
  4 shared/infrastructure tables excluded; no SQL applied.
- `prisma/proposed-migrations/005b_multi_tenancy_uniques.sql` + rollback:
  composite tenant-aware unique keys for business identities/numbers/idempotency
  keys, `conversation_settings(tenant_id, key)` PK, per-tenant
  `whatsapp_settings` guard, intentionally global callback/provider/relation
  keys; rollback documents collision failure; no SQL applied.
- `prisma/proposed-migrations/README.md`: dependencies (002/004), preflight for
  `whatsapp_settings`, apply and rollback procedures, non-transactional DDL risk.
- `src/core/tenancy/context.ts` + `index.ts`: AsyncLocalStorage tenant context,
  bigint validation, `tenantWhere`, `tenantData`, `assertTenantOwnership`.
- `src/domains/auth/services/auth.service.ts`: validates optional signed `tid`
  claim (positive integer) and returns `tenantId`; not yet issued by login or
  checked against a membership table.
- Tests: `tenant-context`, `tenant-migration-proposal`; extended `auth-service`.
- Docs: updated `TENANCY-GAP-MAP.md`, `EXECUTION-PLAN.md`,
  `IMPLEMENTATION-PROGRESS.md`, master report, progress/test/blocker logs.

## Delivered in Batch 3 (offline Phase 5/6 foundation helpers)

- `src/core/security/credential-cipher.ts`: versioned tenant-bound AES-256-GCM
  cipher (`v1.<keyId>.<iv>.<tag>.<ciphertext>`), strict 32-byte keyring parsing,
  AAD binding tenant id + purpose, rotation with retained decrypt keys, safe
  error codes. Not wired to env/DB; no credential persistence/key-management
  procedure yet.
- `src/domains/whatsapp/services/webhook-routing.ts`: pure metadata-only route
  resolver matching Meta WABA id + phone number id to one active connection;
  fails closed on invalid metadata, disabled routes, duplicates, or unknown
  pairs; sender phone/message content never route. Not wired to the webhook.
- `src/domains/whatsapp/services/media-policy.ts`: MIME allowlist, size limit,
  magic-byte sniffing, declared-vs-downloaded type check, strict Meta media URL
  validation (HTTPS/default port/no credentials/host allowlist). No download,
  storage, preview, audit, or deletion yet.
- `src/domains/whatsapp/services/retention-policy.ts`: explicit policy validation
  (1–36500 days, unset = keep) and cutoff helper; now reused by
  `retention.service.ts`; existing redaction remains opt-in, no automatic
  deletion.
- Tests: `tenant-credential-cipher`, `whatsapp-webhook-routing`,
  `whatsapp-media-policy`, `whatsapp-retention-policy` (23 new tests).

## Verified tests (offline only)

- Build PASS; lint PASS.
- Vitest: **42 files, 383 tests PASS** (`npx vitest run --reporter=dot --maxWorkers=1`).
- SPA syntax PASS (`public/admin/app.js`, `public/supplier-confirm/app.js`).
- `git diff --check` PASS (LF/CRLF advisory only).
- New Batch 3 coverage: credential cipher roundtrip/AAD/tamper/rotation/keyring validation; metadata-only webhook routing fail-closed cases; media descriptor/sniff/URL policy; retention validation/cutoff; existing retention service tests still pass.
- Not verified: any MySQL query/migration/concurrency, any real credential encryption/storage, media download/storage, any live Meta Graph/Embedded Signup/send, any browser Staging flow, backup/restore, tenant isolation against real DB.

## Approval boundaries (do not bypass)

1. Any migration/SQL application (including proposed 001–005b and tenancy migration) requires explicit owner approval, isolated Staging target, verified backup/restore, and reviewed single-proposal apply path.
2. Meta App Secret rotation, canonical secret env update, access token provisioning, approved templates, stable HTTPS callback.
3. Retention durations and media storage/deletion policy; per-tenant WhatsApp credential key management.
4. Real WhatsApp sending (after explicit live-send approval; recipient/template/single-message scope), Embedded Signup live test.
5. Default admin password rotation (`B-005`).
6. Commit/push/deploy, Production access, or secret rotation.

## Next steps

1. [Done — Batch 3] Offline-safe foundation modules: tenant-bound versioned credential cipher with key rotation, metadata-only webhook routing resolver, media validation policy, explicit retention policy helpers with unit tests.
2. Implement tenant-aware auth/membership policy helpers and route/worker guard design offline while preserving single-tenant behavior until schema migration approval; do not issue `tid` yet.
3. Obtain owner approvals for migration application, `whatsapp_settings` preflight, retention durations, media storage/deletion policy, credential key management, and isolated Staging.
4. Run isolated MySQL/Staging migration and browser/API/E2E rehearsal after approval; finalize this report with evidence.
