-- ============================================================================
-- Module 3: Parties & CRM Canonical DDL Schema
-- Target Engine: MySQL 8.0.16+, InnoDB, utf8mb4
-- Description: Creates the canonical Party/CRM tables in dependency order:
--              1. crm_sectors
--              2. crm_job_nature
--              3. crm_contacts
--              4. crm_contact_persons
--              5. crm_change_log
--              6. proj_parties
--              7. rel_parties_responsibilities
--
-- IMPORTANT: RUN MANUALLY.
-- Under project safety rules (AGENTS.md), this DDL must NEVER be run automatically
-- by server startup code, background agents, or unreviewed processes.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ----------------------------------------------------------------------------
-- 1. Sectors (Organization-scoped lookup)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `crm_sectors` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `org_id` BIGINT UNSIGNED NOT NULL,
  `sector_name` VARCHAR(120) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_sectors_org` (`org_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 2. Job Natures (Organization-scoped lookup)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `crm_job_nature` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `org_id` BIGINT UNSIGNED NOT NULL,
  `job_name` VARCHAR(120) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_job_nature_org` (`org_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 3. Master Parties / Contacts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `crm_contacts` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `org_id` BIGINT UNSIGNED NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `sector_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `job_nature_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `category` VARCHAR(60) NOT NULL DEFAULT 'Contractor',
  `location` VARCHAR(200) NULL DEFAULT NULL,
  `gst_no` VARCHAR(40) NULL DEFAULT NULL,
  `company_info` JSON NULL DEFAULT NULL,
  `status` ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  `created_by` BIGINT UNSIGNED NULL DEFAULT NULL,
  `updated_by` BIGINT UNSIGNED NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_contacts_org_gst` (`org_id`, `gst_no`),
  KEY `idx_contacts_org_status` (`org_id`, `status`),
  KEY `idx_contacts_sector` (`sector_id`),
  KEY `idx_contacts_job_nature` (`job_nature_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 4. Contact Persons (POCs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `crm_contact_persons` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `cp_id` BIGINT UNSIGNED NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `designation` VARCHAR(120) NULL DEFAULT NULL,
  `department` VARCHAR(120) NULL DEFAULT NULL,
  `telephone_no` VARCHAR(40) NULL DEFAULT NULL,
  `mobile` VARCHAR(40) NULL DEFAULT NULL,
  `email` VARCHAR(160) NULL DEFAULT NULL,
  `is_primary` TINYINT(1) NOT NULL DEFAULT 0,
  `status` ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  `created_by` BIGINT UNSIGNED NULL DEFAULT NULL,
  `updated_by` BIGINT UNSIGNED NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cp_contact` (`cp_id`),
  CONSTRAINT `fk_cp_contact` FOREIGN KEY (`cp_id`) REFERENCES `crm_contacts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 5. Party Change Log (Audit Trail)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `crm_change_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `org_id` BIGINT UNSIGNED NOT NULL,
  `entity_id` BIGINT UNSIGNED NOT NULL,
  `action` VARCHAR(40) NOT NULL,
  `before_data` JSON NULL DEFAULT NULL,
  `after_data` JSON NULL DEFAULT NULL,
  `reason` VARCHAR(500) NULL DEFAULT NULL,
  `user_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_changelog_org_entity` (`org_id`, `entity_id`, `at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 6. Project-Linked Parties
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `proj_parties` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contact_id` INT UNSIGNED NOT NULL,
  `project_id` INT UNSIGNED NOT NULL,
  `joined_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `proj_contacts_ids` (`project_id`, `contact_id`),
  KEY `proj_parties_contact` (`contact_id`),
  KEY `idx_proj_parties_project_id` (`project_id`),
  CONSTRAINT `proj_parties_contact` FOREIGN KEY (`contact_id`) REFERENCES `crm_contacts` (`id`),
  CONSTRAINT `proj_parties_project_id` FOREIGN KEY (`project_id`) REFERENCES `proj_projects` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 7. Project Contact Person Responsibilities
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `rel_parties_responsibilities` (
  `proj_party_id` BIGINT UNSIGNED NOT NULL,
  `proj_cp_id` BIGINT UNSIGNED NOT NULL,
  `responsibilities` TEXT NOT NULL,
  PRIMARY KEY (`proj_party_id`, `proj_cp_id`),
  CONSTRAINT `fk_rpr_proj_party` FOREIGN KEY (`proj_party_id`) REFERENCES `proj_parties` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_rpr_proj_cp` FOREIGN KEY (`proj_cp_id`) REFERENCES `crm_contact_persons` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
