# BAGAZA — Multi-Tenancy Gap Map & Migration Design

**Date:** 2026-12-26
**Status:** design/inventory plus proposed `005`/`005b` SQL prepared locally; **no schema/SQL applied; no database connection**.
**Constraint:** preserve existing single-tenant data and behavior until a reviewed, additive, owner-approved migration is applied to an isolated Staging target.

**Prepared proposal files:** `prisma/proposed-migrations/005_multi_tenancy_foundation.sql`
(+ rollback), `005b_multi_tenancy_uniques.sql` (+ rollback), and
`prisma/proposed-migrations/README.md`. Runtime tenant scoping is **not** wired
yet; `src/core/tenancy/context.ts` is a safe foundation only, and optional JWT
`tid` is validated but not issued/checked against memberships.

## 1. Current state (verified by source inspection)

- `prisma/schema.prisma` has **64 models**. **Zero** contain a tenant, organization, company, branch, or workspace column.
- Applied migration directories are only:
  - `prisma/migrations/20261114000000_baseline`
  - `prisma/migrations/20261114010000_auth_and_commerce_core`
  - `prisma/migrations/20261115000000_operations_extensions`
- Proposed SQL outside `prisma/migrations/`: `001_supplier_is_active`, `002_automation_rules`, `003_ai_generation_jobs`, `004_whatsapp_inbox_outbox` (004 is applied manually to local dev only, not recorded in `_prisma_migrations`; never re-run there).
- Auth is global: `auth_users.username` and `.email` are globally unique; `auth_roles.name` is globally unique; `auth_sessions` has no tenant claim; JWT payload is `{sub, sid, type}` only.
- All business routes are protected only by authentication + global permission names (`products.read`, `orders.update`, `whatsapp.send`, etc.).
- WhatsApp connection configuration is process-env global (`WHATSAPP_META_WABA_ID`, `WHATSAPP_META_PHONE_NUMBER_ID`, tokens, approved templates). There is no per-tenant connection table, credential encryption versioning, or webhook→tenant routing.
- Workers (`scripts/whatsapp-worker.ts`) poll global queues (`whatsapp_events`, `whatsapp_messages`) without tenant scoping or per-tenant failure isolation.
- Settings, conversation templates/FAQ/intents, reports, analytics, audit logs, and distribution jobs are global.
- The only identity-like scoping found is per-agent/customer/supplier relations (e.g. `delivery_agents.user_id`, `orders.customer_id`, `suppliers`), which is not tenant isolation.

## 2. Tenant ownership classification

### 2.1 Shared platform / infrastructure (do not carry tenant_id directly)

| Model | Reason |
|---|---|
| `schema_migrations` | Database migration metadata |
| `whatsapp_sessions` | Legacy Baileys session table (live Baileys path disabled); keep untouched/retire later |
| `distribution_worker_heartbeats` | Worker liveness; can later include optional tenant/worker identity but is not business data |
| `auth_permissions` | Global permission catalogue (stable permission names) |

### 2.2 Tenant-owned business data (need `tenant_id` + composite constraints)

| Domain | Models |
|---|---|
| Catalog / inventory | `categories`, `products`, `product_images`, `product_variants`, `stock_movements` |
| Customers / conversations | `customers`, `conversations`, `conversation_messages`, `conversation_orders`, `conversation_settings`, `conversation_state`, `customer_intents`, `customer_interactions`, `intent_keywords`, `faq`, `responses`, `messages`, `message_log` |
| Orders | `orders`, `order_items`, `order_status_history`, `order_returns`, `reservations` |
| Suppliers | `suppliers`, `supplier_products`, `supplier_orders`, `supplier_payments`, `supplier_debts`, `supplier_confirmations` |
| Payments / finance | `invoices`, `payment_intents`, `expenses`, `ledger_entries`, `finance_operation_logs`, `cash_settlements` |
| Shipping | `deliveries`, `delivery_agents` |
| Notifications / settings | `admin_notifications`, `whatsapp_settings` (legacy settings table), `conversation_settings` |
| WhatsApp durable inbox/outbox | `whatsapp_threads`, `whatsapp_thread_orders`, `whatsapp_messages`, `whatsapp_delivery_attempts`, `whatsapp_events`, `whatsapp_groups`, `whatsapp_archive`, `whatsapp_conversations` |
| Distribution / marketing | `platform_targets`, `distribution_jobs`, `distribution_attempts`, `product_group_sends` |
| Audit | `audit_logs` (must carry tenant_id for every tenant action; platform-level events use a reserved platform tenant or nullable + actor type) |
| Automation (proposed) | `automation_rules`, `automation_events`, `automation_runs` |
| Auth identities | `auth_users`, `auth_roles`, `auth_user_roles`, `auth_role_permissions`, `auth_sessions` — see design decision below |

