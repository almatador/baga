-- Proposed rollback, NOT APPLIED. Review with the forward migration and take a
-- verified backup first. This intentionally destroys inbox/outbox history.
--
-- Before narrowing enums, map values that did not exist in the original schema.
UPDATE `whatsapp_messages` SET `status` = 'pending' WHERE `status` IN ('queued', 'sending');
UPDATE `whatsapp_messages` SET `status` = 'sent' WHERE `status` IN ('accepted', 'delivered', 'read', 'received');
UPDATE `whatsapp_messages` SET `status` = 'failed' WHERE `status` = 'unknown';
UPDATE `whatsapp_messages` SET `message_type` = 'text' WHERE `message_type` IN ('template', 'system');
UPDATE `whatsapp_messages` SET `sender` = 'bot' WHERE `sender` IN ('agent', 'system');

-- Attempt rows are history and are discarded by this rollback.
DROP TABLE IF EXISTS `whatsapp_delivery_attempts`;

-- Join table first: it references both threads and orders.
DROP TABLE IF EXISTS `whatsapp_thread_orders`;

-- Remove message -> thread/customer constraints and durable outbox columns.
ALTER TABLE `whatsapp_messages`
  DROP FOREIGN KEY `fk_whatsapp_messages_thread`,
  DROP FOREIGN KEY `fk_whatsapp_messages_customer`,
  DROP INDEX `uniq_whatsapp_messages_provider_id`,
  DROP INDEX `uniq_whatsapp_messages_idempotency`,
  DROP INDEX `idx_whatsapp_messages_thread_created`,
  DROP INDEX `idx_whatsapp_messages_customer_created`,
  DROP INDEX `idx_whatsapp_messages_queue`,
  DROP INDEX `idx_whatsapp_messages_direction_status`,
  DROP COLUMN `thread_id`,
  DROP COLUMN `customer_id`,
  DROP COLUMN `direction`,
  DROP COLUMN `provider_message_id`,
  DROP COLUMN `idempotency_key`,
  DROP COLUMN `attempts`,
  DROP COLUMN `next_attempt_at`,
  DROP COLUMN `locked_at`,
  DROP COLUMN `lock_token`,
  DROP COLUMN `error_code`,
  DROP COLUMN `error_message`,
  DROP COLUMN `accepted_at`,
  DROP COLUMN `sent_at`,
  DROP COLUMN `delivered_at`,
  DROP COLUMN `read_at`,
  DROP COLUMN `failed_at`,
  DROP COLUMN `last_status_at`,
  DROP COLUMN `content_redacted_at`,
  DROP COLUMN `delivery_redacted_at`,
  DROP COLUMN `updated_at`,
  MODIFY COLUMN `sender` ENUM('user', 'bot') NOT NULL,
  MODIFY COLUMN `message_type` ENUM('text', 'image', 'media_group') NULL DEFAULT 'text',
  MODIFY COLUMN `status` ENUM('sent', 'failed', 'pending') NULL DEFAULT 'pending';

-- Remove event -> thread/customer constraints and durable inbox columns.
ALTER TABLE `whatsapp_events`
  DROP FOREIGN KEY `fk_whatsapp_events_thread`,
  DROP FOREIGN KEY `fk_whatsapp_events_customer`,
  DROP INDEX `uniq_whatsapp_events_event_key`,
  DROP INDEX `idx_wa_events_queue`,
  DROP INDEX `idx_wa_events_type_created`,
  DROP INDEX `idx_wa_events_thread_created`,
  DROP INDEX `idx_wa_events_customer_created`,
  DROP COLUMN `event_key`,
  DROP COLUMN `event_type`,
  DROP COLUMN `thread_id`,
  DROP COLUMN `customer_id`,
  DROP COLUMN `status`,
  DROP COLUMN `attempts`,
  DROP COLUMN `next_attempt_at`,
  DROP COLUMN `locked_at`,
  DROP COLUMN `lock_token`,
  DROP COLUMN `redacted_at`;

DROP TABLE IF EXISTS `whatsapp_threads`;

-- Rollback loses all thread/order links, provider delivery receipts, retry
-- state, and redaction markers created after the forward migration. It also
-- collapses new message statuses into the original three-value enum. There is
-- no automatic reconstruction; restore from backup if the history is needed.
