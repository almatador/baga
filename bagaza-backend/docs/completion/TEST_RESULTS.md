# BAGAZA — Test Results

## 2026-12-26 — Phase 5/6 offline foundation helpers (Batch 3)

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded |
| Lint | `npm run lint` | PASS | ESLint succeeded |
| Full tests | `npx vitest run --reporter=dot --maxWorkers=1` | PASS | **42 files, 383 tests passed**; 23 new tests in 4 new files |
| Credential cipher | `tests/tenant-credential-cipher.test.ts` | PASS | 6 tests: v1 AES-256-GCM roundtrip/unique IVs, UTF-8/raw keys, tenant/purpose AAD denial, tamper/malformed/unknown-key rejection, key rotation/retired-key denial, keyring/context/plaintext validation |
| Webhook routing | `tests/whatsapp-webhook-routing.test.ts` | PASS | 7 tests: WABA+phone id resolution, sender phone/content never route, malformed metadata denial, unknown pairs, disabled/pending denial, duplicates/ambiguous fail closed, non-Meta provider ignored |
| Media policy | `tests/whatsapp-media-policy.test.ts` | PASS | 6 tests: MIME allowlist/normalization, size limits/empty rejection, magic-byte sniffing, declared-vs-downloaded matching, strict Meta URL host/HTTPS/port/credential checks, custom allowlist |
| Retention policy | `tests/whatsapp-retention-policy.test.ts` | PASS | 4 tests: unset keeps everything, per-category normalization, invalid day rejection, cutoff computation/date validation; existing `whatsapp-retention.test.ts` still passes with reused helper |
| SPA syntax | `node --check public/admin/app.js`, `node --check public/supplier-confirm/app.js` | PASS | both exit 0 |
| Diff whitespace | `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Real MySQL/migration/Staging/live Meta/media storage | — | NOT TESTED | No DB connection, SQL application, real credential encryption, media download/storage, or live call performed |

Limitations: helper modules are pure/offline and not wired to env, DB, webhook routes, workers, or Inbox UI. Media storage/preview/retention deletion and per-tenant connection persistence remain blocked by owner decisions and approved migration.

## 2026-12-26 — Phase 2 tenancy proposal and context (Batch 2)

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded |
| Lint | `npm run lint` | PASS | ESLint succeeded |
| Full tests | `npx vitest run --reporter=dot --maxWorkers=1` | PASS | **38 files, 360 tests passed**; no skips reported |
| Tenant context | `tests/tenant-context.test.ts` | PASS | 4 tests: async isolation/restore, invalid IDs, tenant where/data stamping, cross-tenant ownership rejection |
| Tenancy SQL proposals | `tests/tenant-migration-proposal.test.ts` | PASS | 6 static tests: legacy tenant determinism, 23 scoped unique pairs + rollback, conversation_settings PK, whatsapp_settings preflight/uniqueness, intentionally global keys untouched, proposal warnings |
| Auth tenant claim | `tests/auth-service.test.ts` | PASS | 5 tests total: malformed `tid` rejected; valid signed `tid` propagated by token verification (login issuance/membership not wired) |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Diff whitespace | `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Real MySQL/migration/Staging/live Meta | — | NOT TESTED | Proposed 005/005b not executed; no DB connection, SQL application, secret rotation, or live call |

Limitations: SQL tests are static string/shape checks only and do not prove MySQL syntax, index limits, lock behavior, or migration safety. Runtime auth/routes remain single-tenant until migration approval and Phase 3/4 wiring.

