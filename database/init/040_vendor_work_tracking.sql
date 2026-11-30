SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS accounting_vendor_work_rules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vendor_name VARCHAR(100) NOT NULL,
    memo_prefix VARCHAR(100) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    version INT NOT NULL DEFAULT 0,
    UNIQUE KEY uk_vendor_work_memo_prefix (memo_prefix)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO accounting_vendor_work_rules(id,vendor_name,memo_prefix)
VALUES (1,'무한로지스','무한로지스'),(2,'건승라이프','건승라이프'),(3,'엠티코리아','엠티코리아');

INSERT IGNORE INTO schema_migrations(version) VALUES('040_vendor_work_tracking');
