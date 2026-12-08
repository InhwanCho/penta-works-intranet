CREATE TABLE IF NOT EXISTS accounting_invoice_email_history (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 invoice_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_tax_invoices(id),
 invoice_version INT NOT NULL,
 recipient VARCHAR(100) NOT NULL,
 requested_by BIGINT UNSIGNED NOT NULL REFERENCES users(id),
 requested_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 result ENUM('PENDING','ACCEPTED','FAILED','UNKNOWN') NOT NULL DEFAULT 'PENDING',
 provider_code INT NULL,
 UNIQUE KEY uk_invoice_email_attempt(invoice_id,invoice_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES('052_invoice_email_history');