## 2026-12-26 — Bidirectional hardening & Phase 1 production readiness

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded |
| Lint | `npm run lint` | PASS | ESLint succeeded |
| Full tests | `npx vitest run --reporter=dot` | PASS | **36 files, 348 tests passed**; 22 new tests across 6 new files + 2 extended files |
| New tests | `production-policy`, `metrics-access`, `readiness`, `logging-safety`, `auth-change-password`, `worker-lifecycle` | PASS | Policy gates, constant-time/404 metrics decision, `/ready` 200/503 without leak, redaction/safe-error/upload path, password change service success/failure/no-op, worker fail-closed exit 78 + lifecycle static checks |
| Extended tests | `cors-policy`, `auth-security` | PASS | Wildcard/HTTP production origin rejection; authenticated change-password route + short-password 400 |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Diff whitespace | `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Local env policy import | `npx tsx -e import env` | PASS | `nodeEnv=development`, `trustProxy=false`, `metricsTokenConfigured=false`, `liveSendEnabled=false`; no secret values printed |
| Real MySQL/migration/Staging/live Meta | — | NOT TESTED | No DB connection, SQL application, secret rotation, Staging access, or live send performed |

Limitations: tests use mocks/fakes and injected errors; they do not prove migrated-MySQL behavior, production proxy behavior, or real Meta delivery. Per-tenant runtime isolation is designed in `TENANCY-GAP-MAP.md` but not implemented yet.

## 2026-12-26 — Local real Meta inbound + WhatsApp stabilization

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded |
| Lint | `npm run lint` | PASS | ESLint succeeded |
| Full tests | `npx vitest run --reporter=dot` | PASS | **30 files, 326 tests passed**; no failures/skips |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Real Meta inbound (local dev) | Meta → HTTPS Quick Tunnel → proxy → API `/webhooks/whatsapp` | PASS | Signed POST accepted `200`; event persisted/processed by `bagaza-worker`; message shown in Arabic admin Inbox; browser login and thread read audited |
| Public webhook challenge / E2E duplicate checks | Earlier local run in this work cycle | PASS | GET challenge matched; signed local/public E2E passed; synthetic rows cleaned up |
| Migration 004 on local dev | Manual application before this verification | LOCAL ONLY | Tables exist in the local dev DB; schema is not in `_prisma_migrations` or `prisma/migrations/`; not applied to Staging/Production |
| Staging migration / backup restore / live send / live Embedded Signup | — | NOT RUN | Blocked by secret rotation, missing access token, retention/template decisions, isolated Staging identity, and stable HTTPS |

The supplier-confirmation suite was made deterministic by injecting a fixed `now` into the response service/tests instead of depending on the wall clock. Existing WhatsApp tests use fake/mock providers; the separate real inbound test above proves webhook receipt and Inbox persistence on local dev only.

## 2026-12-18 — Embedded Signup phase-1 offline verification

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded (exit 0) |
| Lint | `npm run lint` | PASS | ESLint succeeded (exit 0) |
| Full tests | `npx vitest run --maxWorkers=1` | PASS | **30 files, 319 tests passed**; no failures/skips reported |
| Embedded Signup tests | `npx vitest run tests/whatsapp-embedded-signup.test.ts --maxWorkers=1` | PASS | 17 tests: env aliases/defaults, fake-fetch code exchange/verification/subscription failures, route gating/validation/audit minimization, CSP/COOP headers, v4/v5 frontend contract |
| Webhook alias test | Included in full suite (`tests/whatsapp-webhook.test.ts`) | PASS | Short `META_WEBHOOK_VERIFY_TOKEN` accepted; canonical names still win |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Public supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Prisma schema | `npx prisma validate` with synthetic loopback MySQL URL | PASS | Schema valid; no database connection or schema change |
| Environment schema + readiness | Import `env.ts` and `readEmbeddedSignupEnv()` with local `.env` | PASS | Schema valid; readiness shows `enabled=false`, `ready=false`, `webhookConfigured=true`, `liveSendEnabled=false`; no secret values printed |
| Diff whitespace | `git diff --check` + scan of new/edited files | PASS | exit 0; only Git LF/CRLF advisory messages |
| Local browser smoke (admin) | Live `http://localhost:3000/admin/` after operator login | PASS | Dashboard and Settings render; WhatsApp settings card shows `غير مفعّل`, webhook signature ready, live send disabled. WhatsApp inbox shows an explicit Arabic `004` migration-pending state instead of `Internal Server Error` because the live DB still lacks `whatsapp_threads`; no schema or data changes made. Missing table/column Prisma errors `P2021`/`P2022` map to `503 SCHEMA_NOT_READY` with no table details. |
| Real Meta Embedded Signup / live send | — | NOT RUN | Feature flags remain false; no real Meta request, popup, credential use, database write, or message |

