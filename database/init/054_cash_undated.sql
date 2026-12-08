ALTER TABLE accounting_cash_plans MODIFY original_date DATE NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES('054_cash_undated');
