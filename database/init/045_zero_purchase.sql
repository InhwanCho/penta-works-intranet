ALTER TABLE accounting_counterparty_ledger DROP CONSTRAINT IF EXISTS chk_ledger_signed_amount,
 ADD CONSTRAINT chk_ledger_signed_amount CHECK ((amount>0 AND vat BETWEEN 0 AND amount) OR (kind='PURCHASE' AND purchase_approval IS NOT NULL AND amount<=0 AND vat BETWEEN amount AND 0));
INSERT IGNORE INTO schema_migrations(version) VALUES('045_zero_purchase');