The Embedded Signup tests use injected fake fetch and a stubbed Facebook SDK contract; they are not live Meta tests. The exposed App Secret still requires rotation before any live test. Phase 1 stores no connection state/token in the database and leaves migration 004 unapplied.

## 2026-12-16 — Durable WhatsApp inbox/outbox verification

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded (exit 0) |
| Lint | `npm run lint` | PASS | ESLint succeeded (exit 0) |
| Full tests | `npx vitest run --maxWorkers=1` | PASS | **29 files, 296 tests passed**; no failures/skips reported |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Public supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Prisma schema | `npx prisma validate` with synthetic loopback MySQL URL | PASS | Schema valid; no database connection |
| Prisma client generation | `npx prisma generate` with synthetic loopback MySQL URL | PASS | Prisma Client 6.16.2 generated locally; no database connection |
| Diff whitespace | `git diff --check` | PASS | exit 0; Git printed LF/CRLF advisory messages only |
| WhatsApp provider tests | Vitest (`whatsapp-meta-provider`, `whatsapp-outbox*`, `whatsapp-inbox`, `whatsapp-webhook`, `whatsapp-retention`, `whatsapp-routes`, `whatsapp-schema`) | PASS | Mock provider and injected fake fetch only; **not live Meta tests** |
| Migration / Staging / browser / real Meta | — | NOT RUN | Proposed migration 004 remains unapplied; no Staging DB, authenticated browser session, Meta credentials, HTTPS callback, or real message |

The WhatsApp tests prove offline behavior of raw-body signature verification, durable inbox deduplication/leases/retries, exact customer matching, delivery receipt ordering, outbox idempotency/unknown-outcome handling, retention gating, route safety, and schema/SQL proposal shape. They do not prove migrated-MySQL concurrency, Meta API compatibility, template approval, or delivery.

## 2026-12-12 — Supplier confirmation link verification

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded (exit 0) |
| Lint | `npm run lint` | PASS | ESLint succeeded (exit 0) |
| Supplier confirmation tests | `npx vitest run tests/supplier-confirmation.test.ts tests/supplier-confirmation-routes.test.ts --maxWorkers=1` | PASS | 2 files, 15 tests |
| Supplier link authorization | `npx vitest run tests/orders-supplier-token.test.ts --maxWorkers=1` | PASS | 1 file, 4 tests: generic order payload has no token; read-only user gets 403; `orders.supplier` gets the token; expiry maps to 410 |
| Full tests | `npx vitest run --maxWorkers=1` | PASS | **24 files, 266 tests passed**; no failures/skips reported |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Public supplier page syntax | `node --check public/supplier-confirm/app.js` | PASS | exit 0 |
| Diff whitespace | `git diff --check` | PASS | exit 0; LF/CRLF advisory messages only |
| Public-link browser/DB test | — | NOT RUN | Requires migrated Staging DB and an authenticated browser session |
| Staging / migrations / Meta live | — | NOT RUN | Unchanged external blockers; no DB connection, SQL, migration, or provider call |

The public page and JSON endpoints are covered by unit/route tests with mocked Prisma. This is not evidence of migrated-MySQL behavior or a real browser session. Generic order payloads exclude the supplier token; the dedicated `GET /orders/:id/supplier-link` is covered for 403/200/410 behavior. The response claim uses a compare-and-set on `response: null`, but MySQL concurrency still requires Staging verification.

