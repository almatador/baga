# BAGAZA Production Readiness — 2026-11-15

> Historical assessment. The approved 2026-12-11 release is WhatsApp-only,
> COD-only, and has no commission system; its payment-provider readiness items
> are excluded from current acceptance. See `docs/completion/MASTER_PLAN.md`.

## Executive summary

The repository is a working TypeScript/Fastify backend with a server-rendered
static Arabic RTL admin SPA, Prisma/MySQL schema and three forward migrations.
Core order, stock, supplier-confirmation, delivery, notification, payment-intent,
ledger, export and WhatsApp intake/broadcast paths are implemented. Local source
verification passed in this discovery run (build, 147 tests, lint and Prisma
schema validation).

This does **not** establish production readiness. The configured database, live
WhatsApp phone/groups, payment provider, domain/TLS, deployed staging instance,
backup restoration and browser/mobile behaviour were not independently tested.
The project itself says Baileys is not installed/connected and provider-specific
payments are not integrated. Recommendation: **CONDITIONAL GO for a controlled
staging pilot only; NO-GO for live commercial operation until external gates in
this document are closed.** No production DB, external account or deployment was
accessed during discovery.

## Repository and operating boundary

- Git branch: `main`; working tree was clean before this report was added.
- Stack: Node 22 container, TypeScript 5, Fastify 5, Prisma 6, MySQL, vanilla JS
  admin SPA, separate WhatsApp/distribution worker.
- Source areas: `src/core` (config, DB, security, errors, plugins, metrics),
  `src/domains` (auth, commerce, operations), `public/admin`, `prisma`,
  `scripts`, `tests`, and `docs`.
- Schema migrations present: baseline, auth/commerce core, operations extensions.
  Existing migrations were not edited and no migration was run.
- Secrets: `.env` exists locally and is git-ignored; it was not read or printed.
- `docs/GAP-ANALYSIS.md` describes an older repository state (empty source files,
  absent migrations and Git). Do not use its counts/status as current evidence.
- `docs/IMPLEMENTATION-STATUS.md` describes locally verified and asserted items,
  but several items (CI workflow, real DB, live transport, staging) were not
  independently verified in this run. It remains useful context, not proof of
  external readiness.

## Feature map and evidence classification

`IMPLEMENTED_AND_VERIFIED` below means source-level behaviour was verified by
passing local automated tests/build and inspection; it does not imply live
provider or staging verification. `IMPLEMENTED_BUT_UNVERIFIED` means code exists
but the required runtime/provider was not exercised. `PARTIALLY_IMPLEMENTED`
means the narrower implementation and its missing scope are identified.

| Feature | Frontend | API / service | Data / provider | Status |
|---|---|---|---|---|
| Admin login / RBAC | `/admin/`, `public/admin/app.js` | `/auth/*`, route permission guards | auth users, roles, permissions, sessions; JWT | IMPLEMENTED_AND_VERIFIED |
| Dashboard / operations summary | Dashboard cards and orders | `/dashboard/summary`, `/dashboard/health` | orders, deliveries, stock, ledger, customers | PARTIALLY_IMPLEMENTED (summary metrics; not a complete intervention queue) |
| Products / images / variants | Products page | `/products/*`, publish and upload services | products, variants, local upload directory | IMPLEMENTED_AND_VERIFIED (no object storage) |
| Suppliers | Order details can request confirmation | `/suppliers/*`, `/orders/:id/supplier-request`, response | suppliers, supplier confirmations, orders | PARTIALLY_IMPLEMENTED (manual response; no supplier portal or WhatsApp delivery workflow verified) |
| Orders and intake | Orders list/details/actions | `/orders/*`, intake + order services | orders, items, history, customer, idempotency | IMPLEMENTED_AND_VERIFIED locally |
| Inventory | Product/order UI; no full inventory workspace confirmed | `/inventory/*`, stock service | variants, stock movements, reservations | IMPLEMENTED_AND_VERIFIED locally |
| Delivery agents and deliveries | Order assignment controls | `/deliveries/*`, `/agent/*`, order service | delivery agents, deliveries, ledger | IMPLEMENTED_AND_VERIFIED locally; no dedicated agent SPA/browser test |
| WhatsApp groups / events / simulator | WhatsApp page | `/whatsapp/*`, inbound handler, worker | WhatsApp tables; Baileys is an optional external package | PARTIALLY_IMPLEMENTED (simulator works; real transport requires package, QR and phone) |
| Distribution | Broadcast controls | `/distribution/*`, queue service, worker | MySQL jobs; live WhatsApp socket for actual posts | IMPLEMENTED_BUT_UNVERIFIED live |
| Payment intents / webhooks | Order detail intents | `/payments/*`, `/webhooks/payments/*` | payment intents; shared HMAC secret | PARTIALLY_IMPLEMENTED (manual/provider-agnostic intent path; no provider SDK/payload mappings or sandbox evidence) |
| Finance / settlements / returns | Finance page and CSV links | `/finance/*`, `/settlements/*`, order return | ledger, settlements, returns | PARTIALLY_IMPLEMENTED (third-party balances, not full double-entry accounting) |
| Notifications | Notification list / unread badge | `/notifications/*` | admin notifications | IMPLEMENTED_AND_VERIFIED locally |
| Analytics | Dashboard metrics | `/analytics/summary` | commerce tables and ledger | PARTIALLY_IMPLEMENTED (summary only; not a full period-based financial/reporting suite) |
| Customers | No dedicated CRM page confirmed | `/customers/*` | customers and orders | IMPLEMENTED_BUT_UNVERIFIED UI coverage |
| Users / roles | No user-management page confirmed | `/users/*` | auth users/roles/permissions | IMPLEMENTED_BUT_UNVERIFIED UI coverage |
| Settings | WhatsApp settings read endpoint; no full settings module confirmed | `/settings/*` | application settings | PARTIALLY_IMPLEMENTED |
| Audit logs | No admin audit-log page confirmed | auth/admin auditing paths | audit log schema | IMPLEMENTED_BUT_UNVERIFIED UI coverage |
| AI Studio / image AI | None found | None found | No AI provider | NOT_IMPLEMENTED |
| Customer storefront | None (WhatsApp is the intended channel) | None | N/A | NOT_IMPLEMENTED |
| CI/CD | No `.github/workflows` present in working tree | — | GitHub Actions described in docs only | NOT_IMPLEMENTED in checked-out tree |
| Backups / restore | Operator scripts/docs | `scripts/snapshot-data.mjs` | hosting DB and upload storage | PARTIALLY_IMPLEMENTED (snapshot path exists; scheduled backup and restore drill unverified) |

