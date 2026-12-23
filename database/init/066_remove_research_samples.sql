START TRANSACTION;
DELETE FROM research_notes
WHERE sample_key IN ('coil-jig','sensor-log')
  AND author_id IS NULL AND topic_id IS NULL AND version=1
  AND NOT EXISTS (SELECT 1 FROM research_note_files WHERE note_id=research_notes.id)
  AND NOT EXISTS (SELECT 1 FROM research_note_editors WHERE note_id=research_notes.id)
  AND NOT EXISTS (SELECT 1 FROM research_note_history WHERE note_id=research_notes.id);
INSERT IGNORE INTO schema_migrations(version) VALUES('066_remove_research_samples');
COMMIT;