## 2026-12-12 — Readiness, Prisma gate, and Meta provider offline verification

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript compilation succeeded (exit 0) |
| Lint | `npm run lint` | PASS | ESLint succeeded (exit 0) |
| Full tests | `npx vitest run --maxWorkers=1` | PASS | **21 files, 245 tests passed**; no failures/skips reported |
| Admin SPA syntax | `node --check public/admin/app.js` | PASS | exit 0 |
| Prisma schema | `npx prisma validate` with synthetic loopback MySQL URL | PASS | Schema valid; config explicitly skipped dotenv; no DB connection |
| Prisma client generation | `npx prisma generate` with synthetic loopback MySQL URL | PASS | Prisma Client 6.16.2 generated locally; no DB connection |
| Supplier SQL revalidation | `prisma migrate diff` from temporary old-schema copy to current schema, both schema-file sources | PASS | Generated columns/defaults/index match `001_supplier_is_active.sql`; no DB connection or SQL execution |
| Diff whitespace | `git diff --check` | PASS | exit 0; Git printed LF/CRLF advisory messages only |
| Prisma validate without URL | `npx prisma validate` | BLOCKED_AS_EXPECTED | Rejected missing `DATABASE_URL` because implicit dotenv loading is disabled; rerun with synthetic URL passed |
| Staging preflight/status/smoke | — | NOT RUN | No verified Staging identity/credentials/backup restore drill; no DB access attempted |
| Supplier / automation migrations | — | NOT RUN | Explicitly prohibited in this task; proposals remain unapplied |
| Meta live test | — | NOT RUN | No Meta credentials/callback; all provider tests use offline fake fetch |
| Browser QA | — | NOT RUN | No authenticated Staging session; Admin password not requested, guessed, or reset |

No database was contacted, SQL executed, migration/seed run, real WhatsApp message sent, Production accessed/changed, or commit/push/deploy performed during this verification.

## 2026-12-12 — Supplier activation code and final automation schema

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript clean |
| Lint | `npm run lint` | PASS | ESLint clean |
| Full suite | `npx vitest run --maxWorkers=1` | PASS | **18 files, 213 tests** |
| Supplier route behavior | Vitest | PASS | Inactive supplier order/link rejected; active order/link accepted; existing open order payment works; historical payments/debts stay visible; activation/deactivation audited |
| Supplier authorization | `tests/supplier-activation-auth.test.ts` | PASS | Read-only token receives 403 before any DB update/audit |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Prisma schema | `npx prisma validate` | PASS | Supplier and three automation models valid; no migration applied |
| Prisma client | `npx prisma generate` | PASS | Generated locally from schema; no database connection |
| Proposed SQL | `prisma migrate diff` schema-to-schema | PASS | Supplier and automation proposals generated from schema; no DB connection |
| Diff whitespace | `git diff --check` | PASS | No whitespace errors after removing extra EOF blank line; LF/CRLF notices are informational |
| Automation design-level schema tests | `tests/automation-schema.test.ts` | PASS | 5 static checks of models, counters, keys, leases, snapshots, RESTRICT relations, rollback order; no runtime behavior tested |
| Automation runtime | — | NOT IMPLEMENTED | No worker, publisher, rule engine, or runtime behavior claimed as tested |
| Browser/DB migration smoke | — | NOT RUN | No database connection or migration; UI behavior tested by syntax/API-level code review only |

No production access/data changes, migration, commit, push, or deploy occurred.

## 2026-12-12 — Migration review and staging guard hardening

| Check | Command | Result | Details |
|---|---|---|---|
| Prisma schema diff | `prisma migrate diff --from-schema-datamodel ... --to-schema-datamodel <temporary proposed schema> --script` | PASS | Schema-only; generated supplier columns/defaults/index; no DB connection |
| Staging guard unit tests | `npx vitest run tests/staging-safety.test.ts --maxWorkers=1` | PASS | 6 tests: MySQL identity, exact/subdomain/wildcard denylist, schema/URL mismatch, malformed/empty denylist |
| Build | `npm run build` | PASS | TypeScript clean |
| Lint | `npm run lint` | PASS | ESLint clean |
| Full suite | `npx vitest run --maxWorkers=1` | PASS | **16 files, 199 tests** |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Prisma schema | `npx prisma validate` | PASS | Current checked-in schema valid; no migration applied |
| Diff whitespace | `git diff --check` | PASS | Only Git line-ending notices; no whitespace errors |
| Staging smoke | — | NOT RUN | No verified isolated staging credentials; no DB access attempted |
| Docker/MySQL | command availability | NOT AVAILABLE | Docker and mysql CLIs not found on PATH |

