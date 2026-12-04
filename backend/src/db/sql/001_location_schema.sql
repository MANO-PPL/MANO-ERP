-- ============================================================================
-- Module 1: Location Module Canonical DDL Schema
-- Target Engine: MySQL 8.0.16+, InnoDB, utf8mb4
-- Description: Creates the 2 canonical Location tables in dependency order:
--              1. loc_type
--              2. loc_location
--
-- IMPORTANT: RUN MANUALLY.
-- Under project safety rules (AGENTS.md), this DDL must NEVER be run automatically
-- by server startup code, background agents, or unreviewed processes.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ----------------------------------------------------------------------------
-- 1. Location Types (Organization-scoped vocabulary)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `loc_type` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `org_id` BIGINT UNSIGNED NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `sort_order` SMALLINT NOT NULL DEFAULT '0',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_loc_type_code` (`org_id`, `code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 2. Locations (Project-scoped hierarchical tree with materialized path)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `loc_location` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `project_id` BIGINT UNSIGNED NOT NULL,
  `parent_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `type_id` BIGINT UNSIGNED NOT NULL,
  `code` VARCHAR(40) NULL DEFAULT NULL,
  `name` VARCHAR(120) NOT NULL,
  `path` VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `depth` TINYINT UNSIGNED NOT NULL,
  `sort_order` INT NOT NULL DEFAULT '0',
  `status` ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  `meta` JSON NULL DEFAULT NULL,
  `created_by` BIGINT UNSIGNED NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `parent_key` BIGINT UNSIGNED GENERATED ALWAYS AS (IFNULL(`parent_id`, 0)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_loc_sibling_name` (`project_id`, `parent_key`, `name`),
  UNIQUE KEY `uq_loc_code` (`project_id`, `code`),
  KEY `idx_loc_path` (`project_id`, `path`),
  KEY `idx_loc_children` (`project_id`, `parent_id`, `sort_order`),
  KEY `idx_loc_type` (`type_id`),
  KEY `fk_loc_parent` (`parent_id`),
  CONSTRAINT `fk_loc_parent` FOREIGN KEY (`parent_id`) REFERENCES `loc_location` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_loc_type` FOREIGN KEY (`type_id`) REFERENCES `loc_type` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `ck_loc_depth` CHECK ((`depth` BETWEEN 1 AND 12)),
  CONSTRAINT `ck_loc_path` CHECK ((`path` LIKE _ascii'/%/'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
