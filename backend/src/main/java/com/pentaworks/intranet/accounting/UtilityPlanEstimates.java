package com.pentaworks.intranet.accounting;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class UtilityPlanEstimates {
    private final JdbcTemplate jdbc;

    public UtilityPlanEstimates(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Match the billing month even when the actual payment falls in the next month.
    @Scheduled(cron="0 */10 * * * *", zone="Asia/Seoul")
    public void refresh() {
        jdbc.update("""
            UPDATE accounting_ledger_entries e
            JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id
            JOIN (
                SELECT target.id,
                    COALESCE(
                        (SELECT MAX(l.amount) FROM accounting_counterparty_ledger l
                         WHERE target.generation_key LIKE 'ultra:power:%'
                           AND l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND NOT l.voided
                           AND REPLACE(l.counterparty,' ','')='한국울트라주식회사'
                           AND l.description LIKE '전기요금%'
                           AND EXTRACT(YEAR_MONTH FROM l.entry_date)=EXTRACT(YEAR_MONTH FROM tp.original_date)
                         HAVING COUNT(*)=1 AND MAX(l.amount)>0),
                        (SELECT SUM(a.allocated_amount)
                         FROM accounting_ledger_entries previous_entry
                         JOIN accounting_cash_plans pp ON pp.ledger_entry_id=previous_entry.id
                         JOIN accounting_payment_allocations a ON a.ledger_entry_id=previous_entry.id AND a.status='CONFIRMED'
                         WHERE previous_entry.status<>'VOID' AND pp.execution_confirmed
                           AND SUBSTRING_INDEX(previous_entry.generation_key,':',2)=SUBSTRING_INDEX(target.generation_key,':',2)
                           AND pp.original_date<tp.original_date
                         GROUP BY pp.original_date HAVING SUM(a.allocated_amount)>0
                         ORDER BY pp.original_date DESC LIMIT 1)
                    ) estimate
                FROM accounting_ledger_entries target
                JOIN accounting_cash_plans tp ON tp.ledger_entry_id=target.id
                WHERE target.generation_key LIKE 'ultra:power:%' OR target.generation_key LIKE 'ultra:fund:%'
            ) rates ON rates.id=e.id
            SET e.amount=rates.estimate,e.version=e.version+1
            WHERE e.status='PLANNED' AND p.certainty='ESTIMATED' AND NOT p.execution_reviewed
              AND NOT p.execution_confirmed AND rates.estimate>0 AND e.amount<>rates.estimate
              AND NOT EXISTS (SELECT 1 FROM accounting_payment_allocations a
                              WHERE a.ledger_entry_id=e.id AND a.status='CONFIRMED')
            """);
    }
}