`STAGING_ADMIN_PASSWORD` is no longer accepted as a CLI argument; interactive password is hidden. Production host subdomains/wildcards are denied. No credentials were supplied or exposed.
---

## 2026-12-12 — Central Prisma migration gate

| Check | Command / evidence | Result | Details |
|---|---|---|---|
| Migration gate unit/security tests | `npx vitest run tests/prisma-migration-gate.test.ts --maxWorkers=1` | PASS | **11 tests**; accepts explicit Staging target; denies exact/subdomain production hosts, malformed/broad denylist, missing identity/approval, wrong provider/schema/user, prod aliases, dotenv preload; checks direct migration/seed and project entrypoints. |
| Direct Prisma invocation | Test spawns `node node_modules/prisma/build/index.js migrate deploy` with staging config absent | PASS | Exits nonzero in Prisma config before datasource connection; generic rejection only, no URL or password output. |
| Supplier migration SQL | Prisma `migrate diff` from temporary schema copy to current schema | PASS | Normalized generated SQL matches `001_supplier_is_active.sql`; schema-to-schema only, no DB connection. |
| Prisma schema validation | `DATABASE_URL=<synthetic loopback URL> npx prisma validate` | PASS | Synthetic URL used only to satisfy schema `env()`; no DB client/connection invoked. |
| Direct migration npm scripts | `npm run prisma:deploy` | PASS (disabled) | Exited 78 via disabled-workflow script before Prisma starts; no DB access. `prisma:migrate` maps to the same disabled script. |
| Docker startup migrations | Entrypoint/Dockerfile review + static test | PASS (disabled) | Any `RUN_MIGRATIONS` other than false exits; runtime image includes `prisma.config.js`. |
| Seed direct invocation | `prisma/seed.ts` review + static test | PASS (gated) | Requires the centralized explicit staging identity before constructing its Prisma client; no implicit dotenv load. |
| Build | `npm run build` | PASS | TypeScript compiled. |
| Lint | `npm run lint` | PASS | ESLint clean. |
| Full test suite | `npx vitest run --maxWorkers=1` | PASS | **19 files, 224 tests**. |
| Prisma Client generation | `DATABASE_URL=<synthetic loopback URL> npx prisma generate` | PASS | Client v6.16.2 generated; synthetic URL only; no database connection. |
| Whitespace check | `git diff --check` + scan of new files | PASS | No whitespace errors; Git emitted only informational LF/CRLF normalization warnings. |
| DB connection / SQL execution / migration | — | NOT RUN | Explicitly prohibited in this task. |

**Limit:** Prisma CLI can select an alternate config with `--config`, which prevents this repository config from loading. Such invocations are unsupported and disabled in the approved workflow; no project-level code can constrain an arbitrary alternate config executable on a developer machine. Production deployment/migration remains disabled.

External `mysql`/`mariadb` clients and arbitrary shell SQL are likewise outside Prisma config enforcement; no repository migration entrypoint uses them. Do not use them for this procedure.

## 2026-12-12 — Supplier Staging migration preflight

