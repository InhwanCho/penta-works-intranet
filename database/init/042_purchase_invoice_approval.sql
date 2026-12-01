ALTER TABLE accounting_counterparty_ledger
 ADD COLUMN IF NOT EXISTS purchase_approval VARCHAR(26) NULL,
 ADD UNIQUE INDEX IF NOT EXISTS uk_ledger_purchase_approval (purchase_approval);
INSERT IGNORE INTO schema_migrations(version) VALUES('042_purchase_invoice_approval');
