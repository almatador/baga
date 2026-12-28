-- Proposed rollback, NOT EXECUTED. Drops automation configuration and execution history.
ALTER TABLE `automation_runs` DROP FOREIGN KEY `automation_runs_retry_of_id_fkey`;
ALTER TABLE `automation_runs` DROP FOREIGN KEY `automation_runs_rule_id_fkey`;
ALTER TABLE `automation_runs` DROP FOREIGN KEY `automation_runs_event_id_fkey`;
ALTER TABLE `automation_rules` DROP FOREIGN KEY `automation_rules_created_by_fkey`;
ALTER TABLE `automation_rules` DROP FOREIGN KEY `automation_rules_updated_by_fkey`;
DROP TABLE `automation_runs`;
DROP TABLE `automation_events`;
DROP TABLE `automation_rules`;
