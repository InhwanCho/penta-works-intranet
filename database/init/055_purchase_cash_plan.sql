ALTER TABLE accounting_counterparty_ledger
 ADD COLUMN IF NOT EXISTS purchase_cash_plan_id BIGINT UNSIGNED NULL REFERENCES accounting_cash_plans(ledger_entry_id),
 ADD UNIQUE INDEX IF NOT EXISTS uk_purchase_cash_plan (purchase_cash_plan_id);
INSERT IGNORE INTO schema_migrations(version) VALUES('055_purchase_cash_plan');
