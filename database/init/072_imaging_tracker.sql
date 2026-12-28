CREATE TABLE IF NOT EXISTS imaging_tracker_state (
    id TINYINT UNSIGNED PRIMARY KEY,
    checkpoint JSON NOT NULL,
    summary JSON NOT NULL,
    updated_kst DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO schema_migrations(version) VALUES ('072_imaging_tracker');
