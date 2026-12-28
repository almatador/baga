# BAGAZA — Production Readiness & Multi-Tenant Execution Plan

**Created:** 2026-12-26
**Scope:** staged, reviewable work only. No database migration/SQL is applied, no Production access, no live WhatsApp send, and no secrets are rotated or fabricated without explicit owner approval.

## Operating rules

- Preserve all existing functionality, data, and pre-existing uncommitted/untracked work.
- Every phase is small, file-linked, tested offline, and logged in `IMPLEMENTATION-PROGRESS.md`.
- SQL/migration changes are prepared as proposals only until the owner approves an isolated Staging target, backup/restore proof, and application procedure.
- Status vocabulary: `PASS`, `FAIL`, `BLOCKED`, `NOT TESTED`.
- Never treat mock/fake-fetch/route tests as real MySQL, browser, Meta, or Staging evidence.

## Phase sequence

| Phase | Goal | Primary files | Acceptance criteria | Approval gate |
|---|---|---|---|---|
| 0 | Baseline discovery | `prisma/schema.prisma`, `src/app.ts`, `src/core/**`, `scripts/**`, `docs/completion/**` | Inventory of routes, models, gates, blockers, and existing uncommitted work | None (read-only) |
| 1 | Local production hardening | `src/core/config/production-policy.ts`, `src/core/config/env.ts`, `src/core/metrics.ts`, `src/core/logger/logger.ts`, `src/core/errors/safe-error.ts`, `src/core/errors/error-handler.ts`, `src/app.ts`, `src/server.ts`, `scripts/whatsapp-worker.ts`, `src/core/plugins/static.ts`, `src/domains/auth/**`, `ecosystem.config.cjs`, `.env.example` | Fail-closed production config, token-protected/hidden metrics, readiness probe, redacted structured logging, graceful API/worker shutdown, stage-isolated worker failures, upload extension/path hardening, self-service password change; build/lint/tests pass | None beyond local code (no DB/secret change) |
| 2 | Multi-tenant model & migration proposal | `docs/completion/TENANCY-GAP-MAP.md`, `prisma/proposed-migrations/005_multi_tenancy_foundation.sql` + rollback, `prisma/proposed-migrations/005b_multi_tenancy_uniques.sql` + rollback, `prisma/proposed-migrations/README.md`, tenant context module | Complete model/route/worker inventory; additive legacy tenant backfill design; composite tenant constraints; rollback/limitations documented; no live schema mutation | Owner approval before any SQL application |
| 3 | Tenant identity and authorization foundation | `src/core/tenancy/**`, `src/core/security/auth-guards.ts`, `src/core/security/permissions.ts`, `src/domains/auth/**` | Tenant derived only from signed session/membership (never client header or sender phone); tenant context required for protected business routes; permission checks scoped to tenant membership; tests prove cross-tenant denial | None for local code/tests; DB migration approval needed for real data |
| 4 | Tenant-scoped domain access | All `src/domains/*/services/**`, `src/domains/*/routes/**` and worker queries | Every business query/mutation includes tenant scope; create paths stamp tenant; composite unique constraints prevent cross-tenant collisions; cross-tenant ID access returns not found/forbidden without leakage | Staged rollout only after Phase 2 migration approval |
| 5 | Per-tenant WhatsApp connections | `src/domains/whatsapp/**`, new connection/credential models and encryption service, webhook route, Embedded Signup flow | Per-tenant WABA/phone/connection records; encrypted versioned credentials with rotation; official Embedded Signup persistence; webhook routing by WABA/phone ID to exactly one tenant; signature/dedup preserved | Approval for credential storage and any live Meta request; live send flag stays false |
| 6 | Inbox operations, media and retention | Inbox routes/services/UI, media service, retention service | Unified tenant-scoped Inbox actions, dedup, notes, assignment, read state, order/customer linking, safe media download/preview/storage, explicit retention policy with no default deletion | Owner approval for retention durations and media storage location |
| 7 | Worker/outbox operations | `scripts/whatsapp-worker.ts`, outbox/inbox services, PM2/container config, metrics | Heartbeats, queue/dead-letter metrics, retries/backoff/idempotency, per-tenant failure isolation, connection-pool limits, graceful shutdown verified on host OS | Staging/Production process-manager verification |
| 8 | Test expansion | `tests/**` | Unit, route/auth, tenant-isolation, webhook signature/dedup, outbox idempotency, encryption, media validation, Windows lifecycle; isolated real-MySQL integration suite gated by explicit staged credentials | Staging DB/credentials/HTTPS approval |
| 9 | Staging rehearsal | `scripts/staging-safety.ts`, `scripts/prisma-staging-runner.mjs`, backup/restore runbooks | Isolated Staging identity verified; backup + restore drill; migration rehearsal; browser/API/E2E round-trip; no Production impact | Explicit owner approval for Staging provisioning, migrations, and any single live send |
| 10 | Final report | `docs/completion/PRODUCTION-READINESS-MASTER-REPORT.md` | Honest PASS/BLOCKED/NOT TESTED matrix with evidence links and remaining decisions | Final review |

