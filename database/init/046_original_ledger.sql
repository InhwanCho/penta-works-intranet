CREATE TABLE IF NOT EXISTS accounting_original_ledger (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,
 account_name VARCHAR(30) NOT NULL,
 party_code VARCHAR(32) NOT NULL,
 counterparty VARCHAR(200) NOT NULL,
 source_row INT NOT NULL,
 entry_date DATE NOT NULL,
 description VARCHAR(1000) NOT NULL,
 kind ENUM('SALE','RECEIPT','PURCHASE','PAYMENT') NOT NULL,
 amount DECIMAL(18,0) NOT NULL,
 UNIQUE(account_name,party_code,source_row,kind),
 INDEX(entry_date,counterparty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES('046_original_ledger');
