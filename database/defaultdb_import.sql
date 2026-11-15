-- ==============================================================================
-- Obsidian Trust Bank (OTB PLC) - Complete Consolidated Database Import
-- Target Database: defaultdb (Aiven MySQL / Cloud Managed MySQL / Local MySQL)
-- Character Set: utf8mb4 | Collation: utf8mb4_unicode_ci
-- Invariants: DECIMAL(18, 4) financial precision, strict FKs, UUID primary keys
-- ==============================================================================

SET NAMES utf8mb4;
SET TIME_ZONE = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;
SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';

-- Ensure we operate inside defaultdb
CREATE DATABASE IF NOT EXISTS `defaultdb` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `defaultdb`;

-- ------------------------------------------------------------------------------
-- CLEANUP EXISTING TABLES (Reverse Dependency Order)
-- ------------------------------------------------------------------------------
DROP TABLE IF EXISTS `support_messages`;
DROP TABLE IF EXISTS `support_tickets`;
DROP TABLE IF EXISTS `user_copy_subscriptions`;
DROP TABLE IF EXISTS `copy_trading_masters`;
DROP TABLE IF EXISTS `trading_signals`;
DROP TABLE IF EXISTS `user_investments`;
DROP TABLE IF EXISTS `investment_plans`;
DROP TABLE IF EXISTS `academy_courses`;
DROP TABLE IF EXISTS `tax_refunds`;
DROP TABLE IF EXISTS `grants`;
DROP TABLE IF EXISTS `withdrawals`;
DROP TABLE IF EXISTS `contact_inquiries`;
DROP TABLE IF EXISTS `audit_logs`;
DROP TABLE IF EXISTS `exchange_rates`;
DROP TABLE IF EXISTS `wallets`;
DROP TABLE IF EXISTS `loans`;
DROP TABLE IF EXISTS `cards`;
DROP TABLE IF EXISTS `beneficiaries`;
DROP TABLE IF EXISTS `deposits`;
DROP TABLE IF EXISTS `transactions`;
DROP TABLE IF EXISTS `accounts`;
DROP TABLE IF EXISTS `users`;
DROP TABLE IF EXISTS `system_settings`;

