ALTER TABLE accounting_invoice_series
    ADD COLUMN IF NOT EXISTS previous_business_day BOOLEAN NOT NULL DEFAULT FALSE;
INSERT IGNORE INTO schema_migrations(version) VALUES('062_recurring_business_day');
