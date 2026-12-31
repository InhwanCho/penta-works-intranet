CREATE TABLE IF NOT EXISTS research_statement_rules (
 expense_id BIGINT UNSIGNED PRIMARY KEY REFERENCES research_expenses(id),
 issuer VARCHAR(16), merchant_pattern VARCHAR(100), expected_usd DECIMAL(14,2),
 allow_missing_fx BOOLEAN NOT NULL DEFAULT FALSE,
 disabled BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations(version) VALUES ('079_research_statement');
