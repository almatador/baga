# Proposed migrations — NOT APPLIED

These SQL files are prepared for approval only. They are **not** inside
`prisma/migrations/`, so `prisma migrate deploy` will never pick them up.
Do not copy them into the migrations folder or run them against the live
database without explicit owner approval and a verified backup.

## Why each one exists

| File | Feature | Risk | Blocking decision |
|---|---|---|---|
| `001_supplier_is_active.sql` | Enable/disable suppliers from the admin UI; existing suppliers default active | Low, additive columns `is_active` and `updated_at`; rollback loses later values | Owner approval + matching Prisma model update |
| `002_automation_rules.sql` | Persistent trigger/condition/action rules and deduplicated run history | Medium, three new tables; rollback loses rules and run history | Owner approval of JSON/action/retry policy, then wire the engine |
| `003_ai_generation_jobs.sql` | Survive restarts for AI image jobs | Low, new table | Approve schema change; current jobs live in memory |
| `004_whatsapp_inbox_outbox.sql` | Durable WhatsApp inbox/outbox, webhook leases, provider receipts, thread/order links, retention markers | Medium-high, two new tables plus additive message/event columns and enum expansion | Owner approval of retention policy, customer-linking rule, and a reviewed Staging apply path. **Already applied manually to the local development database only; NOT recorded in `_prisma_migrations`. Never re-run it there.** |
| `005_multi_tenancy_foundation.sql` | Create `tenants`, deterministic `BAGAZA Legacy` tenant, nullable `tenant_id` + index, backfill, then `NOT NULL` + FK on all 60 tenant-owned tables | High, touches nearly every business/auth table; MySQL DDL is not transactional across statements. Rollback drops all tenant assignments and `tenants` | Owner approval of tenancy model, auth/membership design, backup + isolated restore proof, and Staging migration window |
| `005b_multi_tenancy_uniques.sql` | Replace colliding global unique keys with `(tenant_id, ...)` composites; `conversation_settings` PK becomes `(tenant_id, key)`; one `whatsapp_settings` row per tenant | Medium-high, index rebuild on large tables; requires every Prisma model/query using a replaced unique key to change in lockstep. Rollback fails once tenants reuse the same values | Owner approval of 005 first, conflict-free preflight for `whatsapp_settings`, and a coordinated schema/application release |
| `006_whatsapp_control_center.sql` | WhatsApp Control Center: quick replies, internal notes, automation settings/business hours, keyword triggers, template cache + order-status mappings, attachment pre-check metadata, worker heartbeat | Low-medium, additive tables only; depends on 004 `whatsapp_threads`; rollback drops all Control Center rows | Owner approval + matching Prisma models (already added, unapplied) and an isolated Staging apply; local dev DB stays without 006 so UI shows migration-pending |

### Global tables without `tenant_id` (excluded from 005)

`schema_migrations`, `whatsapp_sessions` (legacy Baileys table, live path
disabled), `distribution_worker_heartbeats`, `auth_permissions` (global
permission catalogue).

### 005 / 005b dependencies

- **005 depends on the target having proposed 002 tables** (`automation_rules`,
  `automation_events`, `automation_runs`) and **004 tables**
  (`whatsapp_threads`, `whatsapp_thread_orders`, `whatsapp_messages`,
  `whatsapp_delivery_attempts`, `whatsapp_events`) when those features are in
  the schema. On a target without proposed 002/004, remove the corresponding
  statements in a separately reviewed proposal rather than letting DDL fail
  halfway.
- **Apply 005, verify counts/NULLs, then apply 005b.** 005b requires the
  `NOT NULL tenant_id` column and FK from 005 on every table it alters.
- `005_multi_tenancy_foundation.sql` leaves existing global unique keys intact
  on purpose; without 005b multiple tenants cannot reuse phones, usernames,
  SKUs, order/invoice numbers or idempotency keys.
- `005b` intentionally keeps 005's `idx_*_tenant` indexes so
  `005_multi_tenancy_foundation.rollback.sql` can still drop them. Roll back
  005b first, then 005.
- `BAGAZA Legacy` is deterministic by slug (`bagaza-legacy`), name
  (`BAGAZA Legacy`), status `active`; its numeric id is resolved in-migration
  and never hard-coded.

### Unique keys intentionally left global by 005b

- Auth/callback lookups: `auth_sessions.refresh_token_hash`,
  `supplier_confirmations.token`, `payment_intents.reference`.
- Provider replay protection: `whatsapp_messages.provider_message_id`,
  `whatsapp_events.wa_message_id`, `whatsapp_events.event_key`.
- Infrastructure/global: `auth_permissions.name`, `schema_migrations.filename`,
  `whatsapp_sessions.phone_number`.
- Relation keys anchored to globally unique parent IDs:
  `conversation_state.customer_id`, `deliveries.order_id`,
  `whatsapp_thread_orders(thread_id, order_id)`,
  `whatsapp_delivery_attempts(message_id, attempt_no)`,
  `product_variants(product_id, color, size)`,
  `product_group_sends(product_id, group_jid)`. Parent ownership must be
  validated by tenant-scoped queries; a later proposal can add composite FKs.

