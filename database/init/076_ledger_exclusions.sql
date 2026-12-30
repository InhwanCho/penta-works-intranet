ALTER TABLE accounting_original_ledger ADD COLUMN IF NOT EXISTS exclusion_reason VARCHAR(255) NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES ('076_ledger_exclusions');
