CREATE TABLE IF NOT EXISTS accounting_invoice_series (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 source_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_tax_invoices(id),
 template_json JSON NOT NULL,
 issuer_json JSON NOT NULL,
 environment VARCHAR(20) NOT NULL,
 issue_day TINYINT UNSIGNED NOT NULL,
 issue_time CHAR(5) NOT NULL,
 next_date DATE NOT NULL,
 end_month DATE NULL,
 state ENUM('REVIEW','APPROVED','ACTIVE','PROCESSING','HOLD','PAUSED','ENDED') NOT NULL DEFAULT 'REVIEW',
 first_issued BOOLEAN NOT NULL DEFAULT FALSE,
 last_invoice_id BIGINT UNSIGNED NULL REFERENCES accounting_tax_invoices(id),
 message VARCHAR(500) NULL,
 updated_by BIGINT UNSIGNED NOT NULL REFERENCES users(id),
 version INT NOT NULL DEFAULT 0,
 live_source BIGINT UNSIGNED AS (IF(state='ENDED',NULL,source_id)) PERSISTENT UNIQUE,
 INDEX (state,next_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS accounting_invoice_cycles (
 series_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_invoice_series(id),
 period_start DATE NOT NULL,
 invoice_id BIGINT UNSIGNED NOT NULL UNIQUE REFERENCES accounting_tax_invoices(id),
 PRIMARY KEY (series_id,period_start)
) ENGINE=InnoDB;
INSERT IGNORE INTO schema_migrations(version) VALUES('060_recurring_invoices');
