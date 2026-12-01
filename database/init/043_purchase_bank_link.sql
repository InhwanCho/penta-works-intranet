ALTER TABLE accounting_counterparty_ledger
 ADD COLUMN IF NOT EXISTS purchase_bank_id BIGINT UNSIGNED NULL REFERENCES accounting_bank_transactions(id),
 ADD UNIQUE INDEX IF NOT EXISTS uk_purchase_bank (purchase_bank_id);
INSERT IGNORE INTO schema_migrations(version) VALUES('043_purchase_bank_link');
