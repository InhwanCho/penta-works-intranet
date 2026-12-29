SET NAMES utf8mb4;
-- Preserve old topic IDs for links, note history and expense attachments.
INSERT INTO research_topics(project_id,name,goal,owner_id)
SELECT p.id,p.name,'',p.owner_id FROM research_projects p
WHERE NOT EXISTS (SELECT 1 FROM research_topics t WHERE t.project_id=p.id AND t.name=p.name);
INSERT IGNORE INTO schema_migrations(version) VALUES ('073_project_topics');
