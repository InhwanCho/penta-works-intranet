package com.pentaworks.intranet.accounting;

/** Eligibility shared by the card ledger and the research expense editor. */
public final class ResearchCards {
    private ResearchCards() {}
    public static final String AMOUNT = "COALESCE(t.billed_amount,t.net_purchase_amount,t.net_approval_amount)";
    public static final String ELIGIBLE = """
        t.removed_at IS NULL AND t.event_type <> 'CANCELLATION' AND t.currency='KRW'
        AND COALESCE(t.approval_status,'') NOT REGEXP '취소|거절'
        AND COALESCE(t.purchase_status,'') NOT REGEXP '취소|거절'
        AND NOT EXISTS (SELECT 1 FROM accounting_card_transactions x
          WHERE x.related_approval_id=t.id AND x.event_type='CANCELLATION' AND x.removed_at IS NULL)
        AND %1$s BETWEEN 1 AND 999999999999 AND MOD(%1$s,1)=0
        """.formatted(AMOUNT);
}
