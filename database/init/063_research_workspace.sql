SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS research_projects (
 id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
 name VARCHAR(160) NOT NULL UNIQUE, goal TEXT NOT NULL, members VARCHAR(255) NOT NULL,
 starts DATE, ends DATE, status VARCHAR(20) NOT NULL,
 owner_id BIGINT UNSIGNED REFERENCES users(id),
 version INT NOT NULL DEFAULT 1, edited_by BIGINT UNSIGNED REFERENCES users(id),
 edited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS research_topics (
 id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
 project_id BIGINT UNSIGNED NOT NULL REFERENCES research_projects(id),
 name VARCHAR(160) NOT NULL, goal TEXT NOT NULL,
 owner_id BIGINT UNSIGNED REFERENCES users(id), UNIQUE(project_id,name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE research_notes ADD COLUMN IF NOT EXISTS topic_id BIGINT UNSIGNED REFERENCES research_topics(id),
 ADD COLUMN IF NOT EXISTS title VARCHAR(160), ADD INDEX IF NOT EXISTS by_topic(topic_id,research_date);

CREATE TABLE IF NOT EXISTS research_expenses (
 id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
 topic_id BIGINT UNSIGNED NOT NULL REFERENCES research_topics(id),
 purchased DATE NOT NULL, vendor VARCHAR(160) NOT NULL, items JSON NOT NULL, amount BIGINT NOT NULL,
 purpose TEXT NOT NULL, overseas BOOLEAN NOT NULL, deduction VARCHAR(16) NOT NULL,
 status VARCHAR(16) NOT NULL, author_id BIGINT UNSIGNED NOT NULL REFERENCES users(id),
 version INT NOT NULL DEFAULT 1, edited_by BIGINT UNSIGNED NOT NULL REFERENCES users(id),
 edited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX(purchased,topic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS research_documents (
 file_id BIGINT UNSIGNED PRIMARY KEY REFERENCES files(id),
 expense_id BIGINT UNSIGNED REFERENCES research_expenses(id),
 project_id BIGINT UNSIGNED REFERENCES research_projects(id),
 kind VARCHAR(24) NOT NULL, CHECK ((expense_id IS NULL) <> (project_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

START TRANSACTION;
INSERT IGNORE INTO research_projects(name,goal,members,status,owner_id)
 SELECT project,'','','진행 중',MIN(author_id) FROM research_notes WHERE sample_key IS NULL AND topic_id IS NULL GROUP BY project;
INSERT IGNORE INTO research_topics(project_id,name,goal,owner_id)
 SELECT DISTINCT p.id,p.name,'',p.owner_id FROM research_projects p JOIN research_notes n ON p.name=n.project WHERE n.sample_key IS NULL AND n.topic_id IS NULL;
UPDATE research_notes n JOIN research_projects p ON p.name=n.project JOIN research_topics t ON t.project_id=p.id AND t.name=p.name
 SET n.topic_id=t.id,n.title=n.project WHERE n.sample_key IS NULL AND n.topic_id IS NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES('063_research_workspace');
COMMIT;
