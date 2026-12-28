-- BAGAZA multi-tenancy foundation - PROPOSED, NOT APPLIED.
--
-- Status: design proposal only (2026-12-26). This file is outside
-- prisma/migrations/ and is not executed by any workflow. Do not apply it
-- without explicit owner approval, an isolated Staging target, a verified
-- backup + isolated restore drill, and a coordinated code release that
-- supplies tenant_id on every insert.
--
-- Scope of this foundation file:
--   1. Create tenants table and the deterministic BAGAZA Legacy tenant.
--   2. Add nullable tenant_id + index to every tenant-owned table.
--   3. Backfill all existing rows to the BAGAZA Legacy tenant.
--   4. Enforce NOT NULL and FK to tenants.
--
-- Deliberately NOT in this file (moved to reviewed follow-up
-- 005b_multi_tenancy_uniques.sql after Staging introspection of real index
-- names):
--   - Replacing global unique keys with [tenant_id, ...] composite uniques
--     (for example auth_users.username/email, customers.phone,
--     product_variants.sku, whatsapp_threads.chat_jid/phone, invoice/order
--     numbers, idempotency keys). Keeping them global would block legitimate
--     cross-tenant values after rollout.
--   - Auth membership/role redesign and JWT tenant claims.
--   - Per-tenant WhatsApp connection/credential tables.
--
-- WARNING: MySQL DDL is not transactional across statements. On large tables
-- use an approved online-schema/ghost process or maintenance window; do not
-- run this as a blind script. Requires schema proposals 002/004 (or equivalent
-- tables) to be present if those models exist in the target schema:
-- 60 tenant-owned tables.

CREATE TABLE `tenants` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `slug` VARCHAR(100) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'active',
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0) ON UPDATE CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_tenants_slug` (`slug`),
  KEY `idx_tenants_status` (`status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `tenants` (`slug`, `name`, `status`)
VALUES ('bagaza-legacy', 'BAGAZA Legacy', 'active');

SET @legacy_tenant_id = (SELECT `id` FROM `tenants` WHERE `slug` = 'bagaza-legacy' LIMIT 1);

