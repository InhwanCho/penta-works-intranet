ALTER TABLE accounting_bank_transactions
 ADD COLUMN IF NOT EXISTS original_ledger_id BIGINT NULL REFERENCES accounting_original_ledger(id),
 ADD UNIQUE INDEX IF NOT EXISTS uk_bank_original_ledger(original_ledger_id);
INSERT IGNORE INTO schema_migrations(version) VALUES('049_original_ledger_bank_link');
