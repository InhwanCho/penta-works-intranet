SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS accounting_financing (
 bank_id BIGINT NOT NULL PRIMARY KEY,
 lender VARCHAR(100) NOT NULL,
 kind ENUM('ADVANCE','LOAN','IGNORE') NOT NULL,
 principal DECIMAL(18,0) NOT NULL, interest DECIMAL(18,0) NOT NULL,
 note VARCHAR(500) NOT NULL, prev_class VARCHAR(32) NOT NULL, prev_note VARCHAR(1000),
 managed BOOLEAN NOT NULL, created_by BIGINT NOT NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 KEY(lender,kind), CHECK(principal>=0 AND interest>=0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS accounting_financing_opening (
 lender VARCHAR(100) NOT NULL, kind ENUM('ADVANCE','LOAN') NOT NULL,
 amount DECIMAL(18,0) NOT NULL, updated_by BIGINT NOT NULL, PRIMARY KEY(lender,kind), CHECK(amount>=0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES ('077_financing');