## Index / foreign-key / idempotency review (004 and 005b)

- 004 unique keys: `whatsapp_threads.chat_jid`, `whatsapp_threads.phone`
  (nullable, so group threads can share NULL), `whatsapp_events.event_key`,
  `whatsapp_messages.provider_message_id`,
  `whatsapp_messages.idempotency_key`, and
  `whatsapp_thread_orders(thread_id, order_id)`.
- 004 foreign keys: thread→customer and message/event→thread/customer are
  `ON DELETE SET NULL` so deleting a customer does not erase operational
  history; thread/order links are `ON DELETE CASCADE` so a deleted order
  cannot leave dangling links. `whatsapp_delivery_attempts.message_id` is
  `ON DELETE RESTRICT` so attempt/audit evidence survives.
- 004 queue indexes: `(status, next_attempt_at)` on both messages and events
  supports lease scans; `(thread_id, created_at)` supports inbox pagination.
- 004 nullable unique keys are intentional: inbound messages have no
  idempotency key, and a status receipt must not create a second message.
- 005b tenant-scoped keys: `customers.phone`, `auth_users.username/email`,
  `auth_roles.name`, `products.code`, `product_variants.sku`,
  `orders.order_number/legacy_reservation_id/idempotency_key`,
  `invoices.invoice_number`, `intent_keywords(intent_type, keyword)`,
  `responses(stage, intent_type, platform)`,
  `conversation_settings` PK, `whatsapp_settings` singleton per tenant,
  `distribution_jobs.idempotency_key`,
  `platform_targets(platform, external_id)`, `whatsapp_archive.chat_ref`,
  `whatsapp_groups.group_jid`, `whatsapp_threads.chat_jid/phone`,
  `whatsapp_messages.idempotency_key`, `whatsapp_conversations.phone`,
  `automation_rules.rule_key`, `automation_events.event_key`,
  `automation_runs.idempotency_key`.
- 005b preflight: `SELECT tenant_id, COUNT(*) FROM whatsapp_settings GROUP BY
  tenant_id HAVING COUNT(*) > 1;` must return zero rows. Merging duplicate
  settings rows is an owner decision and is not automated.

## Apply procedure (after approval)

1. Take a verified database backup and prove an isolated restore first.
2. Review the SQL, real index names (`SHOW INDEX`), and the corresponding
   Prisma model changes.
3. Create a new folder under `prisma/migrations/` using the current
   timestamp convention, copy the reviewed SQL as `migration.sql`, and add
   the matching models/enums/unique mappings to `prisma/schema.prisma`.
   Apply 005 and 005b as separate reviewed steps when possible so counts and
   NULL checks can be verified between them.
4. Do not run migrations through the project workflow yet. Migration scripts
   and application-startup migration hooks are disabled. A future isolated
   Staging procedure must preserve the Prisma config gate and prove identity,
   credentials, production denylist, and backup/restore before applying SQL.
5. Treat MySQL DDL as non-transactional: prefer an approved online-schema
   process or maintenance window for large tables. On partial failure, inspect
   every statement's result; do not blindly re-run the file.
6. Run `npx prisma generate`, `npm run build`, `npm run lint` and the full
   test suite.
7. Verify the affected screens against real data, then update
   `docs/completion/MASTER_PLAN.md`, `BLOCKERS.md` and `CHANGELOG.md`.

## Rollback notes

- `001` — `ALTER TABLE suppliers DROP COLUMN is_active;`
- `002` — drop `automation_runs` before `automation_rules`.
- `003` — drop `ai_generation_jobs`.
- `004` — map new enum values, drop `whatsapp_thread_orders`, remove new
  message/event columns and constraints, then drop `whatsapp_threads`; all
  thread links, receipts and retention markers are lost. **Do not roll back
  004 on local dev where it was applied manually unless intentionally
  rebuilding that database.**
- `005b` — restore the pre-005b global unique keys and
  `conversation_settings(key)` PK, and drop the per-tenant `whatsapp_settings`
  unique. Fails safely if cross-tenant duplicates already exist; resolve them
  manually. Run before 005 rollback.
- `006` — drop `whatsapp_status_template_map`, `whatsapp_templates`,
  `whatsapp_keyword_triggers`, `whatsapp_automation_settings`,
  `whatsapp_internal_notes`, `whatsapp_attachment_queue`,
  `whatsapp_quick_replies`, `whatsapp_worker_heartbeats` (see
  `006_whatsapp_control_center.rollback.sql`). All Control Center settings,
  notes, templates/mappings and heartbeat history are lost.
- `005` — drop tenant FKs/indexes/columns and `tenants`; all tenant
  assignments are lost. Use `005_multi_tenancy_foundation.rollback.sql` after
  005b rollback.

Rollback drops data and/or fails on cross-tenant duplicate values; do it only
with explicit approval.

Direct Prisma database commands load the centralized safety gate from
`prisma.config.js`. Selecting a different config with `--config` bypasses the
repository gate and is unsupported; production and alternate-config migration
workflows remain disabled.
