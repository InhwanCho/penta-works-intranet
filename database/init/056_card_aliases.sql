CREATE TABLE IF NOT EXISTS accounting_card_aliases (
  alias_id BIGINT UNSIGNED PRIMARY KEY REFERENCES accounting_cards(id),
  card_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_cards(id)
);
START TRANSACTION;
-- Only the reviewed December IBK pairs. Preserve the original identifiers for future imports.
INSERT IGNORE INTO accounting_card_aliases(alias_id,card_id)
SELECT a.id,b.id FROM accounting_cards a JOIN accounting_cards b
 ON RIGHT(a.card_num_masked,4)=RIGHT(b.card_num_masked,4)
 AND LEFT(b.card_num_masked,1)=CASE LEFT(a.card_num_masked,1) WHEN 'V' THEN '4' WHEN 'M' THEN '5' WHEN 'B' THEN '9' END
WHERE a.issuer='BC' AND b.issuer='BC' AND LENGTH(a.card_num_masked)=6 AND LENGTH(b.card_num_masked)=16
 AND (a.id,b.id) IN ((15,7),(16,8),(17,14),(18,6),(19,9),(20,5),(21,4),(22,3),(23,2),(24,1),(25,12))
 AND NOT EXISTS (SELECT 1 FROM accounting_cards c WHERE c.issuer='BC' AND LENGTH(c.card_num_masked)=16 AND RIGHT(c.card_num_masked,4)=RIGHT(a.card_num_masked,4) AND c.id<>b.id);
UPDATE accounting_card_transactions t JOIN accounting_card_aliases a ON a.alias_id=t.card_id SET t.card_id=a.card_id;
UPDATE accounting_cards c JOIN accounting_card_aliases a ON c.id=a.alias_id SET c.active=FALSE;
INSERT IGNORE INTO schema_migrations(version) VALUES('056_card_aliases');
COMMIT;
