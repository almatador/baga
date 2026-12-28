-- Proposed, NOT APPLIED.
-- Feature: AI image jobs survive a server restart instead of living in a Map.
-- Jobs reference products by id; results stay on the configured storage volume.
CREATE TABLE `ai_generation_jobs` (
  `id` VARCHAR(40) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `tool` VARCHAR(40) NULL,
  `provider` VARCHAR(60) NULL,
  `product_id` INT NULL,
  `source_url` TEXT NULL,
  `result_url` TEXT NULL,
  `error` TEXT NULL,
  `created_by` BIGINT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `expires_at` DATETIME(0) NULL,

  PRIMARY KEY (`id`),
  INDEX `idx_ai_generation_jobs_status_time` (`status`, `created_at`),
  CONSTRAINT `fk_ai_generation_jobs_product`
    FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_ai_generation_jobs_user`
    FOREIGN KEY (`created_by`) REFERENCES `auth_users` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
