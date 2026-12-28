-- BAGAZA multi-tenancy tenant-scoped uniqueness - PROPOSED, NOT APPLIED.
--
-- Status: design proposal only (2026-12-26). This file is outside
-- prisma/migrations/ and is not executed by any workflow. Do not apply it
-- without explicit owner approval, an isolated Staging target, a verified
-- backup + isolated restore drill, and a coordinated code release that
-- updates Prisma models and every query using the replaced unique keys.
--
-- Prerequisites:
--   1. 005_multi_tenancy_foundation.sql has been applied: `tenants` exists
--      and every table below has a NOT NULL, backfilled `tenant_id`.
--   2. Proposed features 002 (automation_rules/events/runs) and 004
--      (whatsapp_threads/messages/conversations) must exist in the target
--      schema if those models are part of the release. Skip neither the
--      tables nor the constraints selectively without a reviewed rewrite.
--   3. Inspect real index names with SHOW INDEX FROM <table> before applying;
--      names below come from prisma/migrations and proposed 002/004.
--   4. whatsapp_settings had no uniqueness before tenancy. Run the preflight
--      below; it MUST return zero rows. Merging settings is a data-owner
--      decision and is intentionally not automated here:
--
--        SELECT `tenant_id`, COUNT(*) AS `rows_per_tenant`
--        FROM `whatsapp_settings`
--        GROUP BY `tenant_id`
--        HAVING COUNT(*) > 1;
--
-- What this proposal changes:
--   - Replaces tenant-generated / business natural keys that would collide
--     across tenants with UNIQUE (`tenant_id`, ...).
--   - Changes conversation_settings primary key from (`key`) to
--     (`tenant_id`, `key`).
--   - Enforces at most one legacy whatsapp_settings row per tenant.
--
-- Intentionally NOT changed (global by design):
--   - auth_permissions.name and schema_migrations.filename are platform-wide.
--   - auth_sessions.refresh_token_hash, supplier_confirmations.token and
--     payment_intents.reference are globally unique lookup/callback values;
--     duplicate references across tenants would make callbacks ambiguous.
--   - whatsapp_messages.provider_message_id and whatsapp_events
--     (wa_message_id, event_key) stay globally unique so provider replay and
--     duplicate webhook delivery cannot be accepted by a second tenant.
--   - conversation_state.customer_id, deliveries.order_id,
--     whatsapp_thread_orders(thread_id, order_id),
--     whatsapp_delivery_attempts(message_id, attempt_no),
--     product_variants(product_id, color, size) and
--     product_group_sends(product_id, group_jid) are anchored to globally
--     unique parent IDs. Keeping them global prevents one parent from being
--     linked twice by different tenants. Tenant ownership of the parent must
--     still be validated by application code (and a later composite-FK
--     hardening proposal).
--   - whatsapp_sessions is the untouched legacy Baileys table.
--
-- WARNING: MySQL DDL is not transactional across statements. On large tables
-- use an approved online-schema/ghost process or a maintenance window. This
-- proposal is guaranteed not to introduce duplicate composite keys among
-- existing legacy rows because the replaced keys were already globally
-- unique and all legacy rows belong to one tenant. Only whatsapp_settings
-- requires the duplicate preflight above. Keep the 005-added
-- `idx_*_tenant` indexes; 005 rollback expects them.

-- Customers and auth identities -------------------------------------------------

ALTER TABLE `customers`
  DROP INDEX `phone`,
  ADD UNIQUE KEY `uniq_customers_tenant_phone` (`tenant_id`, `phone`);

ALTER TABLE `auth_users`
  DROP INDEX `auth_users_username_key`,
  ADD UNIQUE KEY `uniq_auth_users_tenant_username` (`tenant_id`, `username`);

ALTER TABLE `auth_users`
  DROP INDEX `auth_users_email_key`,
  ADD UNIQUE KEY `uniq_auth_users_tenant_email` (`tenant_id`, `email`);

ALTER TABLE `auth_roles`
  DROP INDEX `auth_roles_name_key`,
  ADD UNIQUE KEY `uniq_auth_roles_tenant_name` (`tenant_id`, `name`);

-- Catalog / inventory -----------------------------------------------------------

ALTER TABLE `products`
  DROP INDEX `products_code_key`,
  ADD UNIQUE KEY `uniq_products_tenant_code` (`tenant_id`, `code`);

ALTER TABLE `product_variants`
  DROP INDEX `product_variants_sku_key`,
  ADD UNIQUE KEY `uniq_product_variants_tenant_sku` (`tenant_id`, `sku`);

