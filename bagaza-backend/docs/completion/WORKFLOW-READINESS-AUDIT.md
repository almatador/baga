# BAGAZA business workflow readiness audit

**Review date:** 2026-12-12
**Scope:** source/schema/permission/UI/test review only. No database connection, browser login, migration, or external provider call was made.
**Interpretation:** “Offline tests” means unit/route tests with mocks; it is not evidence of migrated-MySQL concurrency, real delivery, or browser behavior.

| Workflow | Code and constraints found | Offline evidence | Remaining verification / gap |
|---|---|---|---|
| Product creation and variants | Product/category APIs, variants, SKU/price/stock fields, upload flow, admin screens; Prisma uniqueness/relations | `commerce-core.test.ts`, `categories.test.ts`; build/SPA syntax | MySQL constraint/concurrency and logged-in admin browser QA on Staging |
| Inventory and stock movements | Approval/reservation/consume/release paths use transactions and conditional stock handling; `stock_movements` records movements | commerce/operations route tests | Real MySQL locking/race behavior and recovery from DB interruption unverified |
| Supplier management/activation | Supplier history/order/payment APIs; activation status/filter/toggle, order/link rejection, audit permission checks implemented; public single-use supplier confirmation link (no customer PII, CAS claim, TTL, rate limit) added | supplier activation/auth tests; `supplier-confirmation.test.ts`, `supplier-confirmation-routes.test.ts` | `001_supplier_is_active.sql` unapplied; migrated DB, supplier admin UI, public link browser test, and financial history need Staging verification |
| Customer records | Customer APIs and order/payment history views use customer relations and phone key | core route and commerce tests | Duplicate phone/import behavior and UI on migrated Staging unverified; privacy retention policy is not set |
| Order creation | COD enforced for new API/admin orders; WhatsApp intake and manual idempotency key exist; order/item snapshots and transaction logic | commerce-core/operations tests | DB isolation/unique collision behavior and true Meta webhook ingestion are not verified |
| COD calculation | Remaining COD/collected amount helpers reject negative/over-total values; new prepaid orders/intents for COD blocked | order/payment route tests and COD helper tests in current suite | Real collection and ledger reconciliation on Staging unverified |
| Order status transitions | Compare-and-set transitions, status history, audit and notification hooks | operations/permissions/invoice audit route tests | All concurrent transition cases against MySQL and browser controls unverified |
| Delivery assignment/tracking | Assignment, agent ownership, dispatch, delivery/failure, and status history APIs; courier permissions constrained | operations, route-permissions, and permissions tests | Real courier login/device flow and MySQL concurrent assignment unverified |
| COD collection/courier settlement | Collection and settlement post ledger entries transactionally; no commission logic | operations and finance trial-balance tests | End-to-end reconciliation on Staging is not run; do not infer commission or additional ledger balance |
| Supplier payables/debts/payments | Supplier orders, balances, debt/payment history retained; activation does not block open-order payment paths | supplier activation route tests; finance reports tests | Actual DB balance preservation through migration not verified |
| Expenses/invoices | Finance/invoice CRUD paths and invoice create/update audit hooks | `invoices-audit.test.ts`, finance tests | Accounting workflow with real staged records and role-level UI actions unverified |
| Financial reports | Trial balance checks each reference and reports discrepancies; conversion analytics use WhatsApp/order data | finance trial-balance and analytics-conversion tests | No current non-empty Staging ledger/report has been inspected |
| Audit logs and permissions | Central writer, sensitive route audit calls, route-to-permission mapping; WhatsApp send now records minimized queue metadata | route-permissions, permissions, supplier/settings/invoice audit tests | Audit storage failure behavior and full role matrix on a live DB/browser unverified |
| Notifications | Admin notifications and customer message queue hooks exist | route/unit coverage via operations/core tests | Customer queue is not delivered by a live WhatsApp provider; queued/pending is not sent |
| Admin dashboard | Arabic RTL SPA, dashboards, forms, filters, reports and permissions | `node --check public/admin/app.js`; build | No authenticated Staging browser session; password is intentionally not guessed or reset |
| CSV exports | Finance and analytics CSV endpoints, Arabic headers and export views | prior Staging-smoke source coverage; no execution this round | Export content against populated Staging data and spreadsheet safety remain to verify |

## Cross-cutting findings

- `orders.idempotency_key` and `whatsapp_events.wa_message_id` have unique constraints. Current inbound dedupe avoids a duplicate processing attempt, but existing `whatsapp_events` has no lease/retry columns; a worker crash can leave an event unprocessed. The official Meta webhook inbox therefore cannot yet safely acknowledge durable asynchronous work.
- `whatsapp_messages` has no unique application idempotency key, lease, retry schedule, provider message ID, or immutable attempt history. The existing worker was Baileys-based and has been disabled. Queue rows are not evidence of delivery.
- The inbound simulation handler can create customer/order/conversation/event records in non-production. Production now returns 404 for `/whatsapp/simulate`; simulation replies are no longer persisted as provider-sent.
- Admin SPA syntax and API handlers are reviewed, but no browser-level logged-in QA was performed.
- This audit is not a blanket completion claim for every database constraint, permission, transaction, error path, or UI form. Staging QA is still required for such claims.

## Next verification required

Provision isolated Staging with a dedicated least-privilege identity, a verified backup and restore drill, and a synthetic admin. Run the read-only Staging preflight first. Only after separate migration approval and a reviewed migration path should the supplier schema be applied; then run Supplier Activation API/UI and full disposable commerce-cycle verification. Do not run the old destructive smoke harness against a non-disposable database.
