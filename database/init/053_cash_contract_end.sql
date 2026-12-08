ALTER TABLE accounting_cash_plans ADD COLUMN IF NOT EXISTS contract_end_date DATE NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES('053_cash_contract_end');