**Total:** 64 models = 4 shared + 60 tenant-owned/auth models (including 3 automation proposal models already in schema).

## 3. Unique constraints that collide across tenants

Every current global unique key must become tenant-scoped (composite unique `[tenant_id, ...]`) or be replaced with a globally unique opaque identifier where it represents an external key:

- `customers.phone` → `@@unique([tenant_id, phone])`
- `auth_users.username` → `@@unique([tenant_id, username])`; `auth_users.email` → `@@unique([tenant_id, email])`
- `auth_roles.name` → `@@unique([tenant_id, name])`
- `auth_permissions.name` stays global (catalogue)
- `product_variants.sku` → `@@unique([tenant_id, sku])`; variant composite becomes `[tenant_id, product_id, color, size]`
- `orders.order_number` and legacy `order_number` uniqueness → tenant-scoped; consider globally unique generated public order reference (e.g. prefix per tenant or random) to avoid exposing sequence/cross-tenant collisions
- `invoices.invoice_number`, `invoices.code`, `payment_intents.reference`, `reservations` legacy ids → tenant-scoped or globally random
- `conversation_state.customer_id` → unique per tenant customer; `conversation_settings`/`whatsapp_settings` singleton per tenant
- `intent_keywords` `[intent_type, keyword]` → `[tenant_id, intent_type, keyword]`
- `conversations.chat_ref`, `whatsapp_groups.group_jid`, `whatsapp_threads.chat_jid` / `.phone`, `whatsapp_thread_orders` pair → tenant-scoped; `whatsapp_conversations.phone`/`chat_ref` tenant-scoped
- `whatsapp_messages`: `provider_message_id` may stay globally unique (provider ids are globally unique) but `idempotency_key` should be `[tenant_id, idempotency_key]` so tenants cannot collide; `whatsapp_delivery_attempts [message_id, attempt_no]` remains scoped via message
- `whatsapp_events`: `wa_message_id`/`event_key` are provider-derived; keep unique but ensure routing to tenant; consider composite verification or retain global dedup to prevent cross-tenant event replay
- `distribution_jobs.idempotency_key` → `[tenant_id, idempotency_key]`; `platform_targets [platform, external_id]` → `[tenant_id, platform, external_id]`; `product_group_sends [product_id, group_jid]` via tenant-owned product/group
- `responses [stage, intent_type, platform]` → tenant-scoped (or make responses tenant-owned templated rows)
- `message_log`, `messages`, `conversation_messages` dedup keys (provider ids) → verify tenant ownership and avoid cross-tenant matching
- `supplier_*` relations must verify tenant on both sides; `supplier_confirmations.token` can stay globally unique (random token) but lookup returns tenant context and enforces tenant consistency
- `automation_*`: `rule_key`, `event_key`, `idempotency_key` → tenant-scoped where they are tenant-generated; event key may remain global provider-keyed
- `admin_notifications` currently no unique constraints but all queries must filter tenant.

## 4. Route / service / worker scoping gaps

