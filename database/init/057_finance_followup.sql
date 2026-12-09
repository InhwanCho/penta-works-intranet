ALTER TABLE accounting_counterparty_ledger ADD COLUMN IF NOT EXISTS skip_plan_match BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS accounting_purchase_rules (
 source_id BIGINT UNSIGNED PRIMARY KEY,
 party VARCHAR(200) NOT NULL, item TEXT NOT NULL, title VARCHAR(255) NOT NULL,
 account_id BIGINT UNSIGNED NOT NULL, month_offset INT NOT NULL, adjust_amount BOOLEAN NOT NULL,
 start_date DATE NOT NULL, user_id BIGINT UNSIGNED NOT NULL
);
CREATE TABLE IF NOT EXISTS accounting_balance_notes (
 party VARCHAR(200) NOT NULL, direction VARCHAR(3) NOT NULL, memo TEXT NOT NULL,
 updated_by BIGINT UNSIGNED NOT NULL, PRIMARY KEY(party,direction)
);
INSERT IGNORE INTO schema_migrations(version) VALUES('057_finance_followup');
