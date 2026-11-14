-- AlterTable
ALTER TABLE `invoices` ADD COLUMN `due_date` DATETIME(0) NULL,
    ADD COLUMN `paid_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `payment_method` VARCHAR(20) NULL;

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `address_snapshot` JSON NULL,
    ADD COLUMN `approved_at` DATETIME(0) NULL,
    ADD COLUMN `approved_by` BIGINT NULL,
    ADD COLUMN `cost_total` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `discount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `group_id` INTEGER NULL,
    ADD COLUMN `legacy_reservation_id` INTEGER NULL,
    ADD COLUMN `order_number` VARCHAR(20) NULL,
    ADD COLUMN `payment_method` VARCHAR(20) NOT NULL DEFAULT 'cod',
    ADD COLUMN `payment_status` VARCHAR(30) NOT NULL DEFAULT 'unpaid',
    ADD COLUMN `shipping_fee` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'manual',
    ADD COLUMN `subtotal` DECIMAL(10, 2) NULL,
    ADD COLUMN `supplier_status` VARCHAR(30) NOT NULL DEFAULT 'not_required',
    ADD COLUMN `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0);

-- AlterTable
ALTER TABLE `products` ADD COLUMN `availability_mode` VARCHAR(20) NOT NULL DEFAULT 'stock',
    ADD COLUMN `brand` VARCHAR(100) NULL,
    ADD COLUMN `code` VARCHAR(64) NULL,
    ADD COLUMN `material` VARCHAR(100) NULL,
    ADD COLUMN `promotional_price` DECIMAL(10, 2) NULL,
    ADD COLUMN `republish_interval_hours` INTEGER NULL,
    ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    ADD COLUMN `weight` DECIMAL(8, 2) NULL;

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
    `direction` VARCHAR(10) NOT NULL,
    `chat_jid` VARCHAR(100) NULL,
    `sender_jid` VARCHAR(100) NULL,
    `payload` JSON NULL,
    `processed_at` DATETIME(0) NULL,
    `error` TEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `whatsapp_events_wa_message_id_key`(`wa_message_id`),
    INDEX `idx_wa_events_created`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `orders_order_number_key` ON `orders`(`order_number`);

-- CreateIndex
CREATE UNIQUE INDEX `orders_legacy_reservation_id_key` ON `orders`(`legacy_reservation_id`);

-- CreateIndex
CREATE INDEX `idx_orders_status` ON `orders`(`status`);

-- CreateIndex
CREATE INDEX `idx_orders_payment_status` ON `orders`(`payment_status`);

-- CreateIndex
CREATE INDEX `idx_orders_supplier_status` ON `orders`(`supplier_status`);

-- CreateIndex
CREATE INDEX `idx_orders_created_at` ON `orders`(`created_at`);

-- CreateIndex
CREATE UNIQUE INDEX `products_code_key` ON `products`(`code`);

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `fk_orders_group` FOREIGN KEY (`group_id`) REFERENCES `whatsapp_groups`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION;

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

