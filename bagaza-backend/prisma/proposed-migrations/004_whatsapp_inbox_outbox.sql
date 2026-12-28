-- WhatsApp durable inbox/outbox schema.
--
-- Status (2026-12-26): applied manually to the local development database only;
-- it is NOT recorded in _prisma_migrations. Do not re-run this file against
-- that database, where the tables already exist.
-- This file remains outside prisma/migrations/ and has not been applied to
-- Staging or Production. Feature: durable WhatsApp inbox/outbox, webhook
-- leases, provider receipts, safe customer/thread association, and retention
-- markers.
--
-- Prerequisites for any other environment: owner review, a verified backup,
-- isolated Staging approval, and an approved single-proposal migration path.

-- 1. Durable conversations. A thread can exist before a customer is linked.
CREATE TABLE `whatsapp_threads` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `chat_jid` VARCHAR(100) NOT NULL,
  `phone` VARCHAR(20) NULL,
  `is_group` BOOLEAN NOT NULL DEFAULT FALSE,
  `customer_id` INT NULL,
  `display_name` VARCHAR(255) NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'open',
  `last_message_at` DATETIME(0) NULL,
  `last_inbound_at` DATETIME(0) NULL,
  `last_outbound_at` DATETIME(0) NULL,
  `unread_count` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0) ON UPDATE CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_whatsapp_threads_chat_jid` (`chat_jid`),
  UNIQUE KEY `uniq_whatsapp_threads_phone` (`phone`),
  KEY `idx_whatsapp_threads_customer_last` (`customer_id`, `last_message_at`),
  KEY `idx_whatsapp_threads_last_message` (`last_message_at`),
  KEY `idx_whatsapp_threads_status_unread` (`status`, `unread_count`),
  CONSTRAINT `fk_whatsapp_threads_customer`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 2. Explicit, auditable thread-to-order links. No automatic merging.
CREATE TABLE `whatsapp_thread_orders` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `thread_id` INT NOT NULL,
  `order_id` INT NOT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_whatsapp_thread_orders_pair` (`thread_id`, `order_id`),
  KEY `idx_whatsapp_thread_orders_order` (`order_id`),
  CONSTRAINT `fk_whatsapp_thread_orders_thread`
    FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT `fk_whatsapp_thread_orders_order`
    FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 3. Expand the existing message log into the inbox/outbox ledger.
ALTER TABLE `whatsapp_messages`
  MODIFY COLUMN `sender` ENUM('user', 'bot', 'agent', 'system') NOT NULL,
  MODIFY COLUMN `message_type` ENUM('text', 'image', 'media_group', 'template', 'system') NULL DEFAULT 'text',
  MODIFY COLUMN `status` ENUM('sent', 'failed', 'pending', 'queued', 'sending', 'accepted', 'delivered', 'read', 'unknown', 'received') NULL DEFAULT 'queued',
  ADD COLUMN `thread_id` INT NULL AFTER `id`,
  ADD COLUMN `customer_id` INT NULL AFTER `thread_id`,
  ADD COLUMN `direction` ENUM('inbound', 'outbound') NOT NULL DEFAULT 'outbound' AFTER `sender`,
  ADD COLUMN `provider_message_id` VARCHAR(128) NULL AFTER `direction`,
  ADD COLUMN `idempotency_key` VARCHAR(80) NULL AFTER `provider_message_id`,
  ADD COLUMN `attempts` INT NOT NULL DEFAULT 0 AFTER `idempotency_key`,
  ADD COLUMN `next_attempt_at` DATETIME(0) NULL AFTER `attempts`,
  ADD COLUMN `locked_at` DATETIME(0) NULL AFTER `next_attempt_at`,
  ADD COLUMN `lock_token` VARCHAR(64) NULL AFTER `locked_at`,
  ADD COLUMN `error_code` VARCHAR(40) NULL AFTER `lock_token`,
  ADD COLUMN `error_message` VARCHAR(500) NULL AFTER `error_code`,
  ADD COLUMN `accepted_at` DATETIME(0) NULL AFTER `error_message`,
  ADD COLUMN `sent_at` DATETIME(0) NULL AFTER `accepted_at`,
  ADD COLUMN `delivered_at` DATETIME(0) NULL AFTER `sent_at`,
  ADD COLUMN `read_at` DATETIME(0) NULL AFTER `delivered_at`,
  ADD COLUMN `failed_at` DATETIME(0) NULL AFTER `read_at`,
  ADD COLUMN `last_status_at` DATETIME(0) NULL AFTER `failed_at`,
  ADD COLUMN `content_redacted_at` DATETIME(0) NULL AFTER `last_status_at`,
  ADD COLUMN `delivery_redacted_at` DATETIME(0) NULL AFTER `content_redacted_at`,
  ADD COLUMN `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0) ON UPDATE CURRENT_TIMESTAMP(0) AFTER `created_at`,
  ADD UNIQUE KEY `uniq_whatsapp_messages_provider_id` (`provider_message_id`),
  ADD UNIQUE KEY `uniq_whatsapp_messages_idempotency` (`idempotency_key`),
  ADD KEY `idx_whatsapp_messages_thread_created` (`thread_id`, `created_at`),
  ADD KEY `idx_whatsapp_messages_customer_created` (`customer_id`, `created_at`),
  ADD KEY `idx_whatsapp_messages_queue` (`status`, `next_attempt_at`),
  ADD KEY `idx_whatsapp_messages_direction_status` (`direction`, `status`, `created_at`),
  ADD CONSTRAINT `fk_whatsapp_messages_thread`
    FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT `fk_whatsapp_messages_customer`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION;

-- Immutable attempt history. RESTRICT keeps delivery/audit evidence if a
-- message row is later removed through an explicitly approved retention path.
CREATE TABLE `whatsapp_delivery_attempts` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `message_id` INT NOT NULL,
  `attempt_no` INT NOT NULL,
  `outcome` VARCHAR(20) NOT NULL,
  `provider_message_id` VARCHAR(128) NULL,
  `error_code` VARCHAR(40) NULL,
  `http_status` INT NULL,
  `started_at` DATETIME(0) NOT NULL,
  `finished_at` DATETIME(0) NULL,
  `latency_ms` INT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  `delivery_redacted_at` DATETIME(0) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_whatsapp_delivery_attempt_message_attempt` (`message_id`, `attempt_no`),
  KEY `idx_whatsapp_delivery_attempt_message_created` (`message_id`, `created_at`),
  KEY `idx_whatsapp_delivery_attempt_outcome_created` (`outcome`, `created_at`),
  CONSTRAINT `fk_whatsapp_delivery_attempts_message`
    FOREIGN KEY (`message_id`) REFERENCES `whatsapp_messages` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Existing bot rows are outbound; historic inbound rows are identified by
