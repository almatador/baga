-- BAGAZA fresh-install schema snapshot.
-- Generated from prisma/schema.prisma with `prisma migrate diff` (schema-to-SQL).
-- Use only against an empty database via scripts/bootstrap-fresh-database.ts.
-- Do not edit manually; regenerate and review after approved schema changes.

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `actor_id` VARCHAR(64) NOT NULL,
    `actor_role` VARCHAR(50) NOT NULL,
    `action` VARCHAR(100) NOT NULL,
    `entity_type` VARCHAR(100) NOT NULL,
    `entity_id` VARCHAR(100) NULL,
    `details` JSON NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_action_created_at`(`action`, `created_at`),
    INDEX `idx_actor_created_at`(`actor_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(255) NOT NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversation_messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `platform` VARCHAR(20) NOT NULL,
    `direction` ENUM('incoming', 'outgoing') NOT NULL,
    `message_type` VARCHAR(20) NOT NULL DEFAULT 'text',
    `message_text` TEXT NULL,
    `stage` VARCHAR(50) NULL,
    `intent_type` VARCHAR(50) NULL,
    `metadata` JSON NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'received',
    `message_hash` VARCHAR(64) NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `handled_at` TIMESTAMP(0) NULL,

    INDEX `idx_conv_msg_customer`(`customer_id`),
    INDEX `idx_conv_msg_customer_status_created`(`customer_id`, `direction`, `status`, `created_at`),
    INDEX `idx_conv_msg_hash_time`(`customer_id`, `message_hash`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversation_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `product_id` INTEGER NOT NULL,
    `color` VARCHAR(50) NULL,
    `size` VARCHAR(50) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `source_message_id` VARCHAR(100) NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_conversation_orders_customer`(`customer_id`),
    INDEX `idx_conversation_orders_product`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversation_settings` (
    `key` VARCHAR(50) NOT NULL,
    `value` VARCHAR(100) NOT NULL,
    `updated_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversation_state` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `current_stage` VARCHAR(50) NOT NULL DEFAULT 'welcome',
    `stage_data` JSON NULL,
    `last_update` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_conversation_state_customer`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_name` VARCHAR(255) NULL,
    `message` TEXT NULL,
    `response` TEXT NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_intents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `platform` VARCHAR(20) NOT NULL,
    `message_content` TEXT NOT NULL,
    `intent_type` VARCHAR(50) NOT NULL,
    `intent_data` JSON NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `customer_id`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_interactions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `platform` VARCHAR(20) NOT NULL,
    `message_type` VARCHAR(20) NOT NULL,
    `message_content` TEXT NULL,
    `timestamp` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `customer_id`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `source` VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
    `address` VARCHAR(255) NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `last_interaction` TIMESTAMP(0) NULL,

    UNIQUE INDEX `phone`(`phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `distribution_attempts` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `job_id` BIGINT NOT NULL,
    `attempt_no` INTEGER NOT NULL,
    `latency_ms` INTEGER NULL,
    `response_id` VARCHAR(128) NULL,
    `error_code` VARCHAR(64) NULL,
    `error_message` TEXT NULL,
    `success` BOOLEAN NOT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_job_attempt`(`job_id`, `attempt_no`),
    INDEX `idx_success_time`(`success`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `distribution_jobs` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `platform` ENUM('wa_group', 'telegram', 'wa_channel', 'wa_direct') NOT NULL,
    `job_type` ENUM('product_broadcast', 'direct_message', 'ops_test', 'system') NOT NULL DEFAULT 'product_broadcast',
    `target_id` BIGINT NOT NULL,
    `product_id` BIGINT NULL,
    `payload_json` JSON NOT NULL,
    `payload_hash` CHAR(64) NOT NULL,
    `idempotency_key` VARCHAR(191) NOT NULL,
    `status` ENUM('queued', 'leased', 'processing', 'done', 'failed', 'dead', 'canceled') NOT NULL DEFAULT 'queued',
    `run_at` DATETIME(0) NOT NULL,
    `lease_owner` VARCHAR(64) NULL,
    `lease_expires_at` DATETIME(0) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `max_attempts` INTEGER NOT NULL DEFAULT 6,
    `last_error` TEXT NULL,
    `last_error_code` VARCHAR(64) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_idempotency`(`idempotency_key`),
    INDEX `fk_distribution_jobs_target`(`target_id`),
    INDEX `idx_lease_exp`(`lease_expires_at`),
    INDEX `idx_status_run_at`(`status`, `run_at`),
    INDEX `idx_target_status_run_at`(`platform`, `target_id`, `status`, `run_at`),
    INDEX `idx_worker_fetch`(`status`, `platform`, `run_at`, `attempts`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `distribution_worker_heartbeats` (
    `worker_id` VARCHAR(191) NOT NULL,
    `pid` INTEGER NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'running',
    `last_poll_at` DATETIME(0) NULL,
    `last_claimed` INTEGER NOT NULL DEFAULT 0,
    `last_error` TEXT NULL,
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_worker_heartbeats_updated_at`(`updated_at`),
    PRIMARY KEY (`worker_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `expenses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `description` VARCHAR(255) NULL,
    `amount` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `created_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),
    `title` VARCHAR(255) NULL,
    `category` VARCHAR(255) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `faq` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `question` TEXT NULL,
    `answer` TEXT NULL,
    `keywords` TEXT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `finance_operation_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `operation` VARCHAR(100) NOT NULL,
    `level` ENUM('info', 'warn', 'error') NOT NULL DEFAULT 'error',
    `message` TEXT NULL,
    `payload` JSON NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_level_created_at`(`level`, `created_at`),
    INDEX `idx_operation_created_at`(`operation`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `intent_keywords` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `intent_type` VARCHAR(50) NOT NULL,
    `keyword` VARCHAR(100) NOT NULL,

    UNIQUE INDEX `uniq_intent_keyword`(`intent_type`, `keyword`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `invoices` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `invoice_number` VARCHAR(50) NOT NULL,
    `total_amount` DECIMAL(10, 2) NOT NULL,
    `status` VARCHAR(50) NULL DEFAULT 'unpaid',
    `issued_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `paid_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `due_date` DATETIME(0) NULL,
    `payment_method` VARCHAR(20) NULL,

    UNIQUE INDEX `invoice_number`(`invoice_number`),
    INDEX `order_id`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `message_log` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `group_name` VARCHAR(255) NOT NULL,
    `status` ENUM('sent', 'failed') NOT NULL,
    `message_text` TEXT NULL,
    `sent_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NULL,
    `chat_id` VARCHAR(100) NULL,
    `platform` ENUM('whatsapp', 'messenger') NULL,
    `direction` ENUM('incoming', 'outgoing') NULL,
    `message_type` ENUM('text', 'image', 'audio', 'video', 'button', 'system') NULL,
    `message` TEXT NULL,
    `intent` VARCHAR(50) NULL,
    `stage` VARCHAR(50) NULL,
    `metadata` JSON NULL,
    `status` ENUM('received', 'processing', 'handled', 'failed') NULL DEFAULT 'received',
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),
    `handled_at` DATETIME(0) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `product_id` INTEGER NOT NULL,
    `quantity` INTEGER NOT NULL,
    `total_price` DECIMAL(10, 2) NOT NULL,
    `status` VARCHAR(50) NULL DEFAULT 'pending',
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `order_number` VARCHAR(20) NULL,
    `source` VARCHAR(20) NOT NULL DEFAULT 'manual',
    `group_id` INTEGER NULL,
    `payment_status` VARCHAR(30) NOT NULL DEFAULT 'unpaid',
    `payment_method` VARCHAR(20) NOT NULL DEFAULT 'cod',
    `supplier_status` VARCHAR(30) NOT NULL DEFAULT 'not_required',
    `subtotal` DECIMAL(10, 2) NULL,
    `shipping_fee` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `discount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `cost_total` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `address_snapshot` JSON NULL,
    `approved_by` BIGINT NULL,
    `approved_at` DATETIME(0) NULL,
    `legacy_reservation_id` INTEGER NULL,
    `idempotency_key` VARCHAR(80) NULL,
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `orders_order_number_key`(`order_number`),
    UNIQUE INDEX `orders_legacy_reservation_id_key`(`legacy_reservation_id`),
    UNIQUE INDEX `orders_idempotency_key_key`(`idempotency_key`),
    INDEX `idx_orders_status`(`status`),
    INDEX `idx_orders_payment_status`(`payment_status`),
    INDEX `idx_orders_supplier_status`(`supplier_status`),
    INDEX `idx_orders_created_at`(`created_at`),
    INDEX `customer_id`(`customer_id`),
    INDEX `product_id`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `platform_targets` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `platform` ENUM('wa_group', 'telegram', 'wa_channel', 'wa_direct') NOT NULL,
    `external_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `daily_cap` INTEGER NULL DEFAULT 50,
    `cooldown_seconds` INTEGER NULL DEFAULT 0,
    `rate_limit_per_min` INTEGER NULL DEFAULT 30,
    `preferred_windows_json` JSON NULL,
    `category_allowlist_json` JSON NULL,
    `category_blocklist_json` JSON NULL,
    `min_price` DECIMAL(10, 2) NULL,
    `max_price` DECIMAL(10, 2) NULL,
    `last_success_at` DATETIME(0) NULL,
    `consecutive_failures` INTEGER NOT NULL DEFAULT 0,
    `circuit_open_until` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_platform_active`(`platform`, `active`),
    UNIQUE INDEX `uniq_platform_external`(`platform`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_group_sends` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `group_jid` VARCHAR(100) NOT NULL,
    `status` ENUM('sent', 'failed', 'pending') NULL DEFAULT 'pending',
    `sent_at` DATETIME(0) NULL,
    `last_attempt_at` DATETIME(0) NULL,
    `retry_count` INTEGER NULL DEFAULT 0,
    `error` TEXT NULL,
    `created_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_group`(`group_jid`),
    INDEX `idx_product`(`product_id`),
    INDEX `idx_status`(`status`),
    UNIQUE INDEX `uniq_product_group`(`product_id`, `group_jid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_images` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `url` TEXT NOT NULL,
    `color` VARCHAR(100) NULL,

    INDEX `idx_product_images_product_color`(`product_id`, `color`),
    INDEX `product_id`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `products` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(255) NOT NULL,
    `buy_price` DECIMAL(10, 2) NOT NULL,
    `sell_price` DECIMAL(10, 2) NOT NULL,
    `size` VARCHAR(50) NOT NULL,
    `description` TEXT NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `category_id` INTEGER NULL,
    `last_sent_telegram` DATETIME(0) NULL,
    `last_sent_whatsapp` DATETIME(0) NULL,
    `quantity` INTEGER NULL DEFAULT 0,
    `updated_at` DATETIME(0) NULL,
    `supplier_id` BIGINT NULL,
    `code` VARCHAR(64) NULL,
    `brand` VARCHAR(100) NULL,
    `material` VARCHAR(100) NULL,
    `weight` DECIMAL(8, 2) NULL,
    `promotional_price` DECIMAL(10, 2) NULL,
    `availability_mode` VARCHAR(20) NOT NULL DEFAULT 'stock',
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `republish_interval_hours` INTEGER NULL,

    UNIQUE INDEX `products_code_key`(`code`),
    INDEX `fk_category`(`category_id`),
    INDEX `idx_products_created_at`(`created_at`),
    INDEX `idx_products_last_sent_telegram`(`last_sent_telegram`),
    INDEX `idx_products_last_sent_whatsapp`(`last_sent_whatsapp`),
    INDEX `idx_products_quantity`(`quantity`),
    INDEX `idx_products_supplier_id`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `reservations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `full_name` VARCHAR(255) NOT NULL,
    `address` TEXT NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `alt_phone` VARCHAR(20) NULL,
    `color` VARCHAR(50) NOT NULL,
    `shipping_price` DECIMAL(10, 2) NOT NULL,
    `total_price` DECIMAL(10, 2) NOT NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `payment_status` ENUM('pending', 'approved', 'rejected', 'paid', 'cancelled') NULL DEFAULT 'pending',
    `payment_method` VARCHAR(50) NULL,
    `paid_at` DATETIME(0) NULL,
    `supplier_approved` BOOLEAN NULL DEFAULT false,
    `supplier_id` BIGINT NULL,

    INDEX `idx_reservations_created_at`(`created_at`),
    INDEX `idx_reservations_phone`(`phone`),
    INDEX `idx_reservations_supplier_created`(`supplier_id`, `created_at`),
    INDEX `product_id`(`product_id`),
    INDEX `supplier_id`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `responses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `stage` VARCHAR(50) NOT NULL,
    `intent_type` VARCHAR(50) NOT NULL,
    `platform` VARCHAR(20) NULL DEFAULT 'all',
    `response_text` TEXT NOT NULL,
    `variables` JSON NULL,
    `template_text` TEXT NULL,
    `response_type` VARCHAR(20) NOT NULL DEFAULT 'text',
    `metadata` JSON NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_response`(`stage`, `intent_type`, `platform`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `schema_migrations` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `filename` VARCHAR(255) NOT NULL,
    `checksum` CHAR(64) NOT NULL,
    `applied_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_schema_migrations_filename`(`filename`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_debts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplier_id` BIGINT NOT NULL,
    `amount` DECIMAL(10, 2) NOT NULL,
    `description` TEXT NULL,
    `due_date` DATE NULL,
    `status` ENUM('pending', 'paid', 'partial') NULL DEFAULT 'pending',
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `supplier_id`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplier_id` BIGINT NOT NULL,
    `reservation_id` INTEGER NOT NULL,
    `product_id` INTEGER NOT NULL,
    `total_cost` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `paid_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `remaining_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `status` ENUM('confirmed', 'cancelled') NULL DEFAULT 'confirmed',
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `buy_price` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `payment_type` ENUM('cash', 'later') NULL,
    `due_date` DATE NULL,
    `payment_status` ENUM('pending', 'partial', 'paid') NOT NULL DEFAULT 'pending',

    INDEX `idx_supplier_orders_supplier_created`(`supplier_id`, `created_at`),
    INDEX `product_id`(`product_id`),
    INDEX `reservation_id`(`reservation_id`),
    INDEX `supplier_id`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplier_id` BIGINT NOT NULL,
    `supplier_order_id` INTEGER NULL,
    `amount` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `payment_method` ENUM('vodafone_cash', 'bank_transfer', 'cash', 'other') NULL DEFAULT 'cash',
    `reference` VARCHAR(255) NULL,
    `note` TEXT NULL,
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `supplier_id`(`supplier_id`),
    INDEX `supplier_order_id`(`supplier_order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_products` (
    `supplier_id` BIGINT NOT NULL,
    `product_id` INTEGER NOT NULL,

    INDEX `product_id`(`product_id`),
    PRIMARY KEY (`supplier_id`, `product_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `suppliers` (
    `id` BIGINT NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_suppliers_is_active`(`is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_archive` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `chat_ref` VARCHAR(191) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `notes` VARCHAR(255) NULL,
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `chat_ref`(`chat_ref`),
    INDEX `idx_whatsapp_archive_active_updated`(`is_active`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_groups` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_jid` VARCHAR(100) NOT NULL,
    `group_name` VARCHAR(255) NULL,
    `is_active` BOOLEAN NULL DEFAULT true,
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_whatsapp_groups_group_jid`(`group_jid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_threads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `chat_jid` VARCHAR(100) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `is_group` BOOLEAN NOT NULL DEFAULT false,
    `customer_id` INTEGER NULL,
    `display_name` VARCHAR(255) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'open',
    `last_message_at` DATETIME(0) NULL,
    `last_inbound_at` DATETIME(0) NULL,
    `last_outbound_at` DATETIME(0) NULL,
    `unread_count` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_whatsapp_threads_chat_jid`(`chat_jid`),
    UNIQUE INDEX `uniq_whatsapp_threads_phone`(`phone`),
    INDEX `idx_whatsapp_threads_customer_last`(`customer_id`, `last_message_at`),
    INDEX `idx_whatsapp_threads_last_message`(`last_message_at`),
    INDEX `idx_whatsapp_threads_status_unread`(`status`, `unread_count`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_thread_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `thread_id` INTEGER NOT NULL,
    `order_id` INTEGER NOT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_thread_orders_order`(`order_id`),
    UNIQUE INDEX `uniq_whatsapp_thread_orders_pair`(`thread_id`, `order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `thread_id` INTEGER NULL,
    `customer_id` INTEGER NULL,
    `phone` VARCHAR(50) NULL,
    `message` TEXT NOT NULL,
    `message_type` ENUM('text', 'image', 'media_group', 'template', 'system') NULL DEFAULT 'text',
    `sender` ENUM('user', 'bot', 'agent', 'system') NOT NULL,
    `direction` ENUM('inbound', 'outbound') NOT NULL DEFAULT 'outbound',
    `status` ENUM('pending', 'queued', 'sending', 'accepted', 'sent', 'delivered', 'read', 'failed', 'unknown', 'received') NULL DEFAULT 'queued',
    `provider_message_id` VARCHAR(128) NULL,
    `idempotency_key` VARCHAR(80) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(0) NULL,
    `locked_at` DATETIME(0) NULL,
    `lock_token` VARCHAR(64) NULL,
    `error_code` VARCHAR(40) NULL,
    `error_message` VARCHAR(500) NULL,
    `accepted_at` DATETIME(0) NULL,
    `sent_at` DATETIME(0) NULL,
    `delivered_at` DATETIME(0) NULL,
    `read_at` DATETIME(0) NULL,
    `failed_at` DATETIME(0) NULL,
    `last_status_at` DATETIME(0) NULL,
    `content_redacted_at` DATETIME(0) NULL,
    `delivery_redacted_at` DATETIME(0) NULL,
    `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `metadata` JSON NULL,

    UNIQUE INDEX `uniq_whatsapp_messages_provider_id`(`provider_message_id`),
    UNIQUE INDEX `uniq_whatsapp_messages_idempotency`(`idempotency_key`),
    INDEX `idx_created_at`(`created_at`),
    INDEX `idx_phone`(`phone`),
    INDEX `idx_sender`(`sender`),
    INDEX `idx_whatsapp_messages_thread_created`(`thread_id`, `created_at`),
    INDEX `idx_whatsapp_messages_customer_created`(`customer_id`, `created_at`),
    INDEX `idx_whatsapp_messages_queue`(`status`, `next_attempt_at`),
    INDEX `idx_whatsapp_messages_direction_status`(`direction`, `status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_delivery_attempts` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `message_id` INTEGER NOT NULL,
    `attempt_no` INTEGER NOT NULL,
    `outcome` VARCHAR(20) NOT NULL,
    `provider_message_id` VARCHAR(128) NULL,
    `error_code` VARCHAR(40) NULL,
    `http_status` INTEGER NULL,
    `started_at` DATETIME(0) NOT NULL,
    `finished_at` DATETIME(0) NULL,
    `latency_ms` INTEGER NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `delivery_redacted_at` DATETIME(0) NULL,

    INDEX `idx_whatsapp_delivery_attempt_message_created`(`message_id`, `created_at`),
    INDEX `idx_whatsapp_delivery_attempt_outcome_created`(`outcome`, `created_at`),
    UNIQUE INDEX `uniq_whatsapp_delivery_attempt_message_attempt`(`message_id`, `attempt_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_settings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_name` VARCHAR(255) NULL DEFAULT 'Bagaza',
    `retry_days` INTEGER NULL DEFAULT 7,
    `session_status` ENUM('active', 'inactive') NULL DEFAULT 'inactive',
    `auto_send_whatsapp_enabled` BOOLEAN NOT NULL DEFAULT false,
    `last_qr_update` DATETIME(0) NULL,
    `created_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_users` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(100) NOT NULL,
    `email` VARCHAR(255) NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `status` ENUM('active', 'disabled', 'locked') NOT NULL DEFAULT 'active',
    `failed_login_count` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(0) NULL,
    `last_login_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `auth_users_username_key`(`username`),
    UNIQUE INDEX `auth_users_email_key`(`email`),
    INDEX `idx_auth_users_status`(`status`),
    INDEX `idx_auth_users_locked_until`(`locked_until`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_roles` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(255) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `auth_roles_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_permissions` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(150) NOT NULL,
    `description` VARCHAR(255) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `auth_permissions_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_user_roles` (
    `user_id` BIGINT NOT NULL,
    `role_id` BIGINT NOT NULL,

    INDEX `idx_auth_user_roles_role`(`role_id`),
    PRIMARY KEY (`user_id`, `role_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_role_permissions` (
    `role_id` BIGINT NOT NULL,
    `permission_id` BIGINT NOT NULL,

    INDEX `idx_auth_role_permissions_permission`(`permission_id`),
    PRIMARY KEY (`role_id`, `permission_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `auth_sessions` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `refresh_token_hash` CHAR(64) NOT NULL,
    `rotated_to_hash` CHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `ip_address` VARCHAR(64) NULL,
    `expires_at` DATETIME(0) NOT NULL,
    `revoked_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `auth_sessions_refresh_token_hash_key`(`refresh_token_hash`),
    INDEX `idx_auth_sessions_user_active`(`user_id`, `revoked_at`, `expires_at`),
    INDEX `idx_auth_sessions_expires_at`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_variants` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `sku` VARCHAR(64) NOT NULL,
    `color` VARCHAR(50) NOT NULL,
    `size` VARCHAR(50) NOT NULL DEFAULT '',
    `stock_qty` INTEGER NOT NULL DEFAULT 0,
    `reserved_qty` INTEGER NOT NULL DEFAULT 0,
    `supplier_qty` INTEGER NOT NULL DEFAULT 0,
    `buy_price` DECIMAL(10, 2) NULL,
    `sell_price` DECIMAL(10, 2) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `product_variants_sku_key`(`sku`),
    INDEX `idx_variants_product`(`product_id`),
    UNIQUE INDEX `uniq_variant_color_size`(`product_id`, `color`, `size`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `variant_id` INTEGER NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unit_price` DECIMAL(10, 2) NOT NULL,
    `unit_cost` DECIMAL(10, 2) NOT NULL,
    `discount` DECIMAL(10, 2) NOT NULL DEFAULT 0,

    INDEX `idx_order_items_order`(`order_id`),
    INDEX `idx_order_items_variant`(`variant_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_status_history` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `field` VARCHAR(30) NOT NULL,
    `from_value` VARCHAR(40) NULL,
    `to_value` VARCHAR(40) NOT NULL,
    `actor_type` VARCHAR(20) NOT NULL,
    `actor_id` BIGINT NULL,
    `reason` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_history_order`(`order_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_confirmations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `supplier_id` BIGINT NOT NULL,
    `channel` VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
    `requested_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `responded_at` DATETIME(0) NULL,
    `response` VARCHAR(30) NULL,
    `confirmed_price` DECIMAL(10, 2) NULL,
    `confirmed_qty` INTEGER NULL,
    `raw_reply` TEXT NULL,
    `token` VARCHAR(64) NOT NULL,

    UNIQUE INDEX `supplier_confirmations_token_key`(`token`),
    INDEX `idx_confirmation_order`(`order_id`),
    INDEX `idx_confirmation_supplier`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stock_movements` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `variant_id` INTEGER NOT NULL,
    `movement` ENUM('purchase', 'sale', 'reserve', 'release', 'return_in', 'damage', 'adjust') NOT NULL,
    `quantity` INTEGER NOT NULL,
    `qty_before` INTEGER NOT NULL,
    `qty_after` INTEGER NOT NULL,
    `ref_type` VARCHAR(30) NULL,
    `ref_id` BIGINT NULL,
    `actor_type` VARCHAR(20) NOT NULL,
    `actor_id` BIGINT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_movement_variant`(`variant_id`, `created_at`),
    INDEX `idx_movement_ref`(`ref_type`, `ref_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_agents` (
    `user_id` BIGINT NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `zone` VARCHAR(100) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `daily_capacity` INTEGER NOT NULL DEFAULT 10,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `deliveries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `agent_id` BIGINT NOT NULL,
    `status` ENUM('assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'rescheduled') NOT NULL DEFAULT 'assigned',
    `assigned_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `delivered_at` DATETIME(0) NULL,
    `collected_amount` DECIMAL(10, 2) NULL,
    `failure_reason` VARCHAR(255) NULL,
    `proof_url` VARCHAR(500) NULL,
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `deliveries_order_id_key`(`order_id`),
    INDEX `idx_delivery_agent_status`(`agent_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_settlements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `agent_id` BIGINT NOT NULL,
    `amount` DECIMAL(10, 2) NOT NULL,
    `method` VARCHAR(30) NOT NULL DEFAULT 'cash',
    `settled_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `note` TEXT NULL,

    INDEX `idx_settlement_agent`(`agent_id`, `settled_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ledger_entries` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `account` VARCHAR(50) NOT NULL,
    `debit` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `credit` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `ref_type` VARCHAR(30) NOT NULL,
    `ref_id` BIGINT NOT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_ledger_account`(`account`),
    INDEX `idx_ledger_ref`(`ref_type`, `ref_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_sessions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `label` VARCHAR(100) NOT NULL,
    `phone_number` VARCHAR(30) NULL,
    `status` ENUM('disconnected', 'connecting', 'connected', 'logged_out', 'error') NOT NULL DEFAULT 'disconnected',
    `creds_encrypted` TEXT NULL,
    `last_connected_at` DATETIME(0) NULL,
    `last_error` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `whatsapp_sessions_phone_number_key`(`phone_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_events` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `wa_message_id` VARCHAR(120) NOT NULL,
    `event_key` CHAR(64) NULL,
    `event_type` VARCHAR(20) NOT NULL DEFAULT 'message',
    `direction` VARCHAR(10) NOT NULL,
    `chat_jid` VARCHAR(100) NULL,
    `sender_jid` VARCHAR(100) NULL,
    `thread_id` INTEGER NULL,
    `customer_id` INTEGER NULL,
    `payload` JSON NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(0) NULL,
    `locked_at` DATETIME(0) NULL,
    `lock_token` VARCHAR(64) NULL,
    `redacted_at` DATETIME(0) NULL,
    `processed_at` DATETIME(0) NULL,
    `error` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `whatsapp_events_wa_message_id_key`(`wa_message_id`),
    UNIQUE INDEX `uniq_whatsapp_events_event_key`(`event_key`),
    INDEX `idx_wa_events_created`(`created_at`),
    INDEX `idx_wa_events_queue`(`status`, `next_attempt_at`),
    INDEX `idx_wa_events_type_created`(`event_type`, `created_at`),
    INDEX `idx_wa_events_thread_created`(`thread_id`, `created_at`),
    INDEX `idx_wa_events_customer_created`(`customer_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_rules` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `rule_key` VARCHAR(100) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `description` VARCHAR(500) NULL,
    `trigger_type` VARCHAR(80) NOT NULL,
    `conditions` JSON NULL,
    `actions` JSON NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'draft',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `activation_generation` INTEGER NOT NULL DEFAULT 0,
    `cooldown_seconds` INTEGER NOT NULL DEFAULT 300,
    `max_attempts` INTEGER NOT NULL DEFAULT 5,
    `retry_base_seconds` INTEGER NOT NULL DEFAULT 30,
    `retry_cap_seconds` INTEGER NOT NULL DEFAULT 900,
    `created_by` BIGINT NULL,
    `updated_by` BIGINT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_automation_rules_key`(`rule_key`),
    INDEX `idx_automation_rules_status_trigger_updated`(`status`, `trigger_type`, `updated_at`),
    INDEX `idx_automation_rules_created_updated`(`created_by`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_events` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `event_key` CHAR(64) NOT NULL,
    `event_type` VARCHAR(80) NOT NULL,
    `event_version` INTEGER NOT NULL DEFAULT 1,
    `entity_type` VARCHAR(64) NOT NULL,
    `entity_id` VARCHAR(100) NOT NULL,
    `payload` JSON NULL,
    `rule_set_snapshot` JSON NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'queued',
    `delivery_attempts` INTEGER NOT NULL DEFAULT 0,
    `max_delivery_attempts` INTEGER NOT NULL DEFAULT 5,
    `next_attempt_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `lease_token` CHAR(36) NULL,
    `lease_expires_at` DATETIME(0) NULL,
    `received_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `processed_at` DATETIME(0) NULL,
    `dead_lettered_at` DATETIME(0) NULL,
    `last_error_code` VARCHAR(80) NULL,
    `correlation_id` VARCHAR(100) NULL,

    UNIQUE INDEX `uniq_automation_events_key`(`event_key`),
    INDEX `idx_automation_events_delivery`(`status`, `next_attempt_at`, `id`),
    INDEX `idx_automation_events_entity_received`(`entity_type`, `entity_id`, `received_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_runs` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `event_id` BIGINT NOT NULL,
    `rule_id` BIGINT NOT NULL,
    `rule_revision` INTEGER NOT NULL,
    `idempotency_key` CHAR(64) NOT NULL,
    `rule_snapshot` JSON NOT NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'queued',
    `execution_attempts` INTEGER NOT NULL DEFAULT 0,
    `max_attempts` INTEGER NOT NULL DEFAULT 5,
    `retry_cycle` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `lease_token` CHAR(36) NULL,
    `lease_expires_at` DATETIME(0) NULL,
    `action_states` JSON NOT NULL,
    `matched` BOOLEAN NULL,
    `outcome_reason` VARCHAR(160) NULL,
    `started_at` DATETIME(0) NULL,
    `finished_at` DATETIME(0) NULL,
    `dead_lettered_at` DATETIME(0) NULL,
    `retry_of_id` BIGINT NULL,
    `last_error_code` VARCHAR(80) NULL,
    `last_error_message` VARCHAR(500) NULL,
    `correlation_id` VARCHAR(100) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_automation_runs_idempotency`(`idempotency_key`),
    INDEX `idx_automation_runs_claim`(`status`, `next_attempt_at`, `id`),
    INDEX `idx_automation_runs_rule_created`(`rule_id`, `created_at`),
    INDEX `idx_automation_runs_event_rule`(`event_id`, `rule_id`),
    INDEX `idx_automation_runs_retry_of`(`retry_of_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_conversations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `phone` VARCHAR(20) NOT NULL,
    `chat_jid` VARCHAR(100) NOT NULL,
    `stage` VARCHAR(30) NOT NULL DEFAULT 'idle',
    `draft_json` JSON NULL,
    `expires_at` DATETIME(0) NULL,
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `whatsapp_conversations_phone_key`(`phone`),
    INDEX `idx_wa_conversation_expiry`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_quick_replies` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title` VARCHAR(120) NOT NULL,
    `category` VARCHAR(40) NOT NULL DEFAULT 'general',
    `body` TEXT NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_by` BIGINT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_quick_replies_active_sort`(`is_active`, `sort_order`),
    INDEX `idx_whatsapp_quick_replies_category`(`category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_internal_notes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `thread_id` INTEGER NOT NULL,
    `author_id` BIGINT NULL,
    `author_name` VARCHAR(100) NULL,
    `body` TEXT NOT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_internal_notes_thread_created`(`thread_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_automation_settings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `welcome_enabled` BOOLEAN NOT NULL DEFAULT false,
    `welcome_message` TEXT NULL,
    `out_of_hours_enabled` BOOLEAN NOT NULL DEFAULT false,
    `out_of_hours_message` TEXT NULL,
    `business_hours` JSON NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Cairo',
    `order_status_notifications_enabled` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_keyword_triggers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `keyword` VARCHAR(100) NOT NULL,
    `match_type` VARCHAR(20) NOT NULL DEFAULT 'contains',
    `reply_type` VARCHAR(20) NOT NULL DEFAULT 'text',
    `reply_text` TEXT NULL,
    `template_name` VARCHAR(512) NULL,
    `template_language` VARCHAR(16) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_keyword_triggers_active_priority`(`is_active`, `priority`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_templates` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(512) NOT NULL,
    `language` VARCHAR(16) NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'Pending',
    `category` VARCHAR(40) NULL,
    `components` JSON NULL,
    `source` VARCHAR(20) NOT NULL DEFAULT 'local',
    `last_synced_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_templates_status`(`status`),
    UNIQUE INDEX `uniq_whatsapp_templates_name_language`(`name`, `language`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_status_template_map` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `status_key` VARCHAR(40) NOT NULL,
    `template_id` INTEGER NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uniq_whatsapp_status_template_map_key`(`status_key`),
    INDEX `idx_whatsapp_status_template_map_template`(`template_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_attachment_queue` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `thread_id` INTEGER NULL,
    `customer_id` INTEGER NULL,
    `phone` VARCHAR(20) NULL,
    `mime_type` VARCHAR(100) NOT NULL,
    `extension` VARCHAR(10) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `caption` TEXT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'prechecked',
    `created_by` BIGINT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_whatsapp_attachment_queue_thread_created`(`thread_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_worker_heartbeats` (
    `worker_name` VARCHAR(64) NOT NULL,
    `last_seen_at` DATETIME(0) NOT NULL,
    `last_inbox_count` INTEGER NOT NULL DEFAULT 0,
    `last_outbox_count` INTEGER NOT NULL DEFAULT 0,
    `failed_cycles` INTEGER NOT NULL DEFAULT 0,
    `live_send_enabled` BOOLEAN NOT NULL DEFAULT false,
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`worker_name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_notifications` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `type` VARCHAR(40) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `body` TEXT NULL,
    `ref_type` VARCHAR(30) NULL,
    `ref_id` VARCHAR(40) NULL,
    `read_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_admin_notifications_unread`(`read_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_returns` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `reason` VARCHAR(500) NOT NULL,
    `restocked` BOOLEAN NOT NULL DEFAULT true,
    `refund_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `refund_source` VARCHAR(20) NOT NULL DEFAULT 'agent',
    `actor_type` VARCHAR(20) NOT NULL,
    `actor_id` BIGINT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_order_returns_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_intents` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `provider` VARCHAR(30) NOT NULL,
    `reference` VARCHAR(80) NOT NULL,
    `amount` DECIMAL(10, 2) NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `proof_url` VARCHAR(500) NULL,
    `payload_json` JSON NULL,
    `paid_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `payment_intents_reference_key`(`reference`),
    INDEX `idx_payment_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `conversation_messages` ADD CONSTRAINT `fk_conversation_messages_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `conversation_orders` ADD CONSTRAINT `fk_conversation_orders_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `conversation_state` ADD CONSTRAINT `conversation_state_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `customer_intents` ADD CONSTRAINT `customer_intents_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `customer_interactions` ADD CONSTRAINT `customer_interactions_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `distribution_attempts` ADD CONSTRAINT `fk_distribution_attempts_job` FOREIGN KEY (`job_id`) REFERENCES `distribution_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distribution_jobs` ADD CONSTRAINT `fk_distribution_jobs_target` FOREIGN KEY (`target_id`) REFERENCES `platform_targets`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_ibfk_1` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_ibfk_2` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `fk_orders_group` FOREIGN KEY (`group_id`) REFERENCES `whatsapp_groups`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `fk_category` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_ibfk_2` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_debts` ADD CONSTRAINT `supplier_debts_ibfk_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_orders` ADD CONSTRAINT `fk_supplier_orders_product` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_orders` ADD CONSTRAINT `fk_supplier_orders_reservation` FOREIGN KEY (`reservation_id`) REFERENCES `reservations`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_orders` ADD CONSTRAINT `fk_supplier_orders_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_ibfk_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_ibfk_2` FOREIGN KEY (`supplier_order_id`) REFERENCES `supplier_orders`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_products` ADD CONSTRAINT `supplier_products_ibfk_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_products` ADD CONSTRAINT `supplier_products_ibfk_2` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_threads` ADD CONSTRAINT `fk_whatsapp_threads_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_thread_orders` ADD CONSTRAINT `fk_whatsapp_thread_orders_thread` FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_thread_orders` ADD CONSTRAINT `fk_whatsapp_thread_orders_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `fk_whatsapp_messages_thread` FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `fk_whatsapp_messages_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_delivery_attempts` ADD CONSTRAINT `fk_whatsapp_delivery_attempts_message` FOREIGN KEY (`message_id`) REFERENCES `whatsapp_messages`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `auth_user_roles` ADD CONSTRAINT `auth_user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `auth_user_roles` ADD CONSTRAINT `auth_user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `auth_roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `auth_role_permissions` ADD CONSTRAINT `auth_role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `auth_roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `auth_role_permissions` ADD CONSTRAINT `auth_role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `auth_permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `auth_sessions` ADD CONSTRAINT `auth_sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_variants` ADD CONSTRAINT `fk_variants_product` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `fk_order_items_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `fk_order_items_variant` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `order_status_history` ADD CONSTRAINT `fk_history_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_confirmations` ADD CONSTRAINT `fk_confirmation_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `supplier_confirmations` ADD CONSTRAINT `fk_confirmation_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `stock_movements` ADD CONSTRAINT `fk_movement_variant` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `delivery_agents` ADD CONSTRAINT `fk_agent_user` FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `deliveries` ADD CONSTRAINT `fk_delivery_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `deliveries` ADD CONSTRAINT `fk_delivery_agent` FOREIGN KEY (`agent_id`) REFERENCES `delivery_agents`(`user_id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `cash_settlements` ADD CONSTRAINT `fk_settlement_agent` FOREIGN KEY (`agent_id`) REFERENCES `delivery_agents`(`user_id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_events` ADD CONSTRAINT `fk_whatsapp_events_thread` FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_events` ADD CONSTRAINT `fk_whatsapp_events_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `automation_rules` ADD CONSTRAINT `automation_rules_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `auth_users`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `automation_rules` ADD CONSTRAINT `automation_rules_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `auth_users`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `automation_runs` ADD CONSTRAINT `automation_runs_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `automation_events`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `automation_runs` ADD CONSTRAINT `automation_runs_rule_id_fkey` FOREIGN KEY (`rule_id`) REFERENCES `automation_rules`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `automation_runs` ADD CONSTRAINT `automation_runs_retry_of_id_fkey` FOREIGN KEY (`retry_of_id`) REFERENCES `automation_runs`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_internal_notes` ADD CONSTRAINT `fk_whatsapp_internal_notes_thread` FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_status_template_map` ADD CONSTRAINT `fk_whatsapp_status_template_map_template` FOREIGN KEY (`template_id`) REFERENCES `whatsapp_templates`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `whatsapp_attachment_queue` ADD CONSTRAINT `fk_whatsapp_attachment_queue_thread` FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE `order_returns` ADD CONSTRAINT `fk_order_returns_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_intents` ADD CONSTRAINT `fk_payment_order` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
