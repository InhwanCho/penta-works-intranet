-- Existing longer matching windows are intentional. Only raise shorter ones once.
ALTER TABLE accounting_cash_plans ALTER COLUMN match_days SET DEFAULT 10;
START TRANSACTION;
UPDATE accounting_cash_plans SET match_days=10 WHERE match_days<10;
INSERT INTO schema_migrations(version) VALUES ('070_cash_match_window');
COMMIT;
