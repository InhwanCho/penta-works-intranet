SET NAMES utf8mb4;
START TRANSACTION;
UPDATE mri_auctions
SET result_label='낙찰', price_label='낙찰가', amount=83000000,
    events=JSON_REPLACE(events,'$[0]',JSON_OBJECT('date','2026.12.23','status','낙찰','note','83,000,000원 · 유효 입찰 2건'))
WHERE item_no='2026-1200-069874' AND result_label IS NULL AND JSON_VALUE(events,'$[0].status')='마감';

UPDATE mri_auctions
SET events=JSON_ARRAY_INSERT(events,
    '$[3]', JSON_OBJECT('date','2026.10.14','status','유찰','note','2차 · 최저 67,500,000원'),
    '$[2]', JSON_OBJECT('date','2026.10.27','status','유찰','note','3차 · 최저 60,000,000원'))
WHERE item_no='2026-0800-042365' AND JSON_LENGTH(events)=4 AND JSON_VALUE(events,'$[1].no')='202610-37297-00';

INSERT INTO schema_migrations(version) VALUES('065_mri_results');
COMMIT;
