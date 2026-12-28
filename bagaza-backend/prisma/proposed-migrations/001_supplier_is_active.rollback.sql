-- Proposed rollback, NOT EXECUTED. Loses all status changes after migration.
DROP INDEX `idx_suppliers_is_active` ON `suppliers`;
ALTER TABLE `suppliers`
  DROP COLUMN `is_active`,
  DROP COLUMN `updated_at`;