-- sender=user. New writes always set direction explicitly.
UPDATE `whatsapp_messages` SET `direction` = 'inbound' WHERE `sender` = 'user';

-- 4. Durable webhook inbox with leases, retries and redaction markers.
ALTER TABLE `whatsapp_events`
  ADD COLUMN `event_key` CHAR(64) NULL AFTER `wa_message_id`,
  ADD COLUMN `event_type` VARCHAR(20) NOT NULL DEFAULT 'message' AFTER `event_key`,
  ADD COLUMN `thread_id` INT NULL AFTER `sender_jid`,
  ADD COLUMN `customer_id` INT NULL AFTER `thread_id`,
  ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'pending' AFTER `payload`,
  ADD COLUMN `attempts` INT NOT NULL DEFAULT 0 AFTER `status`,
  ADD COLUMN `next_attempt_at` DATETIME(0) NULL AFTER `attempts`,
  ADD COLUMN `locked_at` DATETIME(0) NULL AFTER `next_attempt_at`,
  ADD COLUMN `lock_token` VARCHAR(64) NULL AFTER `locked_at`,
  ADD COLUMN `redacted_at` DATETIME(0) NULL AFTER `lock_token`,
  ADD UNIQUE KEY `uniq_whatsapp_events_event_key` (`event_key`),
  ADD KEY `idx_wa_events_queue` (`status`, `next_attempt_at`),
  ADD KEY `idx_wa_events_type_created` (`event_type`, `created_at`),
  ADD KEY `idx_wa_events_thread_created` (`thread_id`, `created_at`),
  ADD KEY `idx_wa_events_customer_created` (`customer_id`, `created_at`),
  ADD CONSTRAINT `fk_whatsapp_events_thread`
    FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT `fk_whatsapp_events_customer`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION;

-- Deterministic keys for legacy events keep the new unique index non-null and
-- idempotent without exposing raw provider identifiers.
UPDATE `whatsapp_events`
SET `event_key` = SHA2(CONCAT('legacy:', `wa_message_id`), 256)
WHERE `event_key` IS NULL;

-- Every row present before this migration is a legacy event from the previous
-- pipeline. Its payload is not in the normalized Meta inbox shape expected by
-- the new worker, so mark all of them processed instead of leaving unprocessed
-- legacy rows to enter the retry/dead-letter queue.
UPDATE `whatsapp_events`
SET `status` = 'processed', `processed_at` = COALESCE(`processed_at`, `created_at`);

-- Rollback limitations:
-- * Dropping the new columns/table loses thread links, provider IDs, attempt history,
--   delivery receipts, retention markers, and every thread/order link.
-- * Narrowing the status/sender/message_type enums would fail once new values
--   exist; the rollback maps queued/sending to pending and accepted/sent/
--   delivered/read/received to sent before narrowing. Failed stays failed.
-- * There is no automatic way to reconstruct a customer link that was made
--   manually after this migration.