## Admin interface coverage

The SPA provides Arabic RTL login, dashboard summary, paginated/filterable
orders, product listing/search, notifications, finance balances/exports and a
WhatsApp simulator/event area. Order details expose approval, status, supplier
confirmation request, assignment, dispatch, return and payment-intent actions.
The API has broader route coverage than the SPA. Dedicated management screens
were not confirmed for supplier records, customers, inventory movements,
delivery-agent administration, payments, returns history, analytics reports,
users/roles, settings or audit logs. No browser-based responsive QA was run.
Consequently the requirement for a complete API-backed admin console is not met.

## Security and reliability review (source inspection)

- Positive evidence: JWT/session checks and explicit route permission mapping;
  Zod input validation; Helmet, rate limiting, configured CORS; upload size and
  image magic-byte checks; payment webhook HMAC verification; agent identity is
  derived from the token; generic internal error responses; structured server
  error logging.
- Production CORS is disabled (`origin: false`), appropriate only if the UI is
  served same-origin or a deliberate allow-list is added for a separate UI.
- `/metrics` is unauthenticated when `METRICS_TOKEN` is unset; set it in a
  production deployment.
- Uploaded files live on local disk; persistent volume and backup are required.
- No independent penetration test, dependency audit, browser XSS/CSRF review,
  upload abuse test, concurrency load test or production log review was run.
- Historical finding: Docker migration-on-start behavior has since been changed.
  Current entrypoint rejects any `RUN_MIGRATIONS` value other than `false`; see
  the current migration gate and project status in `docs/database.md`.
- `docs/DEPLOYMENT.md` says workflows exist, but `.github` is excluded by
  `.dockerignore` and no workflow files exist in the checked-out repository.
  Release/CI automation must be added or the deployment guide corrected before
  relying on it.

## Local verification results

Executed in the local checkout only; no real database smoke script was run.

| Check | Result | Evidence |
|---|---|---|
| `npm run build` | PASS, exit 0 | TypeScript compiler completed without errors |
| `npx vitest run` | PASS, exit 0 | 7 files, 147 tests passed |
| `npm run lint` | PASS, exit 0 | ESLint completed without output |
| `npx prisma validate` | PASS, exit 0 | Prisma schema valid |
| DB integration / smoke | NOT RUN | Runbook scripts use the configured real DB; no separate test DB was provided/verified |
| API authorization end-to-end | PARTIAL | Route permission and auth tests are included in the 147 local tests; no live role accounts exercised |
| E2E / responsive UI | NOT RUN | No browser automation suite present/used |
| Webhook provider sandbox | NOT RUN | No provider credentials or provider-specific adapter |
| Live WhatsApp | NOT RUN | Requires Baileys installation and QR scan on dedicated phone |
| Staging / TLS / deployment | NOT RUN | No staging host/domain was provided |
| Backup restoration | NOT RUN | No isolated restore database/host available |

