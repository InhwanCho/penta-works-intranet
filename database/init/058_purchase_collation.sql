ALTER TABLE accounting_purchase_rules CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES('058_purchase_collation');
