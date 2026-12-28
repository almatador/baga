-- BAGAZA multi-tenancy foundation rollback - PROPOSED, NOT APPLIED.
--
-- WARNING: destructive. Drops all tenant assignments and the tenants table.
-- Only for use on an approved isolated target with a verified backup.
-- Do not run if any multi-tenant data has been created after migration.

ALTER TABLE `payment_intents` DROP FOREIGN KEY `fk_payment_intents_tenant`, DROP KEY `idx_payment_intents_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `order_returns` DROP FOREIGN KEY `fk_order_returns_tenant`, DROP KEY `idx_order_returns_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `admin_notifications` DROP FOREIGN KEY `fk_admin_notifications_tenant`, DROP KEY `idx_admin_notifications_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_conversations` DROP FOREIGN KEY `fk_whatsapp_conversations_tenant`, DROP KEY `idx_whatsapp_conversations_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `automation_runs` DROP FOREIGN KEY `fk_automation_runs_tenant`, DROP KEY `idx_automation_runs_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `automation_events` DROP FOREIGN KEY `fk_automation_events_tenant`, DROP KEY `idx_automation_events_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `automation_rules` DROP FOREIGN KEY `fk_automation_rules_tenant`, DROP KEY `idx_automation_rules_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_events` DROP FOREIGN KEY `fk_whatsapp_events_tenant`, DROP KEY `idx_whatsapp_events_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `ledger_entries` DROP FOREIGN KEY `fk_ledger_entries_tenant`, DROP KEY `idx_ledger_entries_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `cash_settlements` DROP FOREIGN KEY `fk_cash_settlements_tenant`, DROP KEY `idx_cash_settlements_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `deliveries` DROP FOREIGN KEY `fk_deliveries_tenant`, DROP KEY `idx_deliveries_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `delivery_agents` DROP FOREIGN KEY `fk_delivery_agents_tenant`, DROP KEY `idx_delivery_agents_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `stock_movements` DROP FOREIGN KEY `fk_stock_movements_tenant`, DROP KEY `idx_stock_movements_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `supplier_confirmations` DROP FOREIGN KEY `fk_supplier_confirmations_tenant`, DROP KEY `idx_supplier_confirmations_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `order_status_history` DROP FOREIGN KEY `fk_order_status_history_tenant`, DROP KEY `idx_order_status_history_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `order_items` DROP FOREIGN KEY `fk_order_items_tenant`, DROP KEY `idx_order_items_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `product_variants` DROP FOREIGN KEY `fk_product_variants_tenant`, DROP KEY `idx_product_variants_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `auth_sessions` DROP FOREIGN KEY `fk_auth_sessions_tenant`, DROP KEY `idx_auth_sessions_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `auth_role_permissions` DROP FOREIGN KEY `fk_auth_role_permissions_tenant`, DROP KEY `idx_auth_role_permissions_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `auth_user_roles` DROP FOREIGN KEY `fk_auth_user_roles_tenant`, DROP KEY `idx_auth_user_roles_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `auth_roles` DROP FOREIGN KEY `fk_auth_roles_tenant`, DROP KEY `idx_auth_roles_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `auth_users` DROP FOREIGN KEY `fk_auth_users_tenant`, DROP KEY `idx_auth_users_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_settings` DROP FOREIGN KEY `fk_whatsapp_settings_tenant`, DROP KEY `idx_whatsapp_settings_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_delivery_attempts` DROP FOREIGN KEY `fk_whatsapp_delivery_attempts_tenant`, DROP KEY `idx_whatsapp_delivery_attempts_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_messages` DROP FOREIGN KEY `fk_whatsapp_messages_tenant`, DROP KEY `idx_whatsapp_messages_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_thread_orders` DROP FOREIGN KEY `fk_whatsapp_thread_orders_tenant`, DROP KEY `idx_whatsapp_thread_orders_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_threads` DROP FOREIGN KEY `fk_whatsapp_threads_tenant`, DROP KEY `idx_whatsapp_threads_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_groups` DROP FOREIGN KEY `fk_whatsapp_groups_tenant`, DROP KEY `idx_whatsapp_groups_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `whatsapp_archive` DROP FOREIGN KEY `fk_whatsapp_archive_tenant`, DROP KEY `idx_whatsapp_archive_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `suppliers` DROP FOREIGN KEY `fk_suppliers_tenant`, DROP KEY `idx_suppliers_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `supplier_products` DROP FOREIGN KEY `fk_supplier_products_tenant`, DROP KEY `idx_supplier_products_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `supplier_payments` DROP FOREIGN KEY `fk_supplier_payments_tenant`, DROP KEY `idx_supplier_payments_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `supplier_orders` DROP FOREIGN KEY `fk_supplier_orders_tenant`, DROP KEY `idx_supplier_orders_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `supplier_debts` DROP FOREIGN KEY `fk_supplier_debts_tenant`, DROP KEY `idx_supplier_debts_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `responses` DROP FOREIGN KEY `fk_responses_tenant`, DROP KEY `idx_responses_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `reservations` DROP FOREIGN KEY `fk_reservations_tenant`, DROP KEY `idx_reservations_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `products` DROP FOREIGN KEY `fk_products_tenant`, DROP KEY `idx_products_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `product_images` DROP FOREIGN KEY `fk_product_images_tenant`, DROP KEY `idx_product_images_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `product_group_sends` DROP FOREIGN KEY `fk_product_group_sends_tenant`, DROP KEY `idx_product_group_sends_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `platform_targets` DROP FOREIGN KEY `fk_platform_targets_tenant`, DROP KEY `idx_platform_targets_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `orders` DROP FOREIGN KEY `fk_orders_tenant`, DROP KEY `idx_orders_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `messages` DROP FOREIGN KEY `fk_messages_tenant`, DROP KEY `idx_messages_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `message_log` DROP FOREIGN KEY `fk_message_log_tenant`, DROP KEY `idx_message_log_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `invoices` DROP FOREIGN KEY `fk_invoices_tenant`, DROP KEY `idx_invoices_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `intent_keywords` DROP FOREIGN KEY `fk_intent_keywords_tenant`, DROP KEY `idx_intent_keywords_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `finance_operation_logs` DROP FOREIGN KEY `fk_finance_operation_logs_tenant`, DROP KEY `idx_finance_operation_logs_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `faq` DROP FOREIGN KEY `fk_faq_tenant`, DROP KEY `idx_faq_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `expenses` DROP FOREIGN KEY `fk_expenses_tenant`, DROP KEY `idx_expenses_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `distribution_jobs` DROP FOREIGN KEY `fk_distribution_jobs_tenant`, DROP KEY `idx_distribution_jobs_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `distribution_attempts` DROP FOREIGN KEY `fk_distribution_attempts_tenant`, DROP KEY `idx_distribution_attempts_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `customers` DROP FOREIGN KEY `fk_customers_tenant`, DROP KEY `idx_customers_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `customer_interactions` DROP FOREIGN KEY `fk_customer_interactions_tenant`, DROP KEY `idx_customer_interactions_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `customer_intents` DROP FOREIGN KEY `fk_customer_intents_tenant`, DROP KEY `idx_customer_intents_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `conversations` DROP FOREIGN KEY `fk_conversations_tenant`, DROP KEY `idx_conversations_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `conversation_state` DROP FOREIGN KEY `fk_conversation_state_tenant`, DROP KEY `idx_conversation_state_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `conversation_settings` DROP FOREIGN KEY `fk_conversation_settings_tenant`, DROP KEY `idx_conversation_settings_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `conversation_orders` DROP FOREIGN KEY `fk_conversation_orders_tenant`, DROP KEY `idx_conversation_orders_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `conversation_messages` DROP FOREIGN KEY `fk_conversation_messages_tenant`, DROP KEY `idx_conversation_messages_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `categories` DROP FOREIGN KEY `fk_categories_tenant`, DROP KEY `idx_categories_tenant`, DROP COLUMN `tenant_id`;
ALTER TABLE `audit_logs` DROP FOREIGN KEY `fk_audit_logs_tenant`, DROP KEY `idx_audit_logs_tenant`, DROP COLUMN `tenant_id`;

DROP TABLE `tenants`;
