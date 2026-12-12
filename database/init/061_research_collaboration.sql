SET NAMES utf8mb4;
ALTER TABLE research_notes
    ADD COLUMN IF NOT EXISTS purpose TEXT NULL,
    ADD COLUMN IF NOT EXISTS next_step TEXT NULL,
    ADD COLUMN IF NOT EXISTS repair_id BIGINT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS version INT UNSIGNED NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS edited_by BIGINT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS edited_at DATETIME NULL,
    ADD INDEX IF NOT EXISTS note_repair (repair_id);

CREATE TABLE IF NOT EXISTS research_note_editors (
    note_id BIGINT UNSIGNED NOT NULL REFERENCES research_notes(id),
    user_id BIGINT UNSIGNED NOT NULL REFERENCES users(id),
    PRIMARY KEY (note_id,user_id)
) ENGINE=InnoDB;

-- An immutable copy of the previous revision is saved before every change.
CREATE TABLE IF NOT EXISTS research_note_history (
    note_id BIGINT UNSIGNED NOT NULL REFERENCES research_notes(id),
    version INT UNSIGNED NOT NULL,
    revision LONGTEXT NOT NULL,
    recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(note_id,version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO schema_migrations(version) VALUES('061_research_collaboration');