| Area | Current behavior | Required tenant behavior |
|---|---|---|
| Auth | Global username/email lookup; JWT `sub`/`sid` only | Sign `tid` (tenant id) + membership/session; login resolves tenant (subdomain/slug or tenant-aware login identifier) without trusting headers; refresh re-checks tenant membership and status |
| RBAC | Global role/permission names | Roles per tenant (or membership roles); permission names can remain global; admin platform bypass explicit and audited |
| Route guards | `requirePermission(permission)` checks JWT permissions | Resolve tenant context from verified auth; every protected route requires tenant context; reject missing/ambiguous tenant; permissions validated within tenant |
| Domain queries | `prisma.<model>.findUnique({ where: { id }})`, lists without tenant filter | Tenant-scoped repository/where helper; every read/update/delete includes `tenant_id`; create stamps `tenant_id`; cross-tenant ids return 404/403 without data leakage |
| Orders/customers/suppliers | Phone/name/number lookups global; relations assume same tenant | Composite unique + scoped lookup; creation/link validation confirms referenced records belong to same tenant; supplier confirm public token resolves tenant and validates order tenant |
| Finance/reports/analytics | Aggregate all rows | All aggregates/filters/groupBys scoped by tenant; exports audited; no cross-tenant totals |
| Audit | `actor_id`, global rows | Add `tenant_id`; platform admin actions recorded with platform scope; audit list filtered by tenant |
| Settings/FAQ/responses/intents | Global settings/templates | Tenant-owned configuration; no shared mutable defaults unless explicitly global defaults read-only |
| WhatsApp connection | Env-global single WABA/phone/token | Per-tenant connection/credential records; webhook routes by WABA/phone-number ID to one tenant; reject unknown/ambiguous mappings; secrets encrypted/versioned; never use sender phone alone to choose tenant |
| Inbox | Global threads/messages, global search/filter | Unified Inbox per tenant; customer create/link/dedup within tenant; order create/link within tenant; assignments/notes/read state per tenant |
| Distribution | Global jobs/targets | Tenant job queue and targets; cancel/list scoped; provider callbacks include tenant context |
| Worker | Global `processWhatsappInboxBatch` / `processWhatsappOutboxBatch` | Claim/lease per tenant (or tenant column in claim); per-tenant failure isolation/backoff; heartbeat per tenant; retention per tenant policy; no cross-tenant message status updates via `provider_message_id` without tenant match |
| Media | Local `uploads/` flat directory; static serving | Tenant-prefixed storage paths or ownership table; validate type/size/traversal; signed/authorized access where private; retention policy for media |

## 5. Legacy tenant backfill (`BAGAZA Legacy`)

Proposed deterministic approach (not executed):

1. Create `tenants` table with opaque id / slug / name / status and a reserved legacy row:
   - slug: `bagaza-legacy` (or owner-approved slug)
   - name: `BAGAZA Legacy`
   - status: `active`
   - Use deterministic UUID/ULID or auto-increment id recorded in migration output; never hard-code a guessed production id.
2. Add nullable `tenant_id` columns (or NOT NULL with default only after backfill) to all tenant-owned tables, with indexes `(tenant_id)` and composite tenant-aware unique keys. Because MySQL DDL is not transactional for all changes, migration must be staged and reviewed; large tables need online/ghost migration or maintenance window.
3. Backfill every existing business row to the legacy tenant id. Null remaining rows must abort before setting NOT NULL.
4. Rebuild unique constraints/indexes to include `tenant_id`; verify no duplicate violations *within* legacy tenant before swap.
5. Backfill `audit_logs`, `whatsapp_events`, `whatsapp_messages`, and auth tables to legacy tenant; create explicit platform-admin membership if needed for operators who need cross-tenant access.
6. Backfill foreign keys/composite FKs where feasible, or enforce tenant equality in application transactions + DB triggers/check constraints where MySQL supports; add tenant_id to every relation path in queries.
7. Update Prisma schema only in lockstep with an approved migration file; never `db push`, never `migrate resolve`, never re-run manual 004 on local dev.
8. Rollout: dual-read/write or maintenance window per owner decision; backup proof and isolated restore before Staging; verify counts/checksums per table and tenant.

## 6. Auth/tenant decision points requiring owner approval

