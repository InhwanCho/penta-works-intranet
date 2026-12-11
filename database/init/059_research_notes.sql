CREATE TABLE IF NOT EXISTS research_notes (
    id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
    project VARCHAR(160) NOT NULL,
    researchers VARCHAR(255) NOT NULL,
    research_date DATE NOT NULL,
    location VARCHAR(255) NOT NULL,
    activity TEXT NOT NULL,
    result TEXT NOT NULL,
    author_id BIGINT UNSIGNED NULL REFERENCES users(id),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sample_key VARCHAR(40) UNIQUE,
    INDEX (project, research_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS research_note_files (
    note_id BIGINT UNSIGNED NOT NULL REFERENCES research_notes(id),
    file_id BIGINT UNSIGNED NOT NULL REFERENCES files(id),
    PRIMARY KEY (note_id, file_id),
    UNIQUE (file_id)
) ENGINE=InnoDB;

START TRANSACTION;
INSERT INTO research_notes(project,researchers,research_date,location,activity,result,sample_key) VALUES
('예시 · MRI 코일 시험 지그','예시 연구원 A','2026-12-09','예시 시험실','모의 코일을 지그에 세 번 재장착해 고정 위치의 편차를 비교했다.','예시 측정에서 세 번째 장착 시 흔들림을 관찰했다. 다음 시험에서 고정 나사 위치를 바꿔 비교하기로 했다.','coil-jig'),
('예시 · 센서 로그 분석','예시 연구원 A, 예시 연구원 B','2026-12-10','예시 연구실','합성 로그 100행에 누락 구간 두 곳을 삽입하고 탐지 결과를 대조했다.','두 구간 중 한 곳을 탐지했다. 연속 누락을 찾는 조건을 수정해 재시험하기로 했다.','sensor-log')
ON DUPLICATE KEY UPDATE sample_key=VALUES(sample_key);
INSERT IGNORE INTO schema_migrations(version) VALUES('059_research_notes');
COMMIT;