-- ------------------------------------------------------------------------------
-- 1. SYSTEM SETTINGS
-- ------------------------------------------------------------------------------
CREATE TABLE `system_settings` (
  `id` VARCHAR(50) NOT NULL DEFAULT 'main_settings',
  `site_name` VARCHAR(255) NOT NULL DEFAULT 'Obsidian Trust Bancorp Plc',
  `site_tagline` VARCHAR(255) NOT NULL DEFAULT 'Commercial Banking & Institutional Treasury',
  `site_logo_url` LONGTEXT,
  `site_favicon_url` LONGTEXT,
  `contact_email` VARCHAR(255) NOT NULL DEFAULT 'support@obsidiantrustbancorp.com',
  `admin_notification_email` VARCHAR(255) NOT NULL DEFAULT 'admin@obsidiantrustbancorp.com',
  `phone_number` VARCHAR(100) NOT NULL DEFAULT '+44 20 7946 0912',
  `address` TEXT NOT NULL,
  `swift_code` VARCHAR(50) NOT NULL DEFAULT 'OTBCGB2L',
  `routing_number` VARCHAR(50) NOT NULL DEFAULT '026009593',
  `currency_code` VARCHAR(10) NOT NULL DEFAULT 'USD',
  `currency_symbol` VARCHAR(10) NOT NULL DEFAULT '$',
  `about_summary` TEXT,
  `copyright_text` VARCHAR(255) NOT NULL DEFAULT '© 2026 Obsidian Trust Bancorp Plc. Authorized & Regulated Commercial Banking Institution.',
  `support_hours` VARCHAR(100) NOT NULL DEFAULT '24/7 Global Treasury Support Desk',
  `is_setup_completed` BOOLEAN NOT NULL DEFAULT TRUE,
  `livechat_enabled` BOOLEAN NOT NULL DEFAULT TRUE,
  `livechat_provider` VARCHAR(50) NOT NULL DEFAULT 'TAWK_TO',
  `livechat_widget_id` VARCHAR(255) DEFAULT '6adfca7d13dd5f34744951c9/1k5t2tvp5',
  `livechat_custom_script` TEXT,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 2. USERS
-- ------------------------------------------------------------------------------
CREATE TABLE `users` (
  `id` VARCHAR(36) NOT NULL,
  `role` ENUM('ADMIN', 'CUSTOMER') NOT NULL DEFAULT 'CUSTOMER',
  `first_name` VARCHAR(100) NOT NULL,
  `last_name` VARCHAR(100) NOT NULL,
  `email` VARCHAR(150) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `pin_hash` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(30) NOT NULL,
  `date_of_birth` DATE NOT NULL,
  `gender` ENUM('Male', 'Female', 'Other') NOT NULL,
  `address` TEXT NOT NULL,
  `city` VARCHAR(100) NOT NULL,
  `state` VARCHAR(100) NOT NULL,
  `country` VARCHAR(100) DEFAULT 'United States',
  `zip_code` VARCHAR(30) NOT NULL,
  `kyc_photo_url` LONGTEXT DEFAULT NULL,
  `status` ENUM('ACTIVE', 'INACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  `kyc_status` ENUM('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'VERIFIED',
  `kyc_document_type` VARCHAR(50) DEFAULT 'Passport',
  `kyc_document_url` VARCHAR(255) DEFAULT NULL,
  `last_login_at` DATETIME DEFAULT NULL,
  `last_login_ip` VARCHAR(45) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_users_email` (`email`),
  KEY `idx_users_status` (`status`),
  KEY `idx_users_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 3. ACCOUNTS (With Multi-Balance and Dynamic Clearance Codes)
-- ------------------------------------------------------------------------------
CREATE TABLE `accounts` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `account_number` VARCHAR(20) NOT NULL,
  `account_type` ENUM(
    'Savings Account', 
    'Current Account', 
    'Checking Account', 
    'Fixed Deposit Account', 
    'Off Shore Account'
  ) NOT NULL DEFAULT 'Savings Account',
  `currency` VARCHAR(3) NOT NULL DEFAULT 'USD',
  `available_balance` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `ledger_balance` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `savings_balance` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `bonus_balance` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `investment_earnings` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `status` ENUM('ACTIVE', 'DORMANT', 'FROZEN', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
  `cot_code` VARCHAR(100) DEFAULT 'COT-7749',
  `tax_code` VARCHAR(100) DEFAULT 'TAX-8821',
  `imf_code` VARCHAR(100) DEFAULT 'IMF-9904',
  `cot_required` BOOLEAN NOT NULL DEFAULT FALSE,
  `tax_required` BOOLEAN NOT NULL DEFAULT FALSE,
  `imf_required` BOOLEAN NOT NULL DEFAULT FALSE,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_accounts_number` (`account_number`),
  KEY `idx_accounts_user` (`user_id`),
  CONSTRAINT `fk_accounts_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 4. TRANSACTIONS
-- ------------------------------------------------------------------------------
CREATE TABLE `transactions` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `transaction_type` ENUM('CREDIT', 'DEBIT') NOT NULL,
  `channel` ENUM(
    'DOMESTIC_TRANSFER', 
    'LOCAL_TRANSFER', 
    'INTERNATIONAL_WIRE', 
    'DEPOSIT', 
    'LOAN_DISBURSEMENT', 
    'FEE',
    'WALLET_EXCHANGE'
  ) NOT NULL,
  `amount` DECIMAL(18, 4) NOT NULL,
  `fee` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `currency` VARCHAR(3) NOT NULL DEFAULT 'USD',
  `counterparty_name` VARCHAR(100) NOT NULL,
  `counterparty_bank` VARCHAR(100) NOT NULL,
  `counterparty_account` VARCHAR(50) NOT NULL,
  `counterparty_swift_routing` VARCHAR(20) DEFAULT NULL,
  `narration` TEXT DEFAULT NULL,
  `status` ENUM('COMPLETED', 'PENDING', 'PENDING_APPROVAL', 'FAILED', 'REVERSED', 'REJECTED') NOT NULL DEFAULT 'COMPLETED',
  `post_date` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_transactions_ref` (`reference_number`),
  KEY `idx_transactions_account_post` (`account_id`, `post_date`),
  KEY `idx_transactions_status` (`status`),
  CONSTRAINT `fk_transactions_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 5. DEPOSITS QUEUE (ADMIN COMPLIANCE APPROVAL)
-- ------------------------------------------------------------------------------
CREATE TABLE `deposits` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `amount` DECIMAL(18, 4) NOT NULL,
  `currency` VARCHAR(3) NOT NULL DEFAULT 'USD',
  `method` ENUM('BANK_TRANSFER', 'CHECK_DEPOSIT', 'WIRE_DEPOSIT') NOT NULL DEFAULT 'BANK_TRANSFER',
  `reference_number` VARCHAR(64) NOT NULL,
  `payer_name` VARCHAR(100) DEFAULT NULL,
  `payer_bank` VARCHAR(100) DEFAULT NULL,
  `check_number` VARCHAR(64) DEFAULT NULL,
  `proof_note` TEXT DEFAULT NULL,
  `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  `admin_remarks` TEXT DEFAULT NULL,
  `reviewed_by` VARCHAR(36) DEFAULT NULL,
  `reviewed_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_deposits_ref` (`reference_number`),
  KEY `idx_deposits_account` (`account_id`),
  KEY `idx_deposits_status` (`status`),
  CONSTRAINT `fk_deposits_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 6. BENEFICIARIES
-- ------------------------------------------------------------------------------
CREATE TABLE `beneficiaries` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `bank_name` VARCHAR(100) NOT NULL,
  `account_number` VARCHAR(50) NOT NULL,
  `swift_routing` VARCHAR(20) DEFAULT NULL,
  `bank_address` VARCHAR(255) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_beneficiaries_account` (`account_id`),
  CONSTRAINT `fk_beneficiaries_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 7. CARDS
-- ------------------------------------------------------------------------------
CREATE TABLE `cards` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `card_number_masked` VARCHAR(19) NOT NULL,
  `card_holder_name` VARCHAR(100) NOT NULL,
  `expiry_date` VARCHAR(7) NOT NULL,
  `cvv` VARCHAR(4) DEFAULT '782',
  `card_type` ENUM('DEBIT', 'CREDIT', 'VIRTUAL') NOT NULL DEFAULT 'DEBIT',
  `tier` ENUM('STANDARD', 'GOLD', 'PLATINUM', 'OBSIDIAN_BLACK') NOT NULL DEFAULT 'STANDARD',
  `brand` ENUM('VISA', 'MASTERCARD', 'AMEX', 'DISCOVER') NOT NULL DEFAULT 'VISA',
  `spending_limit` DECIMAL(18, 4) NOT NULL DEFAULT 15000.0000,
  `status` ENUM('ACTIVE', 'INACTIVE', 'FROZEN') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cards_account` (`account_id`),
  CONSTRAINT `fk_cards_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 8. LOANS & CREDIT FACILITIES
-- ------------------------------------------------------------------------------
CREATE TABLE `loans` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `loan_reference` VARCHAR(32) NOT NULL,
  `loan_title` VARCHAR(100) NOT NULL,
  `loan_type` ENUM('PERSONAL', 'CAR_LOAN', 'MORTGAGE') NOT NULL DEFAULT 'PERSONAL',
  `principal_amount` DECIMAL(18, 4) NOT NULL,
  `interest_rate_apr` DECIMAL(6, 2) NOT NULL,
  `term_months` INT NOT NULL,
  `monthly_installment` DECIMAL(18, 4) NOT NULL,
  `remaining_balance` DECIMAL(18, 4) NOT NULL,
  `monthly_income` DECIMAL(18, 4) DEFAULT NULL,
  `asset_details` JSON DEFAULT NULL,
  `amortization_schedule` JSON DEFAULT NULL,
  `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ACTIVE', 'SETTLED', 'DEFAULTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  `disbursed_at` DATE DEFAULT NULL,
  `next_due_date` DATE DEFAULT NULL,
  `reviewed_by` VARCHAR(36) DEFAULT NULL,
  `reviewed_at` DATETIME DEFAULT NULL,
  `admin_remarks` TEXT DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_loans_ref` (`loan_reference`),
  KEY `idx_loans_account` (`account_id`),
  KEY `idx_loans_status` (`status`),
  CONSTRAINT `fk_loans_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 9. MULTI-CURRENCY WALLETS
-- ------------------------------------------------------------------------------
CREATE TABLE `wallets` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `currency` VARCHAR(3) NOT NULL,
  `balance` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_wallet_currency` (`user_id`, `currency`),
  KEY `idx_wallets_account` (`account_id`),
  CONSTRAINT `fk_wallets_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_wallets_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 10. EXCHANGE RATES
-- ------------------------------------------------------------------------------
CREATE TABLE `exchange_rates` (
  `id` INT AUTO_INCREMENT NOT NULL,
  `from_currency` VARCHAR(3) NOT NULL,
  `to_currency` VARCHAR(3) NOT NULL,
  `rate` DECIMAL(18, 6) NOT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_exchange_pair` (`from_currency`, `to_currency`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 11. AUDIT LOGS
-- ------------------------------------------------------------------------------
CREATE TABLE `audit_logs` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) DEFAULT NULL,
  `event_type` VARCHAR(64) NOT NULL,
  `ip_address` VARCHAR(45) NOT NULL,
  `user_agent` VARCHAR(255) DEFAULT NULL,
  `metadata` JSON DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_logs_user` (`user_id`),
  KEY `idx_audit_logs_event` (`event_type`),
  CONSTRAINT `fk_audit_logs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 12. CONTACT INQUIRIES
-- ------------------------------------------------------------------------------
CREATE TABLE `contact_inquiries` (
  `id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `email` VARCHAR(150) NOT NULL,
  `phone` VARCHAR(30) DEFAULT NULL,
  `subject` VARCHAR(200) NOT NULL,
  `message` TEXT NOT NULL,
  `status` ENUM('NEW', 'IN_REVIEW', 'RESOLVED') NOT NULL DEFAULT 'NEW',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 13. WITHDRAWALS
-- ------------------------------------------------------------------------------
CREATE TABLE `withdrawals` (
  `id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `amount` DECIMAL(18, 4) NOT NULL,
  `fee` DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'USD',
  `method` ENUM('BANK_WIRE', 'ACH_TRANSFER', 'SWIFT_WIRE') NOT NULL DEFAULT 'BANK_WIRE',
  `destination_details` TEXT NOT NULL,
  `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  `admin_remarks` TEXT DEFAULT NULL,
  `reviewed_by` VARCHAR(36) DEFAULT NULL,
  `reviewed_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_withdrawals_ref` (`reference_number`),
  KEY `idx_withdrawals_account` (`account_id`),
  KEY `idx_withdrawals_user` (`user_id`),
  KEY `idx_withdrawals_status` (`status`),
  CONSTRAINT `fk_withdrawals_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_withdrawals_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 14. GRANTS
-- ------------------------------------------------------------------------------
CREATE TABLE `grants` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `programme_name` VARCHAR(150) NOT NULL,
  `category` VARCHAR(50) NOT NULL,
  `amount_requested` DECIMAL(18, 4) NOT NULL,
  `business_purpose` TEXT NOT NULL,
  `status` ENUM('PROCESSING', 'APPROVED', 'REJECTED', 'DISBURSED') NOT NULL DEFAULT 'PROCESSING',
  `admin_remarks` TEXT DEFAULT NULL,
  `disbursed_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_grants_ref` (`reference_number`),
  KEY `idx_grants_user` (`user_id`),
  KEY `idx_grants_status` (`status`),
  CONSTRAINT `fk_grants_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_grants_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 15. TAX REFUNDS
-- ------------------------------------------------------------------------------
CREATE TABLE `tax_refunds` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `filing_id` VARCHAR(64) NOT NULL,
  `tax_year` VARCHAR(10) NOT NULL,
  `ssn_tin_masked` VARCHAR(20) NOT NULL,
  `expected_amount` DECIMAL(18, 4) NOT NULL,
  `filing_status` ENUM('SINGLE', 'MARRIED_JOINT', 'HEAD_OF_HOUSEHOLD') NOT NULL DEFAULT 'SINGLE',
  `refund_stage` ENUM('RECEIVED', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED') NOT NULL DEFAULT 'RECEIVED',
  `notes` TEXT DEFAULT NULL,
  `disbursed_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tax_filing` (`filing_id`),
  KEY `idx_tax_user` (`user_id`),
  KEY `idx_tax_stage` (`refund_stage`),
  CONSTRAINT `fk_tax_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tax_account` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 16. INVESTMENT PLANS & USER SUBSCRIPTIONS
-- ------------------------------------------------------------------------------
CREATE TABLE `investment_plans` (
  `id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `category` VARCHAR(50) NOT NULL,
  `min_amount` DECIMAL(18, 4) NOT NULL,
  `max_amount` DECIMAL(18, 4) NOT NULL,
  `duration_days` INT NOT NULL,
  `roi_percent` DECIMAL(6, 2) NOT NULL,
  `description` TEXT NOT NULL,
  `risk_level` ENUM('LOW', 'MEDIUM', 'HIGH') NOT NULL DEFAULT 'MEDIUM',
  `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `user_investments` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL,
  `plan_id` VARCHAR(36) NOT NULL,
  `amount_invested` DECIMAL(18, 4) NOT NULL,
  `expected_roi` DECIMAL(18, 4) NOT NULL,
  `duration_days` INT NOT NULL,
  `status` ENUM('ACTIVE', 'COMPLETED', 'LIQUIDATED') NOT NULL DEFAULT 'ACTIVE',
  `start_date` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `end_date` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user_investments_user` (`user_id`),
  CONSTRAINT `fk_invest_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_invest_plan` FOREIGN KEY (`plan_id`) REFERENCES `investment_plans` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 17. TRADING SIGNALS & COPY TRADING
-- ------------------------------------------------------------------------------
CREATE TABLE `trading_signals` (
  `id` VARCHAR(36) NOT NULL,
  `instrument` VARCHAR(30) NOT NULL,
  `type` ENUM('FOREX', 'INDICES', 'COMMODITY') NOT NULL DEFAULT 'FOREX',
  `direction` ENUM('BUY', 'SELL') NOT NULL,
  `entry_price` DECIMAL(18, 5) NOT NULL,
  `stop_loss` DECIMAL(18, 5) NOT NULL,
  `take_profit` DECIMAL(18, 5) NOT NULL,
  `timeframe` VARCHAR(10) NOT NULL DEFAULT '1H',
  `status` ENUM('ACTIVE', 'TARGET_HIT', 'STOPPED_OUT', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `copy_trading_masters` (
  `id` VARCHAR(36) NOT NULL,
  `trader_name` VARCHAR(100) NOT NULL,
  `strategy_name` VARCHAR(100) NOT NULL,
  `win_rate` DECIMAL(5, 2) NOT NULL,
  `monthly_return` DECIMAL(5, 2) NOT NULL,
  `copiers_count` INT NOT NULL DEFAULT 0,
  `profit_share_percent` DECIMAL(5, 2) NOT NULL DEFAULT 15.00,
  `risk_score` INT NOT NULL DEFAULT 3,
  `avatar_url` VARCHAR(255) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `user_copy_subscriptions` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `master_id` VARCHAR(36) NOT NULL,
  `allocated_amount` DECIMAL(18, 4) NOT NULL,
  `status` ENUM('ACTIVE', 'PAUSED', 'STOPPED') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_copy` (`user_id`, `master_id`),
  CONSTRAINT `fk_copy_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_copy_master` FOREIGN KEY (`master_id`) REFERENCES `copy_trading_masters` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 18. ACADEMY COURSES
-- ------------------------------------------------------------------------------
CREATE TABLE `academy_courses` (
  `id` VARCHAR(36) NOT NULL,
  `title` VARCHAR(150) NOT NULL,
  `category` VARCHAR(50) NOT NULL,
  `level` ENUM('BEGINNER', 'INTERMEDIATE', 'ADVANCED') NOT NULL DEFAULT 'BEGINNER',
  `duration_mins` INT NOT NULL,
  `modules_count` INT NOT NULL DEFAULT 5,
  `thumbnail_url` VARCHAR(255) DEFAULT NULL,
  `description` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 19. SUPPORT TICKETS & MESSAGES
-- ------------------------------------------------------------------------------
CREATE TABLE `support_tickets` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `ticket_number` VARCHAR(30) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `department` VARCHAR(50) DEFAULT 'GENERAL_SUPPORT',
  `priority` VARCHAR(20) DEFAULT 'MEDIUM',
  `status` VARCHAR(20) DEFAULT 'OPEN',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tickets_number` (`ticket_number`),
  KEY `idx_ticket_user` (`user_id`),
  KEY `idx_ticket_status` (`status`),
  CONSTRAINT `fk_ticket_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `support_messages` (
  `id` VARCHAR(36) NOT NULL,
  `ticket_id` VARCHAR(36) NOT NULL,
  `sender_id` VARCHAR(36) NOT NULL,
  `sender_role` VARCHAR(20) NOT NULL,
  `sender_name` VARCHAR(150) DEFAULT NULL,
  `message` TEXT NOT NULL,
  `attachments` TEXT,
  `is_read` BOOLEAN DEFAULT FALSE,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_msg_ticket` (`ticket_id`),
  KEY `idx_support_msg_sender` (`sender_id`),
  CONSTRAINT `fk_support_msg_ticket` FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==============================================================================
-- SEED DATA POPULATION
-- ==============================================================================

-- 1. System Settings Initial Record
INSERT INTO `system_settings` (
  `id`, `site_name`, `site_tagline`, `contact_email`, `admin_notification_email`,
  `phone_number`, `address`, `swift_code`, `routing_number`, `currency_code`,
  `currency_symbol`, `about_summary`, `copyright_text`, `support_hours`,
  `is_setup_completed`, `livechat_enabled`, `livechat_provider`, `livechat_widget_id`
) VALUES (
  'main_settings',
  'Obsidian Trust Bancorp Plc',
  'Commercial Banking & Institutional Treasury',
  'support@obsidiantrustbancorp.com',
  'admin@obsidiantrustbancorp.com',
  '+44 20 7946 0912',
  'Canary Wharf Financial District, 25 Bank Street, London E14 5JP, United Kingdom',
  'OTBCGB2L',
  '026009593',
  'USD',
  '$',
  'Obsidian Trust Bancorp Plc is a tier-one financial institution delivering private wealth structuring, commercial banking, international clearing, and fiduciary asset protection worldwide.',
  '© 2026 Obsidian Trust Bancorp Plc. Authorized & Regulated Commercial Banking Institution.',
  '24/7 Global Treasury Support Desk',
  TRUE,
  TRUE,
  'TAWK_TO',
  '6adfca7d13dd5f34744951c9/1k5t2tvp5'
);

-- 2. Users: Super Admin, Demo Customer, Inactive Customer
-- Password for all: Password123! (Admin: AdminPassword123!)
-- Transfer PIN for all: 1234 (Admin: 9999)
INSERT INTO `users` (
  `id`, `role`, `first_name`, `last_name`, `email`, `password_hash`, `pin_hash`,
  `phone`, `date_of_birth`, `gender`, `address`, `city`, `state`, `country`,
  `zip_code`, `kyc_photo_url`, `status`, `kyc_status`, `kyc_document_type`, `created_at`
) VALUES
(
  'u-admin-00000000-0000-0000-0000-000000000001',
  'ADMIN',
  'Chief Executive',
  'Administrator',
  'admin@otbplcfin.com',
  '$2a$10$Qcc7tdf.K8kpG2GaLGlF6O81Pvcjm0YzOgTlqW4q2XhFZm5TMDE4.',
  '$2a$10$w3n2g2Ia7Tuj.UPgfxMD1OinM7M5g/csHBQx7JtkpF4GKkVdNrqBW',
  '+1 800-555-0199',
  '1980-01-01',
  'Other',
  'Obsidian Headquarters Executive Tower',
  'London',
  'Greater London',
  'United Kingdom',
  'EC2N 1HQ',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80',
  'ACTIVE',
  'VERIFIED',
  'Diplomatic Passport',
  NOW()
),
(
  'u-admin-00000000-0000-0000-0000-000000000002',
  'ADMIN',
  'Operations',
  'Desk',
  'admin@obsidiantrustbancorp.com',
  '$2a$10$Qcc7tdf.K8kpG2GaLGlF6O81Pvcjm0YzOgTlqW4q2XhFZm5TMDE4.',
  '$2a$10$w3n2g2Ia7Tuj.UPgfxMD1OinM7M5g/csHBQx7JtkpF4GKkVdNrqBW',
  '+44 20 7946 0912',
  '1985-05-15',
  'Male',
  '25 Bank Street Executive Floor',
  'London',
  'Greater London',
  'United Kingdom',
  'E14 5JP',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=400&q=80',
  'ACTIVE',
  'VERIFIED',
  'Passport',
  NOW()
),
(
  'u-cust-00000000-0000-0000-0000-000000000001',
  'CUSTOMER',
  'Alexander',
  'Vance',
  'demo@otbplcfin.com',
  '$2a$10$XNiMKW.fZk1yAjT64KhfvOCg38/BpD/fpjEEevg6SnxHCKEQkVuwa',
  '$2a$10$PlBcaaX3fSLvXN0RRxjw5uxYQVXjNwjpYbAxzRweSYjjjTUBYXLOi',
  '+44 20 7946 0912',
  '1988-06-14',
  'Male',
  '124 Canary Wharf Financial Tower, 14th Floor',
  'London',
  'Greater London',
  'United Kingdom',
  'E14 5AB',
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80',
  'ACTIVE',
  'VERIFIED',
  'Passport',
  NOW()
),
(
  'u-cust-00000000-0000-0000-0000-000000000002',
  'CUSTOMER',
  'David',
  'Chen',
  'david.chen@example.com',
  '$2a$10$XNiMKW.fZk1yAjT64KhfvOCg38/BpD/fpjEEevg6SnxHCKEQkVuwa',
  '$2a$10$PlBcaaX3fSLvXN0RRxjw5uxYQVXjNwjpYbAxzRweSYjjjTUBYXLOi',
  '+1 212-555-0144',
  '1985-09-22',
  'Male',
  '75 Wall Street, Suite 22A',
  'New York',
  'New York',
  'United States',
  '10005',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80',
  'ACTIVE',
  'VERIFIED',
  'Driver License',
  NOW()
),
(
  'u-cust-00000000-0000-0000-0000-000000000003',
  'CUSTOMER',
  'Edward',
  'Thorne',
  'inactive@otbplcfin.com',
  '$2a$10$XNiMKW.fZk1yAjT64KhfvOCg38/BpD/fpjEEevg6SnxHCKEQkVuwa',
  '$2a$10$PlBcaaX3fSLvXN0RRxjw5uxYQVXjNwjpYbAxzRweSYjjjTUBYXLOi',
  '+44 20 7946 0999',
  '1992-11-20',
  'Male',
  '88 Old Broad Street',
  'London',
  'Greater London',
  'United Kingdom',
  'EC2N 1HQ',
  NULL,
  'INACTIVE',
  'UNVERIFIED',
  NULL,
  NOW()
);

-- 3. Primary Bank Accounts
INSERT INTO `accounts` (
  `id`, `user_id`, `account_number`, `account_type`, `currency`,
  `available_balance`, `ledger_balance`, `savings_balance`, `bonus_balance`,
  `investment_earnings`, `status`, `cot_code`, `tax_code`, `imf_code`,
  `cot_required`, `tax_required`, `imf_required`
) VALUES
(
  'acc-admin-0000-0000-0000-000000000001',
  'u-admin-00000000-0000-0000-0000-000000000001',
  'OTB-ADMIN-0001',
  'Current Account',
  'USD',
  1000000.0000,
  1000000.0000,
  500000.0000,
  10000.0000,
  85000.0000,
  'ACTIVE',
  'COT-0000',
  'TAX-0000',
  'IMF-0000',
  FALSE,
  FALSE,
  FALSE
),
(
  'acc-cust-0000-0000-0000-000000000001',
  'u-cust-00000000-0000-0000-0000-000000000001',
  'OTB-8839201948',
  'Savings Account',
  'USD',
  147500.0000,
  147500.0000,
  45200.0000,
  1500.0000,
  12850.5000,
  'ACTIVE',
  'COT-7749',
  'TAX-8821',
  'IMF-9904',
  FALSE,
  FALSE,
  FALSE
),
(
  'acc-cust-0000-0000-0000-000000000002',
  'u-cust-00000000-0000-0000-0000-000000000002',
  'OTB-9928172918',
  'Checking Account',
  'USD',
  85420.0000,
  85420.0000,
  22000.0000,
  1000.0000,
  6450.0000,
  'ACTIVE',
  'COT-5512',
  'TAX-3398',
  'IMF-7721',
  FALSE,
  FALSE,
  FALSE
),
(
  'acc-cust-0000-0000-0000-000000000003',
  'u-cust-00000000-0000-0000-0000-000000000003',
  'OTB-1092837465',
  'Checking Account',
  'USD',
  0.0000,
  0.0000,
  0.0000,
  0.0000,
  0.0000,
  'INACTIVE',
  'COT-1100',
  'TAX-2200',
  'IMF-3300',
  FALSE,
  FALSE,
  FALSE
);

-- 4. Multi-Currency Wallets
INSERT INTO `wallets` (`id`, `user_id`, `account_id`, `currency`, `balance`) VALUES
('w-001', 'u-cust-00000000-0000-0000-0000-000000000001', 'acc-cust-0000-0000-0000-000000000001', 'USD', 147500.0000),
('w-002', 'u-cust-00000000-0000-0000-0000-000000000001', 'acc-cust-0000-0000-0000-000000000001', 'EUR', 25000.0000),
('w-003', 'u-cust-00000000-0000-0000-0000-000000000001', 'acc-cust-0000-0000-0000-000000000001', 'GBP', 18400.0000),
('w-004', 'u-cust-00000000-0000-0000-0000-000000000001', 'acc-cust-0000-0000-0000-000000000001', 'NGN', 12500000.0000);

-- 5. Exchange Rates
INSERT INTO `exchange_rates` (`from_currency`, `to_currency`, `rate`) VALUES
('USD', 'EUR', 0.920000),
('EUR', 'USD', 1.086957),
('USD', 'GBP', 0.780000),
('GBP', 'USD', 1.282051),
('USD', 'NGN', 1550.000000),
('NGN', 'USD', 0.000645),
('EUR', 'GBP', 0.847826),
('GBP', 'EUR', 1.179487),
('EUR', 'NGN', 1684.782600),
('NGN', 'EUR', 0.000593),
('GBP', 'NGN', 1987.179400),
('NGN', 'GBP', 0.000503);

-- 6. Payment Cards
INSERT INTO `cards` (
  `id`, `account_id`, `card_number_masked`, `card_holder_name`, `expiry_date`,
  `cvv`, `card_type`, `tier`, `brand`, `spending_limit`, `status`
) VALUES
(
  'c-001',
  'acc-cust-0000-0000-0000-000000000001',
  '4192 •••• •••• 8821',
  'Alexander Vance',
  '12/29',
  '782',
  'DEBIT',
  'OBSIDIAN_BLACK',
  'VISA',
  50000.0000,
  'ACTIVE'
),
(
  'c-002',
  'acc-cust-0000-0000-0000-000000000001',
  '5524 •••• •••• 3349',
  'Alexander Vance',
  '08/28',
  '419',
  'VIRTUAL',
  'PLATINUM',
  'MASTERCARD',
  25000.0000,
  'ACTIVE'
);

-- 7. Investment Plans
INSERT INTO `investment_plans` (
  `id`, `name`, `category`, `min_amount`, `max_amount`, `duration_days`,
  `roi_percent`, `description`, `risk_level`, `status`
) VALUES
(
  'ip-001',
  'Treasury Alpha Yield',
  'Fixed Income',
  500.00,
  9999.00,
  14,
  8.50,
  'Short-term sovereign debt obligations with hedged risk and daily capital yield.',
  'LOW',
  'ACTIVE'
),
(
  'ip-002',
  'Obsidian Capital Growth',
  'Private Equity',
  2500.00,
  49999.00,
  30,
  19.20,
  'Diversified liquidity allocation across blue-chip liquidity pools and syndicated ventures.',
  'MEDIUM',
  'ACTIVE'
),
(
  'ip-003',
  'Quantum Multi-Strategy Yield',
  'Quantitative Arbitrage',
  10000.00,
  250000.00,
  60,
  38.50,
  'Algorithmic delta-neutral market-making and cross-venue latency arbitrage.',
  'HIGH',
  'ACTIVE'
),
(
  'ip-004',
  'Institutional Sovereign Vault',
  'Macro Hedge',
  50000.00,
  1000000.00,
  90,
  54.00,
  'High-net-worth tier tailored for accredited entities seeking compounded quarterly returns.',
  'LOW',
  'ACTIVE'
);

-- 8. Copy Trading Masters
INSERT INTO `copy_trading_masters` (
  `id`, `trader_name`, `strategy_name`, `win_rate`, `monthly_return`,
  `copiers_count`, `profit_share_percent`, `risk_score`, `avatar_url`
) VALUES
(
  'ctm-001',
  'Marcus Vance, CMT',
  'Institutional FX Momentum',
  89.40,
  24.50,
  1420,
  15.00,
  2,
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80'
),
(
  'ctm-002',
  'Elena Rostova',
  'Quant Delta-Neutral Macro',
  92.10,
  31.80,
  2180,
  18.00,
  3,
  'https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&w=300&q=80'
),
(
  'ctm-003',
  'Takeshi Hashimoto',
  'Tokyo Asian Session Scalping',
  86.70,
  19.40,
  985,
  12.00,
  2,
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=300&q=80'
),
(
  'ctm-004',
  'David K. Sterling',
  'Cross-Asset Hedged Arbitrage',
  94.80,
  42.00,
  3640,
  20.00,
  4,
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80'
);

-- 9. Trading Signals
INSERT INTO `trading_signals` (
  `id`, `instrument`, `type`, `direction`, `entry_price`, `stop_loss`,
  `take_profit`, `timeframe`, `status`
) VALUES
('ts-001', 'EUR/USD', 'FOREX', 'BUY', 1.08450, 1.07900, 1.09600, '4H', 'ACTIVE'),
('ts-002', 'GBP/JPY', 'FOREX', 'BUY', 194.20000, 193.10000, 196.50000, '1D', 'ACTIVE'),
('ts-003', 'US30 (Wall St 30)', 'INDICES', 'BUY', 39500.00000, 39300.00000, 39950.00000, '1H', 'ACTIVE'),
('ts-004', 'XAU/USD (Gold)', 'COMMODITY', 'BUY', 2380.50000, 2355.00000, 2440.00000, '4H', 'TARGET_HIT'),
('ts-005', 'NAS100 (Tech Index)', 'INDICES', 'SELL', 18250.00000, 18400.00000, 17950.00000, '15M', 'ACTIVE');

-- 10. Academy Courses
INSERT INTO `academy_courses` (
  `id`, `title`, `category`, `level`, `duration_mins`, `modules_count`,
  `thumbnail_url`, `description`
) VALUES
(
  'ac-001',
  'Foundations of Modern Wealth Preservation',
  'Wealth Management',
  'BEGINNER',
  45,
  6,
  'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=500&q=80',
  'Learn the core structures of fiduciary asset management, high-yield vaults, and compound interest mechanics.'
),
(
  'ac-002',
  'Institutional Forex & Liquidity Protocols',
  'Trading & Markets',
  'INTERMEDIATE',
  60,
  8,
  'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?auto=format&fit=crop&w=500&q=80',
  'Understanding order flow, institutional liquidity pools, interbank spreads, and algorithmic MT4 execution.'
),
(
  'ac-003',
  'Corporate Grant Writing & Federal Capital Procurement',
  'Grants & Capital',
  'INTERMEDIATE',
  50,
  5,
  'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=500&q=80',
  'A comprehensive step-by-step masterclass on qualifying, structuring, and applying for institutional and federal grants.'
),
(
  'ac-004',
  'Fixed Income Securities & Bond Yield Strategies',
  'Fixed Income',
  'ADVANCED',
  75,
  10,
  'https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=500&q=80',
  'Master institutional sovereign debt, interest rate hedging, corporate paper, and portfolio maturity ladders.'
);

-- 11. Sample Beneficiaries
INSERT INTO `beneficiaries` (`id`, `account_id`, `name`, `bank_name`, `account_number`, `swift_routing`, `bank_address`) VALUES
('b-001', 'acc-cust-0000-0000-0000-000000000001', 'Marcus Vance Enterprise LLC', 'Barclays Bank UK', 'GB29BARC20000012345678', 'BARCGB22', '1 Churchill Place, London E14 5HP'),
('b-002', 'acc-cust-0000-0000-0000-000000000001', 'Elena Rostova Family Trust', 'Credit Suisse Zurich', 'CH9304835012345678901', 'CRESCHZZ', 'Paradeplatz 8, 8001 Zürich, Switzerland');

-- 12. Sample Pending Deposit Queue for Admin Interception
INSERT INTO `deposits` (
  `id`, `account_id`, `amount`, `currency`, `method`, `reference_number`,
  `payer_name`, `payer_bank`, `check_number`, `proof_note`, `status`
) VALUES
('dep-001', 'acc-cust-0000-0000-0000-000000000001', 45000.0000, 'USD', 'WIRE_DEPOSIT', 'DEP-2026-9901', 'Vanguard Capital Partners', 'JPMorgan Chase NY', NULL, 'Treasury institutional clearing wire awaiting compliance signoff.', 'PENDING_APPROVAL'),
('dep-002', 'acc-cust-0000-0000-0000-000000000001', 12500.0000, 'USD', 'CHECK_DEPOSIT', 'DEP-2026-9902', 'Apex Global Logistics LLC', 'Wells Fargo Commercial', 'CHK-881920', 'Scanned check image verified. Pending executive approval.', 'PENDING_APPROVAL');

-- 13. Transactions Ledger History
INSERT INTO `transactions` (
  `id`, `account_id`, `reference_number`, `transaction_type`, `channel`,
  `amount`, `fee`, `currency`, `counterparty_name`, `counterparty_bank`,
  `counterparty_account`, `counterparty_swift_routing`, `narration`, `status`, `post_date`
) VALUES
('tx-001', 'acc-cust-0000-0000-0000-000000000001', 'TX-OTB-20261010-001', 'CREDIT', 'INTERNATIONAL_WIRE', 75000.0000, 0.0000, 'USD', 'Morgan Stanley Capital', 'Morgan Stanley NY', 'US44MSNY0099281726', 'MSNYUS33', 'Treasury Portfolio Liquidity Allocation', 'COMPLETED', DATE_SUB(NOW(), INTERVAL 5 DAY)),
('tx-002', 'acc-cust-0000-0000-0000-000000000001', 'TX-OTB-20261011-002', 'DEBIT', 'DOMESTIC_TRANSFER', 2450.0000, 15.0000, 'USD', 'Apex Executive Suites', 'Barclays London', 'GB29BARC20000099281122', 'BARCGB22', 'Corporate Office Lease Settlement', 'COMPLETED', DATE_SUB(NOW(), INTERVAL 3 DAY)),
('tx-003', 'acc-cust-0000-0000-0000-000000000001', 'TX-OTB-20261012-003', 'CREDIT', 'DEPOSIT', 5000.0000, 0.0000, 'USD', 'Vance Consulting Holdings', 'Citibank NA', 'US12CITI0029182711', 'CITIUS33', 'Retainer Advisory Fee Invoice #882', 'COMPLETED', DATE_SUB(NOW(), INTERVAL 1 DAY));

-- 14. Sample Support Ticket & Message
INSERT INTO `support_tickets` (`id`, `user_id`, `ticket_number`, `subject`, `department`, `priority`, `status`) VALUES
('t-001', 'u-cust-00000000-0000-0000-0000-000000000001', 'TCK-2026-0041', 'Treasury Multi-Currency Limit Increase Request', 'TREASURY', 'HIGH', 'OPEN');

INSERT INTO `support_messages` (`id`, `ticket_id`, `sender_id`, `sender_role`, `sender_name`, `message`, `is_read`) VALUES
('tm-001', 't-001', 'u-cust-00000000-0000-0000-0000-000000000001', 'USER', 'Alexander Vance', 'Dear Treasury Desk, we request an expansion of our daily SWIFT settlement limit to $2.5M for the upcoming quarter.', TRUE),
('tm-002', 't-001', 'u-admin-00000000-0000-0000-0000-000000000001', 'ADMIN', 'Obsidian Treasury Desk', 'Your request has been forwarded to the Executive Compliance Committee for institutional clearance. Supporting documentation will be reviewed within 24 hours.', TRUE);

SET FOREIGN_KEY_CHECKS = 1;

-- ==============================================================================
-- VERIFICATION CONFIRMATION
-- ==============================================================================
SELECT 'defaultdb database import completed successfully! All 23 tables and seed records are active.' AS Status;
