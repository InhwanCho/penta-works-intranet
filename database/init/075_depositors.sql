ALTER TABLE accounting_party_aliases MODIFY role ENUM('NAME','BANK','HINT','DEPOSITOR') NOT NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES ('075_depositors');
