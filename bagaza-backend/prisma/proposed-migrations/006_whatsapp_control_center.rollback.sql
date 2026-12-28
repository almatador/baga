-- BAGAZA WhatsApp Control Center rollback proposal (006).
--
-- Status (2026-12-26): PROPOSED ONLY. Not applied anywhere.
-- WARNING: destructive. Drops every Control Center table and all rows stored
-- in them (quick replies, internal notes, automation settings, keyword
-- triggers, template cache/mappings, attachment pre-check metadata, worker
-- heartbeats). Take a verified backup and get explicit owner approval first.
-- Run only after any 006-dependent application code has been rolled back.
-- Dropping whatsapp_templates clears mappings via ON DELETE SET NULL, but we
-- drop the mapping table first explicitly.

DROP TABLE IF EXISTS `whatsapp_status_template_map`;
DROP TABLE IF EXISTS `whatsapp_templates`;
DROP TABLE IF EXISTS `whatsapp_keyword_triggers`;
DROP TABLE IF EXISTS `whatsapp_automation_settings`;
DROP TABLE IF EXISTS `whatsapp_internal_notes`;
DROP TABLE IF EXISTS `whatsapp_attachment_queue`;
DROP TABLE IF EXISTS `whatsapp_quick_replies`;
DROP TABLE IF EXISTS `whatsapp_worker_heartbeats`;
