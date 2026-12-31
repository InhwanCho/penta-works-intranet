SET NAMES utf8mb4;
ALTER TABLE accounting_counterparty_ledger
 ADD COLUMN IF NOT EXISTS tax_type TINYINT NULL,
 ADD COLUMN IF NOT EXISTS deduction_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN IF NOT EXISTS original_purchase_id BIGINT NULL,
 ADD UNIQUE INDEX IF NOT EXISTS uq_original_purchase(original_purchase_id);
UPDATE accounting_counterparty_ledger SET tax_type=1 WHERE kind='PURCHASE' AND tax_type IS NULL AND vat<>0;
CREATE TABLE IF NOT EXISTS accounting_equipment (
 id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
 title VARCHAR(160) NOT NULL, quote DECIMAL(18,0) NULL, sale_type TINYINT NOT NULL DEFAULT 1,
 version INT NOT NULL DEFAULT 0, updated_by BIGINT UNSIGNED NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS accounting_equipment_links (
 equipment_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_equipment(id),
 direction ENUM('IN','OUT') NOT NULL, document_id BIGINT UNSIGNED NOT NULL,
 category VARCHAR(40) NOT NULL, updated_by BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY(direction,document_id), KEY(equipment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES ('078_equipment');