| Check | Command / evidence | Result | Details |
|---|---|---|---|
| Forward/rollback SQL review | Read `prisma/proposed-migrations/001_supplier_is_active.sql` and `.rollback.sql` | PASS (static review) | Forward adds two columns and one non-unique index to `suppliers`; rollback drops those objects and is lossy for values recorded after application. Neither was executed. |
| Prisma supplier model comparison | `prisma/schema.prisma`, `model suppliers` | PASS (static comparison) | Field types/defaults and index name match proposal. Existing rows and actual DB schema were not queried. |
| Staging identity/denylist helper | `npx vitest run tests/staging-safety.test.ts --maxWorkers=1` | PASS | 1 file, 6 tests; helper is invoked by `smoke-commerce.ts`; no DB access. |
| Direct migration command protection | Review `prisma.config.js` and `package.json` | GAP FOUND | `prisma:deploy` / direct Prisma CLI is not guarded by staging identity or production denylist. No migration command was run; host denylist cannot be claimed to secure Prisma CLI. |
| Prisma validation | `npx prisma validate` | PASS | Schema valid; config reports environment loading skipped; validation does not connect to DB. |
| Staging identity | Process-environment presence check only | BLOCKED | `DATABASE_URL`, `STAGING_DATABASE_URL`, expected host/schema/environment, production host denylist, and staging admin password are absent. Values were not printed. |
| Backup/recovery proof | Docs and repository artifacts review | BLOCKED | Documentation mentions a historical snapshot, not a current Staging backup with verified isolated restore. No backup or restore was run. |
| DB tooling | `Get-Command docker,mysql,mysqldump` | UNAVAILABLE | No Docker/MySQL executables found on PATH. |
| Migration and integration verification | — | NOT RUN | Stopped before all database connections, as required by the preflight conditions. No supplier API/UI, audit, history, or synthetic-data staging assertions were run. |
| Production isolation | No DB command or client connection invoked | PASS (process evidence) | Production was not accessed or changed; no migration, commit, push, or deploy occurred. |

**Disposition:** NO-GO before connection. Do not apply `001_supplier_is_active` until isolated Staging identity, a migration path protected by verified identity/production-host checks, staging-only credentials/tooling, and a recoverable Staging backup are verified. `002_automation_rules.sql` was not applied and must remain unapplied.

## 2026-12-11 23:41 +0200 — COD-only scope enforcement and collection accounting

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript clean |
| Lint | `npm run lint` | PASS | ESLint clean |
| Full suite | `npx vitest run --maxWorkers=1` | PASS | **15 files, 193 tests** |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Prisma schema | `npx prisma validate` | PASS | Schema valid; no migration applied |
| COD creation policy | Vitest | PASS | New prepaid order rejected; default remains COD |
| COD amount accounting | Vitest | PASS | Full/partial/zero collection and outstanding balance; rejects malformed, negative, over-total values |
| Payment-intent policy | Vitest | PASS | Rejects intent for COD; legacy prepaid path remains available |
| Staging/MySQL/UI login | — | NOT RUN | No isolated staging DB/admin account/Docker available; production not accessed |


## 2026-12-11 23:20 +0200 — Security/reporting/staging-safe preparation

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | TypeScript clean |
| Lint | `npm run lint` | PASS | ESLint clean |
| Full suite | `npx vitest run` | PASS | **15 files, 188 tests** |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Prisma schema | `npx prisma validate` | PASS | Schema valid |
| Diff whitespace | `git diff --check` | PASS | No whitespace errors |
| Staging guard | `npx tsx scripts/smoke-commerce.ts dummy-staging-only-password` without staging variables | PASS | Exited 2 with fail-closed message requiring staging identity and production-host denylist, before any database query |
| Docker/MySQL | command availability | NOT AVAILABLE | Neither executable is on PATH; local staging compose was not started |
| Browser QA | credentialed admin session | BLOCKED | Admin password was not available; no guessing/reset attempted |
| Staging commerce cycle | `scripts/smoke-commerce.ts` | NOT RUN | No staging DB/identity/admin fixture; never used production URL |

### Added automated coverage

- CORS origin policy: development, deny-by-default production, explicit allowlist.
- Permission matrix: all-agent directory remains manager-only; courier reads stay scoped to `/agent`.
- Payment webhook intent match: provider, exact amount, malformed amount.
- Delivery-agent analytics aggregation with no commission inference.

## 2026-12-11 22:45 +0200 — Invoice audit + documentation consistency

| Check | Command | Result | Details |
|---|---|---|---|
| Build | `npm run build` | PASS | `tsc` clean |
| Lint | `npm run lint` | PASS | ESLint clean |
| Full test suite | `npx vitest run` | PASS | **14 files, 180 tests** |
| Invoice audit routes | `npx vitest run tests/invoices-audit.test.ts` | PASS | 2 route tests: create/update audit rows |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Prisma schema | `npx prisma validate` | PASS | Schema valid |
| Real DB writes / browser | — | NOT RUN | No writes or credentialed browser test in this step |

