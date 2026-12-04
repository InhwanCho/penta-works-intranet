CREATE OR REPLACE VIEW accounting_kt_purchase_card_matches AS
WITH candidates AS (
 SELECT l.id invoice_id,t.id card_transaction_id,t.approval_date card_date,
        t.merchant_name card_merchant,COALESCE(t.statement_principal,t.billed_amount,t.net_purchase_amount,t.net_approval_amount) card_amount,
        COUNT(*) OVER (PARTITION BY l.id) invoice_candidates,
        COUNT(*) OVER (PARTITION BY t.id) card_candidates
 FROM accounting_counterparty_ledger l
 JOIN accounting_card_transactions t
   ON t.approval_date BETWEEN l.entry_date AND LAST_DAY(l.entry_date)
  AND t.merchant_name='KT유선상품 자동납부' AND t.currency='KRW'
  AND t.removed_at IS NULL AND t.event_type<>'CANCELLATION'
  AND t.approval_cancel_amount=0 AND COALESCE(t.purchase_cancel_amount,0)=0
 WHERE l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND l.voided=FALSE
   AND l.counterparty='주식회사 케이티' AND l.amount>0
   AND (l.amount=COALESCE(t.statement_principal,t.billed_amount,t.net_purchase_amount,t.net_approval_amount)
        OR (l.description LIKE '일반전화 %' AND l.amount=14135 AND t.statement_principal=14130))
   AND NOT EXISTS (SELECT 1 FROM accounting_card_transactions x
                   WHERE x.removed_at IS NULL AND x.event_type='CANCELLATION' AND x.card_id=t.card_id
                     AND (x.related_approval_id=t.id OR (x.approval_no=t.approval_no AND t.approval_no<>'')))
)
SELECT invoice_id,card_transaction_id,card_date,card_merchant,card_amount
FROM candidates WHERE invoice_candidates=1 AND card_candidates=1;
INSERT IGNORE INTO schema_migrations(version) VALUES('048_kt_card_matches');
