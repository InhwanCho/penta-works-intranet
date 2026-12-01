ALTER TABLE accounting_bank_transactions
 ADD COLUMN IF NOT EXISTS review_invoice_id BIGINT UNSIGNED NULL REFERENCES accounting_tax_invoices(id),
 ADD UNIQUE INDEX IF NOT EXISTS uk_bank_review_invoice (review_invoice_id);
INSERT IGNORE INTO schema_migrations(version) VALUES('041_bank_review_invoice');