### Findings

- AI jobs use `AI_JOB_STORE_PATH`, defaulting to a local JSON file, atomic rename, 200-job cap, and 24-hour expiry. Multi-instance sharing is not supported; mount durable storage.
- Invoice routes now emit audit events after successful create/update; persistence failures are swallowed by the common audit writer.

## 2026-12-11 22:05 +0200 — Batch 1 + Finance/Analytics

| Check | Command | Result | Details |
|---|---|---|---|
| Lint | `npm run lint` | PASS | 0 errors, 0 warnings |
| Build | `npm run build` | PASS | `tsc` clean |
| Prisma schema | `npx prisma validate` | PASS | Schema valid |
| Full test suite | `npx vitest run` | PASS | **11 files, 171 tests** |
| SPA syntax | `node --check public/admin/app.js` | PASS | No syntax errors |
| Server boot | `node dist/server.js` | PASS | DB connected, 0.0.0.0:3000 |
| Health | `GET /health` | PASS | HTTP 200, `status=ok`, `database=ok` |
| Settings overview | `GET /settings/overview` (real DB) | PASS | 4 conversation settings, WhatsApp row, audit total 69 |
| Conversation settings | `GET /settings/conversation` (real DB) | PASS | 200 with real rows |
| Audit logs | `GET /settings/audit-logs?limit=2` (real DB) | PASS | 200, `total=69`, newest `auth.login_success` |
| Audit invalid range | `GET /settings/audit-logs?from>to` | PASS | 400 rejected |
| WhatsApp validation | `PUT /settings/whatsapp` invalid `retry_days` | PASS | 400, no write |
| Unauthorized access | `GET /settings/overview` without token | PASS | 401 |
| Trial balance | `GET /finance/trial-balance` (real DB) | PASS | 200, balanced=true, 0 accounts/references in the sparse DB, totals 0.00 |
| Analytics conversion | `GET /analytics/workspace?days=30` (real DB) | PASS | 200, `conversion.rate=null` because there are 0 WhatsApp contacts in the window; no invented number |
| Real-DB latency | same smoke | INFO | Trial balance 1.37s, analytics workspace 4.85s (cold remote DB) |

### New automated tests

| File | Tests | Coverage |
|---|---|---|
| `tests/settings-audit.test.ts` | 6 | overview, filtering, inverted dates, WhatsApp update/create, conversation update + audit |
| `tests/finance-trial-balance.test.ts` | 4 | balanced, unbalanced reference, date window, inverted range |
| `tests/analytics-conversion.test.ts` | 4 | conversion math, null rate, zero conversion, previous period |
| `tests/route-permissions.test.ts` | updated | settings GET/PUT routes mapped |

### Manual / pending

- Browser login for Settings/Audit screens: **NOT TESTED** — admin password unavailable.
- View-race guard: code in place, browser verification pending login.
- Trial balance and analytics-workspace against real DB: covered by service logic tests; endpoint smoke pending the next server run.
- Cold-start timing: users list first query ~5s, warm 0.24–0.72s. Not a code regression.

### Notes

- Full suite passed without timeouts in this run.
- No production data was modified by tests. Real-DB GETs only; the invalid WhatsApp PUT was rejected before any write.
- Test server was stopped after verification.

## 2026-12-11 21:50 +0200 — Settings/Audit regression

| Check | Result | Details |
|---|---|---|
| Full test suite | PASS | 9 files, 163 tests |
| Prisma validate | PASS | Schema valid |
| Build + Lint | PASS | clean |

## 2026-12-11 21:30 +0200 — Baseline

| Check | Command | Result | Details |
|---|---|---|---|
| Lint | `npm run lint` | PASS | 0 errors, 0 warnings |
| Build | `npm run build` | PASS | `tsc` clean |
| Unit/Route Tests | `npx vitest run` | PASS | 8 files, 153 tests |
| Server Health | `GET /health` | PASS | HTTP 200, `status=ok`, `database=ok` |
| Admin Login/UI | browser | PASS | Login + dashboard render, no console errors on load |
