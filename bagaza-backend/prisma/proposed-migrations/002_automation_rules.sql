-- Proposed only; generated from Prisma schema-to-schema diff; NOT APPLIED.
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
