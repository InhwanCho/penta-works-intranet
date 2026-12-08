ALTER TABLE accounting_tax_invoices ADD COLUMN IF NOT EXISTS scheduled_time CHAR(5) NOT NULL DEFAULT '02:00';
INSERT IGNORE INTO schema_migrations(version) VALUES('051_invoice_schedule_time');
