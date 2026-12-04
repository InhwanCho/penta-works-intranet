-- User-requested notes for two cancelled imported plans; preserve existing memos.
-- Safe to re-run: only matching VOID rows without a cancellation reason are updated.
SET NAMES utf8mb4;
START TRANSACTION;
CREATE TEMPORARY TABLE cancelled_plan_notes AS
SELECT id, memo AS old_memo, version AS old_version,
  CASE id
    WHEN 314 THEN '취소 사유: 중복 계획 정리. 11월분 별도 완료, 12월 4일 계획 유지.'
    WHEN 412 THEN '취소 사유: 중복 계획 정리. 별도 CT 보수료 계획 유지.'
  END AS reason
FROM accounting_ledger_entries
WHERE status='VOID' AND COALESCE(memo,'') NOT LIKE '%취소 사유:%'
  AND ((id=314 AND title='대구동물병원 할부금' AND planned_date='2026-12-07' AND amount=8333333)
    OR (id=412 AND title='M&H(대천중앙)' AND planned_date='2026-12-31' AND amount=1500000))
FOR UPDATE;
UPDATE accounting_ledger_entries e JOIN cancelled_plan_notes n ON n.id=e.id
SET e.memo=CONCAT_WS('\n',NULLIF(e.memo,''),n.reason), e.version=e.version+1;
INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value)
SELECT NULL,'UPDATE','CASH_PLAN',e.id,
  JSON_OBJECT('memo',n.old_memo,'version',n.old_version),
  JSON_OBJECT('memo',e.memo,'version',e.version,'operation','User-requested cancellation reason annotation on 2026-12-04')
FROM accounting_ledger_entries e JOIN cancelled_plan_notes n ON n.id=e.id;
SELECT e.id,e.status,e.memo FROM accounting_ledger_entries e JOIN cancelled_plan_notes n ON n.id=e.id;
DROP TEMPORARY TABLE cancelled_plan_notes;
COMMIT;
