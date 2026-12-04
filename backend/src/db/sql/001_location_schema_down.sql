-- ============================================================================
-- DEV RESET ONLY, destroys all location data
-- Target Engine: MySQL 8.0.16+, InnoDB, utf8mb4
-- Description: Drops all Module 1 Location tables in reverse dependency order.
--
-- IMPORTANT: RUN MANUALLY.
-- Under project safety rules (AGENTS.md), this DDL must NEVER be run automatically.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS `loc_location`;
DROP TABLE IF EXISTS `loc_type`;

SET FOREIGN_KEY_CHECKS = 1;
