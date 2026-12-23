-- Preserve the underlying uploads, removing only links on unedited seed notes.
START TRANSACTION;
DELETE links FROM research_note_files links JOIN research_notes n ON n.id=links.note_id
WHERE n.sample_key IN ('coil-jig','sensor-log')
  AND n.author_id IS NULL AND n.topic_id IS NULL AND n.version=1
  AND NOT EXISTS (SELECT 1 FROM research_note_editors WHERE note_id=n.id)
  AND NOT EXISTS (SELECT 1 FROM research_note_history WHERE note_id=n.id);
DELETE FROM research_notes
WHERE sample_key IN ('coil-jig','sensor-log')
  AND author_id IS NULL AND topic_id IS NULL AND version=1
  AND NOT EXISTS (SELECT 1 FROM research_note_files WHERE note_id=research_notes.id)
  AND NOT EXISTS (SELECT 1 FROM research_note_editors WHERE note_id=research_notes.id)
  AND NOT EXISTS (SELECT 1 FROM research_note_history WHERE note_id=research_notes.id);
INSERT IGNORE INTO schema_migrations(version) VALUES('067_remove_attached_research_samples');
COMMIT;
