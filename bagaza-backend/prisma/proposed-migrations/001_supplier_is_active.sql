-- Proposed only; generated from Prisma schema-to-schema diff; NOT APPLIED.
ALTER TABLE `suppliers`
  ADD COLUMN `is_active` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0);

CREATE INDEX `idx_suppliers_is_active` ON `suppliers`(`is_active`);