## Phase 1 changes delivered (2026-12-26)

- Added pure production policy validation (`src/core/config/production-policy.ts`) wired into `src/core/config/env.ts`:
  - Production fails fast on weak/placeholder `JWT_SECRET`, wildcard/non-HTTPS/malformed `CORS_ORIGINS`.
  - Enabling live sending fails closed unless provider is `meta-cloud-api`, Meta is enabled, and access token + phone-number ID exist.
- Added `TRUST_PROXY` (default `false`) to Fastify and `.env.example`.
- Hardened `/metrics`: constant-time Bearer comparison, production hides endpoint when token unset, cache-control `no-store`, safe 503 on DB failure, outbox/dead-letter counts added.
- Added `/ready` readiness probe (503 when DB down, no error details); preserved `/health` liveness contract.
- Added `src/core/errors/safe-error.ts`; error logs no longer include raw error objects/messages; pino redacts credential/token/cookie/URL paths (`src/core/logger/logger.ts`).
- Reworked `src/server.ts` and `scripts/whatsapp-worker.ts`: bounded graceful shutdown, second-signal force exit, Windows `SIGBREAK`, safe structured worker heartbeat, independent stage failure containment (inbox/outbox/retention).
- Hardened upload static serving: image-extension allowlist, traversal rejection, dotfiles denied, `nosniff`/sandbox headers.
- Added authenticated `POST /auth/change-password` with current-password verification, bcrypt cost 12, other-session revocation, rate limit, non-secret audit events.
- Hardened PM2 config with `min_uptime`, exponential backoff, `kill_timeout`.
- Added focused tests: `production-policy`, `metrics-access`, `readiness`, `logging-safety`, `auth-change-password`, `worker-lifecycle`, plus extended `cors-policy` and `auth-security`.
- Verification: build PASS, lint PASS, full Vitest **36 files / 348 tests PASS**, SPA syntax PASS, `git diff --check` PASS (line-ending warnings only).
- Not performed: DB connection/migration, secret rotation, live WhatsApp send, Staging/Production access, commit/push/deploy.

## Phase 2 changes delivered (2026-12-26)

- Proposed `005_multi_tenancy_foundation.sql` + rollback: `tenants` + deterministic `bagaza-legacy` / `BAGAZA Legacy` row, `tenant_id` backfill + `NOT NULL`/FK on 60 tenant-owned tables; shared tables excluded.
- Proposed `005b_multi_tenancy_uniques.sql` + rollback: tenant-scoped composite uniques, `conversation_settings(tenant_id, key)` PK, per-tenant `whatsapp_settings`, global callback/provider-key exceptions documented; no SQL applied.
- Tenant context module (`src/core/tenancy/context.ts`) with AsyncLocalStorage isolation, positive bigint validation, tenant-scoped query/data helpers, ownership checks.
- Auth JWT verification validates optional `tid` claim; login/membership issuance and route enforcement are not wired yet.
- Tests: `tenant-context`, `tenant-migration-proposal`, and extended `auth-service`; full offline suite **38 files / 360 tests PASS**.
- Not performed: any DB connection/SQL/migration application, secret rotation, live send, Staging/Production access, commit/push/deploy.

## Offline Phase 5/6 foundation delivered (Batch 3, 2026-12-26)

- `src/core/security/credential-cipher.ts`: tenant-bound AES-256-GCM cipher with versioned envelope, AAD tenant/purpose binding, strict keyring validation, rotation, safe errors. Not wired to env/DB.
- `src/domains/whatsapp/services/webhook-routing.ts`: metadata-only WABA+phone-number-id resolver; fails closed; no sender-phone routing. Not wired to webhook route.
- `src/domains/whatsapp/services/media-policy.ts`: MIME/size/magic-byte validation and strict Meta media URL validation. No download/storage/preview/deletion.
- `src/domains/whatsapp/services/retention-policy.ts`: explicit retention validation/cutoff reused by `retention.service.ts`; no default deletion.
- Tests: 4 new files / 23 tests; full offline suite **42 files / 383 tests PASS**. No DB/migration/live call/storage action performed.
- Remaining Phase 5/6 gates: credential storage schema/key management procedure, approved connections schema, webhook wiring, media storage/preview/audit policy, retention durations, and isolated Staging.

## Known approval boundaries

1. Meta App Secret rotation and canonical `WHATSAPP_META_APP_SECRET` update.
2. Missing `WHATSAPP_META_ACCESS_TOKEN` and approved templates.
3. Migration 004 (local-dev manual, never re-run there) and proposed 001–005b tenancy/automation/activation migrations; owner decision on auth/membership model, legacy tenant facts, WhatsApp credential key management, and `whatsapp_settings` duplicate preflight.
4. Retention durations and media storage policy.
5. Isolated Staging DB/credentials/HTTPS and backup/restore drill.
6. Default admin password rotation (`B-005`) and any real live send test.