1. How a user selects/identifies tenant at login: tenant slug/subdomain, email+tenant, or global login with membership selector.
2. Whether one user identity can belong to multiple tenants (recommended: global identity + `tenant_memberships` or tenant-local users with optional platform admin table).
3. Platform-admin/super-admin role: explicit, least-privilege, audited cross-tenant capability vs tenant-only admin role.
4. Whether permission catalogue stays global while roles are per-tenant.
5. Legacy tenant id generation and name/slug.
6. Per-tenant WhatsApp credentials encryption/key management/rotation design (KMS vs env master key, versioned ciphertext, no plaintext logs).
7. Retention/media policy per tenant and global default.
8. Whether `provider_message_id` dedup remains global for webhook replay protection (recommended) while business status updates require tenant match.

## 7. Next safe steps (no SQL application)

1. [x] Prepare proposed `005_multi_tenancy_foundation.sql` + rollback, `005b_multi_tenancy_uniques.sql` + rollback, and README decisions under `prisma/proposed-migrations/` (not deployable, not applied).
2. [x] Implement `src/core/tenancy/` context/guard helpers and unit tests with no DB dependency.
3. [~] Extend auth JWT context with optional validated tenant claim; runtime login issuance/membership verification and route enforcement remain pending migration/Phase 3.
4. [ ] Add tenant-scoped repository helpers and route guard tests proving cross-tenant denial before wiring real queries.
5. [ ] Document Staging rehearsal/backup/restore procedure and obtain approval before any DB change.

### 005b implementation notes (prepared 2026-12-26)

- Tenant-scoped composites cover tenant-generated/business keys: customer phone;
  usernames/emails/role names; product code/SKU; order number, legacy reservation
  id and idempotency key; invoice number; intent keywords; response templates;
  distribution job idempotency; platform target identity; WhatsApp archive
  chat ref, group JID, thread chat/phone, message idempotency and conversation
  phone; automation rule/event keys and run idempotency.
- `conversation_settings` becomes PK `(tenant_id, key)`.
- `whatsapp_settings` gets a per-tenant unique key; duplicate legacy rows must
  be resolved manually (zero-row preflight documented in README/005b).
- Intentionally retained global keys: auth refresh token hash, supplier
  confirmation token, payment intent reference, WhatsApp provider message ID,
  WhatsApp event `wa_message_id`/`event_key`, global permission catalogue,
  schema migration filename, legacy WhatsApp session phone.
- Relation uniques anchored to globally unique parent IDs stay global
  (`conversation_state.customer_id`, `deliveries.order_id`,
  `whatsapp_thread_orders(thread_id, order_id)`,
  `whatsapp_delivery_attempts(message_id, attempt_no)`,
  `product_variants(product_id, color, size)`,
  `product_group_sends(product_id, group_jid)`). Adding tenant_id to these
  would weaken duplicate protection; tenant equality must be enforced by app
  checks until composite FKs are proposed.
- 005b keeps the 005-added `idx_*_tenant` indexes so 005 rollback still works.
- 005b rollback fails safely if cross-tenant duplicates already exist; manual
  resolution is required before reverting to global keys.

### Offline Phase 5/6 helper foundation (Batch 3, not wired)

- `src/core/security/credential-cipher.ts`: tenant-bound AES-256-GCM envelope
  (v1) with AAD tenant/purpose binding, keyring validation and rotation.
- `src/domains/whatsapp/services/webhook-routing.ts`: resolution by
  `meta-cloud-api` + WABA id + phone number id only; fail-closed on invalid,
  disabled, duplicate, or unknown routes; sender phone is never routing input.
- `src/domains/whatsapp/services/media-policy.ts`: media MIME/size/magic-byte
  validation and strict Meta media URL allowlist validation.
- `src/domains/whatsapp/services/retention-policy.ts`: explicit retention
  validation (1–36500 days, unset = keep) and cutoff; no automatic deletion.
- None of these modules are wired to env, DB, routes, services, workers, or
  storage yet. Tenant connection/credential tables, key management, media
  storage/audit policy, and runtime tenant enforcement remain to be designed
  and approved before any migration or live behavior change.
