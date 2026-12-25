ALTER TABLE research_expenses
    ADD COLUMN IF NOT EXISTS card_transaction_id BIGINT UNSIGNED NULL,
    ADD UNIQUE INDEX IF NOT EXISTS uq_research_card (card_transaction_id),
    ADD CONSTRAINT fk_research_card FOREIGN KEY IF NOT EXISTS (card_transaction_id)
        REFERENCES accounting_card_transactions(id);
INSERT IGNORE INTO schema_migrations(version) VALUES ('071_research_card_link');
