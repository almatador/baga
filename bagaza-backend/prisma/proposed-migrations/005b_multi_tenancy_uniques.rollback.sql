-- BAGAZA multi-tenancy tenant-scoped uniqueness rollback - PROPOSED, NOT APPLIED.
--
-- Restores the global unique keys replaced by
-- 005b_multi_tenancy_uniques.sql. Keep this order: roll back 005b before
-- rolling back 005_multi_tenancy_foundation.sql.
--
-- WARNING: destructive/constraining. Rollback FAILS safely (with a duplicate
-- key error) once two tenants share a value that must become globally unique
-- again, including:
--   - conversation_settings rows sharing the same `key` across tenants;
--   - duplicate customer phones, usernames, emails, role names, product codes,
--     SKUs, order/invoice numbers, idempotency keys or provider chat ids
--     across tenants.
-- Resolve those collisions deliberately before retrying; do not delete data
-- automatically. Also run on an approved isolated target with a verified
-- backup. The 005-added `idx_*_tenant` indexes are intentionally left intact
-- so a subsequent 005 rollback can find and drop them.

-- Automation tables --------------------------------------------------------------

ALTER TABLE `automation_runs`
  DROP INDEX `uniq_automation_runs_tenant_idempotency`,
  ADD UNIQUE KEY `uniq_automation_runs_idempotency` (`idempotency_key`);

ALTER TABLE `automation_events`
  DROP INDEX `uniq_automation_events_tenant_event_key`,
  ADD UNIQUE KEY `uniq_automation_events_key` (`event_key`);

ALTER TABLE `automation_rules`
  DROP INDEX `uniq_automation_rules_tenant_rule_key`,
  ADD UNIQUE KEY `uniq_automation_rules_key` (`rule_key`);

-- WhatsApp durable inbox/outbox --------------------------------------------------

ALTER TABLE `whatsapp_conversations`
  DROP INDEX `uniq_whatsapp_conversations_tenant_phone`,
  ADD UNIQUE KEY `whatsapp_conversations_phone_key` (`phone`);

ALTER TABLE `whatsapp_messages`
  DROP INDEX `uniq_whatsapp_messages_tenant_idempotency`,
  ADD UNIQUE KEY `uniq_whatsapp_messages_idempotency` (`idempotency_key`);

ALTER TABLE `whatsapp_threads`
  DROP INDEX `uniq_whatsapp_threads_tenant_phone`,
  ADD UNIQUE KEY `uniq_whatsapp_threads_phone` (`phone`);

ALTER TABLE `whatsapp_threads`
  DROP INDEX `uniq_whatsapp_threads_tenant_chat_jid`,
  ADD UNIQUE KEY `uniq_whatsapp_threads_chat_jid` (`chat_jid`);

ALTER TABLE `whatsapp_groups`
  DROP INDEX `uniq_whatsapp_groups_tenant_group_jid`,
  ADD UNIQUE KEY `uniq_whatsapp_groups_group_jid` (`group_jid`);

ALTER TABLE `whatsapp_archive`
  DROP INDEX `uniq_whatsapp_archive_tenant_chat_ref`,
  ADD UNIQUE KEY `chat_ref` (`chat_ref`);

-- Distribution / marketing -------------------------------------------------------

ALTER TABLE `platform_targets`
  DROP INDEX `uniq_platform_targets_tenant_platform_external`,
  ADD UNIQUE KEY `uniq_platform_external` (`platform`, `external_id`);

ALTER TABLE `distribution_jobs`
  DROP INDEX `uniq_distribution_jobs_tenant_idempotency`,
  ADD UNIQUE KEY `uniq_idempotency` (`idempotency_key`);

-- Settings / conversation content ------------------------------------------------

ALTER TABLE `whatsapp_settings`
  DROP INDEX `uniq_whatsapp_settings_tenant`;

ALTER TABLE `conversation_settings`
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (`key`);

ALTER TABLE `responses`
  DROP INDEX `uniq_responses_tenant_stage_intent_platform`,
  ADD UNIQUE KEY `uniq_response` (`stage`, `intent_type`, `platform`);

ALTER TABLE `intent_keywords`
  DROP INDEX `uniq_intent_keywords_tenant_type_keyword`,
  ADD UNIQUE KEY `uniq_intent_keyword` (`intent_type`, `keyword`);

-- Orders and finance -------------------------------------------------------------

ALTER TABLE `invoices`
  DROP INDEX `uniq_invoices_tenant_invoice_number`,
  ADD UNIQUE KEY `invoice_number` (`invoice_number`);

ALTER TABLE `orders`
  DROP INDEX `uniq_orders_tenant_idempotency`,
  ADD UNIQUE KEY `orders_idempotency_key_key` (`idempotency_key`);

ALTER TABLE `orders`
  DROP INDEX `uniq_orders_tenant_legacy_reservation`,
  ADD UNIQUE KEY `orders_legacy_reservation_id_key` (`legacy_reservation_id`);

ALTER TABLE `orders`
  DROP INDEX `uniq_orders_tenant_order_number`,
  ADD UNIQUE KEY `orders_order_number_key` (`order_number`);

-- Catalog / inventory ------------------------------------------------------------

ALTER TABLE `product_variants`
  DROP INDEX `uniq_product_variants_tenant_sku`,
  ADD UNIQUE KEY `product_variants_sku_key` (`sku`);

ALTER TABLE `products`
  DROP INDEX `uniq_products_tenant_code`,
  ADD UNIQUE KEY `products_code_key` (`code`);

-- Customers and auth identities --------------------------------------------------

ALTER TABLE `auth_roles`
  DROP INDEX `uniq_auth_roles_tenant_name`,
  ADD UNIQUE KEY `auth_roles_name_key` (`name`);

ALTER TABLE `auth_users`
  DROP INDEX `uniq_auth_users_tenant_email`,
  ADD UNIQUE KEY `auth_users_email_key` (`email`);

ALTER TABLE `auth_users`
  DROP INDEX `uniq_auth_users_tenant_username`,
  ADD UNIQUE KEY `auth_users_username_key` (`username`);

ALTER TABLE `customers`
  DROP INDEX `uniq_customers_tenant_phone`,
  ADD UNIQUE KEY `phone` (`phone`);
