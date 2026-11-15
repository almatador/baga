-- Operations extensions: conversational intake, returns, notifications, payments.
-- Additive only: no DROP, no data rewrite.

ALTER TABLE `orders` ADD COLUMN `idempotency_key` VARCHAR(80) NULL;
CREATE UNIQUE INDEX `orders_idempotency_key_key` ON `orders` (`idempotency_key`);

CREATE TABLE `whatsapp_conversations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `phone` VARCHAR(20) NOT NULL,
  `chat_jid` VARCHAR(100) NOT NULL,
  `stage` VARCHAR(30) NOT NULL DEFAULT 'idle',
  `draft_json` JSON NULL,
  `expires_at` DATETIME(0) NULL,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `whatsapp_conversations_phone_key` (`phone`),
  KEY `idx_wa_conversation_expiry` (`expires_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `admin_notifications` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `type` VARCHAR(40) NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `body` TEXT NULL,
  `ref_type` VARCHAR(30) NULL,
  `ref_id` VARCHAR(40) NULL,
  `read_at` DATETIME(0) NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_admin_notifications_unread` (`read_at`, `created_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_returns` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `order_id` INT NOT NULL,
  `reason` VARCHAR(500) NOT NULL,
  `restocked` BOOLEAN NOT NULL DEFAULT TRUE,
  `refund_amount` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `refund_source` VARCHAR(20) NOT NULL DEFAULT 'agent',
  `actor_type` VARCHAR(20) NOT NULL,
  `actor_id` BIGINT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order_returns_order` (`order_id`),
  CONSTRAINT `fk_order_returns_order` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `payment_intents` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `order_id` INT NOT NULL,
  `provider` VARCHAR(30) NOT NULL,
  `reference` VARCHAR(80) NOT NULL,
  `amount` DECIMAL(10,2) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
  `proof_url` VARCHAR(500) NULL,
  `payload_json` JSON NULL,
  `paid_at` DATETIME(0) NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_intents_reference_key` (`reference`),
  KEY `idx_payment_order` (`order_id`),
  CONSTRAINT `fk_payment_order` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
