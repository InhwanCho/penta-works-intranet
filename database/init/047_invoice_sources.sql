CREATE TABLE IF NOT EXISTS accounting_invoice_sources (
 environment VARCHAR(20) NOT NULL,
 corp_num VARCHAR(10) NOT NULL,
 approval VARCHAR(24) NOT NULL,
 document_json JSON NOT NULL,
 fetched_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY(environment,corp_num,approval)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES('047_invoice_sources');