-- Phase A - additive nullable columns and tenant lookup indexes.
ALTER TABLE `audit_logs` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_audit_logs_tenant` (`tenant_id`);
ALTER TABLE `categories` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_categories_tenant` (`tenant_id`);
ALTER TABLE `conversation_messages` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_conversation_messages_tenant` (`tenant_id`);
ALTER TABLE `conversation_orders` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_conversation_orders_tenant` (`tenant_id`);
ALTER TABLE `conversation_settings` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_conversation_settings_tenant` (`tenant_id`);
ALTER TABLE `conversation_state` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_conversation_state_tenant` (`tenant_id`);
ALTER TABLE `conversations` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_conversations_tenant` (`tenant_id`);
ALTER TABLE `customer_intents` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_customer_intents_tenant` (`tenant_id`);
ALTER TABLE `customer_interactions` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_customer_interactions_tenant` (`tenant_id`);
ALTER TABLE `customers` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_customers_tenant` (`tenant_id`);
ALTER TABLE `distribution_attempts` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_distribution_attempts_tenant` (`tenant_id`);
ALTER TABLE `distribution_jobs` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_distribution_jobs_tenant` (`tenant_id`);
ALTER TABLE `expenses` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_expenses_tenant` (`tenant_id`);
ALTER TABLE `faq` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_faq_tenant` (`tenant_id`);
ALTER TABLE `finance_operation_logs` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_finance_operation_logs_tenant` (`tenant_id`);
ALTER TABLE `intent_keywords` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_intent_keywords_tenant` (`tenant_id`);
ALTER TABLE `invoices` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_invoices_tenant` (`tenant_id`);
ALTER TABLE `message_log` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_message_log_tenant` (`tenant_id`);
ALTER TABLE `messages` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_messages_tenant` (`tenant_id`);
ALTER TABLE `orders` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_orders_tenant` (`tenant_id`);
ALTER TABLE `platform_targets` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_platform_targets_tenant` (`tenant_id`);
ALTER TABLE `product_group_sends` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_product_group_sends_tenant` (`tenant_id`);
ALTER TABLE `product_images` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_product_images_tenant` (`tenant_id`);
ALTER TABLE `products` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_products_tenant` (`tenant_id`);
ALTER TABLE `reservations` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_reservations_tenant` (`tenant_id`);
ALTER TABLE `responses` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_responses_tenant` (`tenant_id`);
ALTER TABLE `supplier_debts` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_supplier_debts_tenant` (`tenant_id`);
ALTER TABLE `supplier_orders` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_supplier_orders_tenant` (`tenant_id`);
ALTER TABLE `supplier_payments` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_supplier_payments_tenant` (`tenant_id`);
ALTER TABLE `supplier_products` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_supplier_products_tenant` (`tenant_id`);
ALTER TABLE `suppliers` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_suppliers_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_archive` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_archive_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_groups` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_groups_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_threads` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_threads_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_thread_orders` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_thread_orders_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_messages` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_messages_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_delivery_attempts` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_delivery_attempts_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_settings` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_settings_tenant` (`tenant_id`);
ALTER TABLE `auth_users` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_auth_users_tenant` (`tenant_id`);
ALTER TABLE `auth_roles` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_auth_roles_tenant` (`tenant_id`);
ALTER TABLE `auth_user_roles` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_auth_user_roles_tenant` (`tenant_id`);
ALTER TABLE `auth_role_permissions` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_auth_role_permissions_tenant` (`tenant_id`);
ALTER TABLE `auth_sessions` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_auth_sessions_tenant` (`tenant_id`);
ALTER TABLE `product_variants` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_product_variants_tenant` (`tenant_id`);
ALTER TABLE `order_items` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_order_items_tenant` (`tenant_id`);
ALTER TABLE `order_status_history` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_order_status_history_tenant` (`tenant_id`);
ALTER TABLE `supplier_confirmations` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_supplier_confirmations_tenant` (`tenant_id`);
ALTER TABLE `stock_movements` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_stock_movements_tenant` (`tenant_id`);
ALTER TABLE `delivery_agents` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_delivery_agents_tenant` (`tenant_id`);
ALTER TABLE `deliveries` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_deliveries_tenant` (`tenant_id`);
ALTER TABLE `cash_settlements` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_cash_settlements_tenant` (`tenant_id`);
ALTER TABLE `ledger_entries` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_ledger_entries_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_events` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_events_tenant` (`tenant_id`);
ALTER TABLE `automation_rules` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_automation_rules_tenant` (`tenant_id`);
ALTER TABLE `automation_events` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_automation_events_tenant` (`tenant_id`);
ALTER TABLE `automation_runs` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_automation_runs_tenant` (`tenant_id`);
ALTER TABLE `whatsapp_conversations` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_whatsapp_conversations_tenant` (`tenant_id`);
ALTER TABLE `admin_notifications` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_admin_notifications_tenant` (`tenant_id`);
ALTER TABLE `order_returns` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_order_returns_tenant` (`tenant_id`);
ALTER TABLE `payment_intents` ADD COLUMN `tenant_id` BIGINT NULL, ADD KEY `idx_payment_intents_tenant` (`tenant_id`);

-- Phase B - backfill existing data to the legacy tenant.
UPDATE `audit_logs` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `categories` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `conversation_messages` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `conversation_orders` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `conversation_settings` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `conversation_state` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `conversations` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `customer_intents` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `customer_interactions` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `customers` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `distribution_attempts` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `distribution_jobs` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `expenses` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `faq` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `finance_operation_logs` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `intent_keywords` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `invoices` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `message_log` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `messages` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `orders` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `platform_targets` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `product_group_sends` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `product_images` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `products` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `reservations` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `responses` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `supplier_debts` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `supplier_orders` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `supplier_payments` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `supplier_products` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `suppliers` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_archive` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_groups` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_threads` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_thread_orders` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_messages` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_delivery_attempts` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_settings` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `auth_users` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `auth_roles` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `auth_user_roles` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `auth_role_permissions` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `auth_sessions` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `product_variants` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `order_items` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `order_status_history` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `supplier_confirmations` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `stock_movements` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `delivery_agents` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `deliveries` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `cash_settlements` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `ledger_entries` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_events` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `automation_rules` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `automation_events` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `automation_runs` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `whatsapp_conversations` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `admin_notifications` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `order_returns` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;
UPDATE `payment_intents` SET `tenant_id` = @legacy_tenant_id WHERE `tenant_id` IS NULL;

-- Phase C - enforce tenant ownership. Verify zero NULL rows before this phase.
ALTER TABLE `audit_logs` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_audit_logs_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `categories` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_categories_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `conversation_messages` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_conversation_messages_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `conversation_orders` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_conversation_orders_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `conversation_settings` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_conversation_settings_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `conversation_state` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_conversation_state_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `conversations` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_conversations_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `customer_intents` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_customer_intents_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `customer_interactions` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_customer_interactions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `customers` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_customers_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `distribution_attempts` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_distribution_attempts_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `distribution_jobs` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_distribution_jobs_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `expenses` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_expenses_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `faq` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_faq_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `finance_operation_logs` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_finance_operation_logs_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `intent_keywords` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_intent_keywords_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `invoices` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_invoices_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `message_log` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_message_log_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `messages` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_messages_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `orders` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_orders_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `platform_targets` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_platform_targets_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `product_group_sends` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_product_group_sends_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `product_images` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_product_images_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `products` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_products_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `reservations` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_reservations_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `responses` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_responses_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `supplier_debts` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_supplier_debts_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `supplier_orders` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_supplier_orders_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `supplier_payments` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_supplier_payments_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `supplier_products` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_supplier_products_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `suppliers` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_suppliers_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_archive` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_archive_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_groups` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_groups_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_threads` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_threads_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_thread_orders` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_thread_orders_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_messages` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_messages_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_delivery_attempts` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_delivery_attempts_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_settings` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_settings_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `auth_users` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_auth_users_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `auth_roles` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_auth_roles_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `auth_user_roles` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_auth_user_roles_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `auth_role_permissions` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_auth_role_permissions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `auth_sessions` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_auth_sessions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `product_variants` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_product_variants_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `order_items` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_order_items_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `order_status_history` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_order_status_history_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `supplier_confirmations` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_supplier_confirmations_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `stock_movements` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_stock_movements_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `delivery_agents` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_delivery_agents_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `deliveries` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_deliveries_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `cash_settlements` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_cash_settlements_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `ledger_entries` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_ledger_entries_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_events` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_events_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `automation_rules` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_automation_rules_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `automation_events` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_automation_events_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `automation_runs` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_automation_runs_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `whatsapp_conversations` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_whatsapp_conversations_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `admin_notifications` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_admin_notifications_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `order_returns` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_order_returns_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE `payment_intents` MODIFY COLUMN `tenant_id` BIGINT NOT NULL, ADD CONSTRAINT `fk_payment_intents_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Phase D: see 005b_multi_tenancy_uniques.sql for the proposed replacement
-- of global unique constraints with composite tenant-aware keys. Applying
-- that proposal also requires updating application queries/Prisma schema.