No test files were added in this discovery phase. No database or generated
production data was modified.

## External integrations and required action

| Integration | Status | Credentials / resource needed | Owner action |
|---|---|---|---|
| MySQL production | Configured locally by environment, not inspected | Existing production connection held by operator | Provide a separate staging DB for end-to-end validation; review migrations before applying |
| WhatsApp | Simulator exists; real connection unverified | Dedicated number/phone, Baileys package, session volume | Install/approve transport dependency, scan QR, register groups and test inbound/outbound |
| Payments | Generic intent and HMAC endpoint exist | Merchant sandbox credentials and provider webhook secret | Select provider, implement/confirm payload adapter, run sandbox payment and duplicate webhook tests |
| Domain / HTTPS | Not verified | DNS and hosting/reverse proxy access | Provide staging domain and configure TLS before public access |
| Backups | Manual snapshot documented | Hosting backup access and isolated restore environment | Set a schedule and demonstrate restore of DB plus uploaded files |
| CI/release | Missing from checkout | GitHub repository access | Add and run CI; configure release workflow if image publishing is wanted |
| AI Studio | Not implemented | Product requirements and selected provider credentials | Define scope and provider before implementation |

## User acceptance checklist

Run these against staging with disposable records and accounts, not production.

1. **Admin access:** sign in with an admin; verify invalid credentials are
   rejected and a non-admin cannot open protected routes. Expected: successful
   admin session, rejected invalid login, 403 for missing permission.
2. **Catalog:** create a product and variant with buy/sell prices, upload a
   JPEG/PNG/WebP, preview publishing. Expected: image served from `/uploads/`,
   SKU present, preview includes product code. Then verify wrong file bytes and
   an oversized file are rejected.
3. **Supplier path:** create a supplier-linked product, create an order, request
   confirmation, record available response and approve. Repeat with unavailable,
   changed-price and timeout responses. Expected: status/history/notification
   updates once; approval is blocked for unresolved or unavailable stock.
4. **Order and stock:** create an order with multiple variants and replay its
   idempotency key; approve, prepare, ready, assign and dispatch. Expected: one
   order on replay, stock reserved once and only the assigned agent can update
   that delivery.
5. **Delivery and return:** agent marks pickup/delivery and collected cash;
   admin settles cash; return once with restock, then separately exercise return
   without restock. Expected: correct delivery state, ledger and inventory
   movement; duplicate return rejected.
6. **Payments:** create a sandbox intent; send valid success webhook twice and
   invalid signature once. Expected: one cash posting, replay idempotent, bad
   signature rejected. Verify provider's actual payload mapping.
7. **WhatsApp:** connect the dedicated phone, send a DM requiring a missing
   option/address, replay the same message ID, then test a group message and a
   distribution post. Expected: one order per event, useful prompt, queue status
   visible and actual group delivery recorded.
8. **Operations/finance:** review unread notifications, dashboard, balances and
   CSV exports. Expected: the selected date range/currency/source are clear and
   unpaid/cancelled/returned orders are not reported as collected final sales.
9. **Resilience:** restart the worker during queued work, simulate DB disconnect
   in staging, restore a backup into an isolated database and verify uploads.
   Expected: safe retry, clear degraded health, no duplicate posting and usable
   restored system.
10. **Responsive access:** test admin and agent screens on desktop and a narrow
    phone viewport. Expected: no clipped critical controls, loading/empty/error
    states are understandable, and action buttons cannot be double-submitted.

## Remaining blockers and go/no-go

1. No independent staging database deployment, DB migration audit against a
   disposable database, or end-to-end smoke run.
2. No live WhatsApp connection, actual supplier confirmation channel, or
   provider-specific payment sandbox proof.
3. Admin SPA does not cover all requested management modules; customer-facing
   workflows are WhatsApp-only and AI Studio is absent.
4. No CI workflows in the checkout despite deployment documentation claiming
   they exist.
5. No verified public domain/TLS, monitoring deployment, scheduled backup or
   restoration drill.
6. Automated authorization checks exist, but there is no security assessment or
   responsive browser E2E evidence.
7. Historical Docker auto-migration finding is superseded: current startup
   rejects migration flags, npm migration scripts are disabled, and production
   migration workflows remain disabled pending a controlled external runner.

**Decision: CONDITIONAL GO — staging and controlled internal pilot only.** The
local code gates pass, but commercial production acceptance criteria that require
external infrastructure, live providers, end-to-end evidence and broader admin
coverage remain unproven or incomplete. Keep production blocked until the items
above are closed with evidence.
