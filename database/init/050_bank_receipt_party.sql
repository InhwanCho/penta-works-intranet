ALTER TABLE accounting_bank_transactions
 ADD COLUMN IF NOT EXISTS receipt_party VARCHAR(200) NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES('050_bank_receipt_party');
