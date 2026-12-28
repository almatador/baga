-- BAGAZA WhatsApp Control Center schema proposal (006).
--
-- Status (2026-12-26): PROPOSED ONLY. This file lives outside prisma/migrations/
-- and has NOT been applied to the local development database, Staging, or
-- Production. The local development database was manually prepared earlier
-- with 004 only; do not apply this file there without explicit owner approval.
--
-- Scope: additive persistence for the WhatsApp Control Center:
--   quick replies, internal notes, automation settings/business hours,
--   keyword triggers, template cache + order-status mappings, attachment
--   pre-check queue metadata, and worker heartbeat visibility.
--
-- Prerequisites for any environment:
--   1. 004_whatsapp_inbox_outbox.sql must already be applied because
--      whatsapp_internal_notes and whatsapp_attachment_queue reference
--      whatsapp_threads.
--   2. Owner approval, a verified backup, and an isolated restore drill.
--   3. A reviewed copy under prisma/migrations/ (never run this proposal file
--      directly through prisma migrate).
--
-- Safety: all statements are additive. No existing row is updated or deleted.
-- No secrets, template credentials, or message payloads are stored here.
-- Rollback: 006_whatsapp_control_center.rollback.sql (destroys new data).

-- 1. Quick replies (agent helper texts; never sent automatically).
CREATE TABLE `whatsapp_quick_replies` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `title` VARCHAR(120) NOT NULL,
  `category` VARCHAR(40) NOT NULL DEFAULT 'general',
  `body` TEXT NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
  `created_by` BIGINT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_whatsapp_quick_replies_active_sort` (`is_active`, `sort_order`),
  INDEX `idx_whatsapp_quick_replies_category` (`category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Internal notes attached to a conversation. Never inserted into the
--    outbound WhatsApp queue and removed automatically with the thread.
CREATE TABLE `whatsapp_internal_notes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `thread_id` INT NOT NULL,
  `author_id` BIGINT NULL,
  `author_name` VARCHAR(100) NULL,
  `body` TEXT NOT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_whatsapp_internal_notes_thread_created` (`thread_id`, `created_at`),
  CONSTRAINT `fk_whatsapp_internal_notes_thread`
    FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Singleton automation settings (the application reads the first row and
--    upserts id = 1). business_hours stores a validated array of
--    {day: 0..6, enabled, open: "HH:MM", close: "HH:MM"} objects.
CREATE TABLE `whatsapp_automation_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `welcome_enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `welcome_message` TEXT NULL,
  `out_of_hours_enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `out_of_hours_message` TEXT NULL,
  `business_hours` JSON NULL,
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Cairo',
  `order_status_notifications_enabled` BOOLEAN NOT NULL DEFAULT TRUE,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Keyword auto-reply triggers. Template replies are queued as approved
--    templates only when the worker's env allowlist accepts them.
CREATE TABLE `whatsapp_keyword_triggers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `keyword` VARCHAR(100) NOT NULL,
  `match_type` VARCHAR(20) NOT NULL DEFAULT 'contains',
  `reply_type` VARCHAR(20) NOT NULL DEFAULT 'text',
  `reply_text` TEXT NULL,
  `template_name` VARCHAR(512) NULL,
  `template_language` VARCHAR(16) NULL,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
  `priority` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_whatsapp_keyword_triggers_active_priority` (`is_active`, `priority`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Cached / local WhatsApp templates. Status values normalize to
--    Approved | Pending | Rejected in the application.
CREATE TABLE `whatsapp_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(512) NOT NULL,
  `language` VARCHAR(16) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'Pending',
  `category` VARCHAR(40) NULL,
  `components` JSON NULL,
  `source` VARCHAR(20) NOT NULL DEFAULT 'local',
  `last_synced_at` DATETIME(0) NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_whatsapp_templates_name_language` (`name`, `language`),
  INDEX `idx_whatsapp_templates_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Order-status -> template mapping. status_key is one of:
--    order_confirmation, shipped, out_for_delivery, delivered, cancelled,
--    postponed. Deleting a template clears the mapping (SET NULL).
CREATE TABLE `whatsapp_status_template_map` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `status_key` VARCHAR(40) NOT NULL,
  `template_id` INT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_whatsapp_status_template_map_key` (`status_key`),
  INDEX `idx_whatsapp_status_template_map_template` (`template_id`),
  CONSTRAINT `fk_whatsapp_status_template_map_template`
    FOREIGN KEY (`template_id`) REFERENCES `whatsapp_templates` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Attachment pre-check metadata. Stores only validated MIME/size/caption
--    metadata for the media-policy pre-check flow; no binary content, URL,
--    download token, or storage path is stored.
CREATE TABLE `whatsapp_attachment_queue` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `thread_id` INT NULL,
  `customer_id` INT NULL,
  `phone` VARCHAR(20) NULL,
  `mime_type` VARCHAR(100) NOT NULL,
  `extension` VARCHAR(10) NOT NULL,
  `size_bytes` INT NOT NULL,
  `caption` TEXT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'prechecked',
  `created_by` BIGINT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_whatsapp_attachment_queue_thread_created` (`thread_id`, `created_at`),
  CONSTRAINT `fk_whatsapp_attachment_queue_thread`
    FOREIGN KEY (`thread_id`) REFERENCES `whatsapp_threads` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Worker heartbeat used by Settings & Health. The worker upserts its own
--    row at most every 30 seconds; if this table is absent or the worker has
--    not reported, health must show "not tracked / unknown", never "alive".
CREATE TABLE `whatsapp_worker_heartbeats` (
  `worker_name` VARCHAR(64) NOT NULL,
  `last_seen_at` DATETIME(0) NOT NULL,
  `last_inbox_count` INT NOT NULL DEFAULT 0,
  `last_outbox_count` INT NOT NULL DEFAULT 0,
  `failed_cycles` INT NOT NULL DEFAULT 0,
  `live_send_enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`worker_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