-- Orders and finance ------------------------------------------------------------

ALTER TABLE `orders`
  DROP INDEX `orders_order_number_key`,
  ADD UNIQUE KEY `uniq_orders_tenant_order_number` (`tenant_id`, `order_number`);

ALTER TABLE `orders`
  DROP INDEX `orders_legacy_reservation_id_key`,
  ADD UNIQUE KEY `uniq_orders_tenant_legacy_reservation` (`tenant_id`, `legacy_reservation_id`);

ALTER TABLE `orders`
  DROP INDEX `orders_idempotency_key_key`,
  ADD UNIQUE KEY `uniq_orders_tenant_idempotency` (`tenant_id`, `idempotency_key`);

ALTER TABLE `invoices`
  DROP INDEX `invoice_number`,
  ADD UNIQUE KEY `uniq_invoices_tenant_invoice_number` (`tenant_id`, `invoice_number`);

-- Settings / conversation content ------------------------------------------------

ALTER TABLE `intent_keywords`
  DROP INDEX `uniq_intent_keyword`,
  ADD UNIQUE KEY `uniq_intent_keywords_tenant_type_keyword` (`tenant_id`, `intent_type`, `keyword`);

ALTER TABLE `responses`
  DROP INDEX `uniq_response`,
  ADD UNIQUE KEY `uniq_responses_tenant_stage_intent_platform` (`tenant_id`, `stage`, `intent_type`, `platform`);

ALTER TABLE `conversation_settings`
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (`tenant_id`, `key`);

-- Preflight required before this statement: zero tenants may have >1 row.
ALTER TABLE `whatsapp_settings`
  ADD UNIQUE KEY `uniq_whatsapp_settings_tenant` (`tenant_id`);

-- Distribution / marketing ------------------------------------------------------

ALTER TABLE `distribution_jobs`
  DROP INDEX `uniq_idempotency`,
  ADD UNIQUE KEY `uniq_distribution_jobs_tenant_idempotency` (`tenant_id`, `idempotency_key`);

ALTER TABLE `platform_targets`
  DROP INDEX `uniq_platform_external`,
  ADD UNIQUE KEY `uniq_platform_targets_tenant_platform_external` (`tenant_id`, `platform`, `external_id`);

-- WhatsApp durable inbox/outbox (requires proposed 004 tables) ------------------

ALTER TABLE `whatsapp_archive`
  DROP INDEX `chat_ref`,
  ADD UNIQUE KEY `uniq_whatsapp_archive_tenant_chat_ref` (`tenant_id`, `chat_ref`);

ALTER TABLE `whatsapp_groups`
  DROP INDEX `uniq_whatsapp_groups_group_jid`,
  ADD UNIQUE KEY `uniq_whatsapp_groups_tenant_group_jid` (`tenant_id`, `group_jid`);

ALTER TABLE `whatsapp_threads`
  DROP INDEX `uniq_whatsapp_threads_chat_jid`,
  ADD UNIQUE KEY `uniq_whatsapp_threads_tenant_chat_jid` (`tenant_id`, `chat_jid`);

ALTER TABLE `whatsapp_threads`
  DROP INDEX `uniq_whatsapp_threads_phone`,
  ADD UNIQUE KEY `uniq_whatsapp_threads_tenant_phone` (`tenant_id`, `phone`);

ALTER TABLE `whatsapp_messages`
  DROP INDEX `uniq_whatsapp_messages_idempotency`,
  ADD UNIQUE KEY `uniq_whatsapp_messages_tenant_idempotency` (`tenant_id`, `idempotency_key`);

ALTER TABLE `whatsapp_conversations`
  DROP INDEX `whatsapp_conversations_phone_key`,
  ADD UNIQUE KEY `uniq_whatsapp_conversations_tenant_phone` (`tenant_id`, `phone`);

-- Automation tables (requires proposed 002 tables) ------------------------------

ALTER TABLE `automation_rules`
  DROP INDEX `uniq_automation_rules_key`,
  ADD UNIQUE KEY `uniq_automation_rules_tenant_rule_key` (`tenant_id`, `rule_key`);

ALTER TABLE `automation_events`
  DROP INDEX `uniq_automation_events_key`,
  ADD UNIQUE KEY `uniq_automation_events_tenant_event_key` (`tenant_id`, `event_key`);

ALTER TABLE `automation_runs`
  DROP INDEX `uniq_automation_runs_idempotency`,
  ADD UNIQUE KEY `uniq_automation_runs_tenant_idempotency` (`tenant_id`, `idempotency_key`);
