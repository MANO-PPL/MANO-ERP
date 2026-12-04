-- ============================================================================
-- DEV RESET ONLY, destroys all party/CRM data
-- Target Engine: MySQL 8.0.16+, InnoDB, utf8mb4
-- Description: Drops all Module 3 Party/CRM tables in reverse dependency order.
--
-- IMPORTANT: RUN MANUALLY.
-- Under project safety rules (AGENTS.md), this DDL must NEVER be run automatically.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS `rel_parties_responsibilities`;
DROP TABLE IF EXISTS `proj_parties`;
DROP TABLE IF EXISTS `crm_change_log`;
DROP TABLE IF EXISTS `crm_contact_persons`;
DROP TABLE IF EXISTS `crm_contacts`;
DROP TABLE IF EXISTS `crm_job_nature`;
DROP TABLE IF EXISTS `crm_sectors`;

SET FOREIGN_KEY_CHECKS = 1;
