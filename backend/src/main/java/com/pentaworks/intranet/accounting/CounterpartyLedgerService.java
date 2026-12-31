package com.pentaworks.intranet.accounting;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CounterpartyLedgerService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    public CounterpartyLedgerService(JdbcTemplate jdbc,ObjectMapper mapper){this.jdbc=jdbc;this.mapper=mapper;}
    public record Input(LocalDate date,String counterparty,String kind,String description,BigDecimal amount,BigDecimal vat,boolean deductible,int version) {}
    public boolean ready(){return jdbc.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version='025_counterparty_ledger'",Integer.class)==1;}
    void requireReady(){if(!ready())throw new IllegalArgumentException("거래처 원장 DB 업데이트가 필요합니다.");}
    public Object list(int year,int quarter){
        requireReady();if(year<2000 || year>2100 || quarter<1 || quarter>4)throw new IllegalArgumentException("연도와 분기를 확인해주세요.");
        LocalDate from=LocalDate.of(year,(quarter-1)*3+1,1),to=from.plusMonths(3);
        var rows=manualRows(from,to);
        var opening=jdbc.queryForList("SELECT counterparty,SUM(CASE WHEN kind='SALE' THEN amount WHEN kind='RECEIPT' THEN -amount ELSE 0 END) receivable,SUM(CASE WHEN kind='PURCHASE' THEN amount WHEN kind='PAYMENT' THEN -amount ELSE 0 END) payable FROM accounting_counterparty_ledger WHERE voided=FALSE AND entry_date<? GROUP BY counterparty",from);
        var parties=jdbc.queryForList("SELECT DISTINCT counterparty FROM accounting_counterparty_ledger WHERE voided=FALSE ORDER BY counterparty",String.class);
        return Map.of("rows",rows,"opening",opening,"parties",parties,"from",from.toString(),"to",to.minusDays(1).toString(),
            "recommendations", recommendInvoices(rows,from,to));
    }
    @Transactional(readOnly=true)
    public Object fromPlans(int year,int quarter) {
        if(year<2000 || year>2100 || quarter<1 || quarter>4) throw new IllegalArgumentException("연도와 분기를 확인해주세요.");
        LocalDate from=LocalDate.of(year,(quarter-1)*3+1,1),to=from.plusMonths(3);
        var documentRows=planRows(from,to);
        boolean original=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM accounting_original_ledger)",Boolean.class);
        LocalDate cutoff=original?LocalDate.of(2026,12,1):LocalDate.of(1900,1,1);
        var rows=new ArrayList<Map<String,Object>>();
        if(original) rows.addAll(jdbc.queryForList("""
            WITH candidates AS (
                SELECT o.id row_id,i.id invoice_id,i.status invoice_status,i.nts_state,
                       COUNT(*) OVER(PARTITION BY o.id) row_count_matches,
                       COUNT(*) OVER(PARTITION BY i.id) invoice_matches
                FROM accounting_original_ledger o JOIN accounting_tax_invoices i
                  ON o.entry_date=i.write_date AND o.amount=i.total_amount
                 AND CASE WHEN i.customer_name='참잘함한방병원' THEN
                       (o.counterparty LIKE '참잘함한방(수원%' AND JSON_VALUE(i.document_json,'$.customer.addr') LIKE '%수원시%')
                       OR (o.counterparty='참잘함한방(강동)' AND JSON_VALUE(i.document_json,'$.customer.addr') LIKE '%강동구%')
                     ELSE REPLACE(REPLACE(i.customer_name,' ',''),'(주)','주식회사')=REPLACE(REPLACE(o.counterparty,' ',''),'(주)','주식회사') END
                WHERE o.exclusion_reason IS NULL AND o.kind='SALE' AND i.status='ISSUED' AND i.nts_state='4'
                  AND i.environment<>'test' AND i.deleted_at IS NULL
            )
            SELECT -o.id id,DATE_FORMAT(o.entry_date,'%Y-%m-%d') date,o.counterparty,o.description,o.kind,o.amount,0 vat,
                   o.account_name source_account,orig.id purchase_id,orig.purchase_approval,orig.tax_type,orig.purchase_bank_id,c.invoice_id,c.invoice_status,c.nts_state
            FROM accounting_original_ledger o LEFT JOIN candidates c
              ON c.row_id=o.id AND c.row_count_matches=1 AND c.invoice_matches=1
            LEFT JOIN accounting_counterparty_ledger orig ON orig.original_purchase_id=o.id AND NOT orig.voided AND o.kind='PURCHASE'
            WHERE o.exclusion_reason IS NULL AND o.entry_date>=? AND o.entry_date<? ORDER BY o.entry_date,o.id
            """,from,to));
        documentRows.stream().filter(r->!LocalDate.parse(r.get("date").toString()).isBefore(cutoff)).forEach(rows::add);
        var opening=jdbc.queryForList(PLAN_ENTRIES+"""
            SELECT counterparty,SUM(CASE kind WHEN 'SALE' THEN amount WHEN 'RECEIPT' THEN -amount ELSE 0 END) receivable,
                   SUM(CASE kind WHEN 'PURCHASE' THEN amount WHEN 'PAYMENT' THEN -amount ELSE 0 END) payable
            FROM (SELECT counterparty,kind,amount FROM entries WHERE entry_date>=? AND entry_date<?
                  UNION ALL SELECT counterparty,kind,amount FROM accounting_original_ledger WHERE exclusion_reason IS NULL AND entry_date<?) balances
            GROUP BY counterparty HAVING receivable<>0 OR payable<>0
            """,cutoff,from,from);
        var directory=new PartyDirectory(jdbc);
        directory.normalize(rows);
        directory.normalize(opening);
        var consolidated=new LinkedHashMap<String,Map<String,Object>>();
        for(var row:opening){
            var base=consolidated.putIfAbsent((String)row.get("counterparty"),row);
            if(base!=null)for(String key:List.of("receivable","payable"))
                base.put(key,((BigDecimal)base.get(key)).add((BigDecimal)row.get(key)));
        }
        opening=new ArrayList<>(consolidated.values());
        var parties=new TreeSet<String>();
        for(var row:rows) parties.add((String)row.get("counterparty"));
        for(var row:opening) parties.add((String)row.get("counterparty"));
        return Map.of("rows",rows,"documentRows",documentRows,"opening",opening,"parties",parties,"from",from.toString(),"to",to.minusDays(1).toString(),
            "recommendations", recommendInvoices(planInvoiceCandidates(from.isBefore(cutoff)?cutoff:from,to),from,to));
    }
    public Object balances() {
        LocalDate cutoff=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM accounting_original_ledger)",Boolean.class)
            ? LocalDate.of(2026,12,1) : LocalDate.of(1900,1,1);
        LocalDate today=LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        var rows=jdbc.queryForList(PLAN_ENTRIES+"""
            SELECT DATE_FORMAT(entry_date,'%Y-%m-%d') date,counterparty,kind,description,amount,
                   NULL doc_id,NULL due,NULL business_no
            FROM accounting_original_ledger WHERE exclusion_reason IS NULL AND entry_date<?
            UNION ALL
            SELECT DATE_FORMAT(r.entry_date,'%Y-%m-%d'),r.counterparty,r.kind,r.description,r.amount,
                   CASE WHEN r.kind='PURCHASE' THEN r.id ELSE r.invoice_id END,
                   DATE_FORMAT(e.planned_date,'%Y-%m-%d'),i.customer_business_no
            FROM entries r LEFT JOIN accounting_tax_invoices i ON i.id=r.invoice_id AND r.kind IN ('SALE','RECEIPT')
            LEFT JOIN accounting_counterparty_ledger l ON r.kind='PURCHASE' AND l.id=r.id
            LEFT JOIN accounting_ledger_entries e ON e.id=IF(r.kind='PURCHASE',l.purchase_cash_plan_id,IF(r.kind='SALE',r.id,NULL)) AND e.status<>'VOID'
            WHERE r.entry_date BETWEEN ? AND ?
            ORDER BY date
            """,cutoff,cutoff,today);
        new PartyDirectory(jdbc).normalize(rows);
        return Map.of("rows",rows,"notes",jdbc.queryForList("SELECT party,direction,memo FROM accounting_balance_notes"));
    }
    public void note(String party,String direction,String memo,long user) {
        if(party.isBlank() || !Set.of("IN","OUT").contains(direction) || memo.length()>2000)
            throw new IllegalArgumentException("거래처와 메모를 확인해주세요.");
        jdbc.update("INSERT INTO accounting_balance_notes VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE memo=VALUES(memo),updated_by=VALUES(updated_by)",party,direction,memo,user);
    }

    private static final String PLAN_SOURCE="""
            WITH eligible_plans AS (
                SELECT e.id,e.title,e.direction,e.amount,e.planned_date,p.invoice_id,p.category_name,
                       COALESCE(NULLIF(TRIM(p.counterparty_name),''),'거래처 미지정') counterparty,
                       (p.certainty='CONFIRMED' OR p.execution_confirmed OR COALESCE(invoice.environment,'')='hometax' OR EXISTS (
                           SELECT 1 FROM accounting_payment_allocations a WHERE a.ledger_entry_id=e.id AND a.status='CONFIRMED')) in_ledger
                FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id
                LEFT JOIN accounting_tax_invoices invoice ON invoice.id=p.invoice_id
                WHERE e.status<>'VOID' AND p.card_issuer IS NULL
                  AND CONCAT(p.category_name,' ',e.title) NOT REGEXP '급여|상여|퇴직금|4대보험|사대보험|차입금|대출|예수금|내부이체|계좌간이체|카드대금|법인세|원천세|부가세 납부|부가세 환급'
            )
            """;
    // Keep these aliases aligned with the invoice recommendation rules below.
    private static String ledgerPartyKey(String name,String address) {
        String key="LOWER(REGEXP_REPLACE("+name+", '[[:space:]]+', ''))";
        return """
            CASE %1$s
                WHEN '백산의료재단(k마디)' THEN '백산의료재단'
                WHEN '의료법인삼환의료재단대천중앙병원' THEN '대천중앙병원'
                WHEN '으랏차정형외과의원' THEN '으랏차정형외과'
                WHEN '참잘함한방병원' THEN CASE
                    WHEN %2$s REGEXP '^(경기도[[:space:]]+)?수원시([[:space:]]|$)' THEN '참잘함한방(수원)'
                    WHEN %2$s REGEXP '^서울(특별시|시)?[[:space:]]+강동구([[:space:]]|$)' THEN '참잘함한방(강동)'
                    ELSE %1$s END
                ELSE %1$s END
            """.formatted(key,address);
    }

    private static final String PLAN_ENTRIES=PLAN_SOURCE+"""
            , invoices AS (
                SELECT i.id,i.write_date,i.customer_name,i.total_amount,i.tax_amount,i.original_id,
                       COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(i.document_json,'$.items[0].name')),''),'세금계산서') description,
                       %s party_key
                FROM accounting_tax_invoices i
                WHERE i.status='ISSUED' AND i.nts_state='4' AND i.environment<>'test' AND i.deleted_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger l WHERE l.invoice_id=i.id AND l.voided=FALSE)
            ), plan_matches AS (
                SELECT p.id plan_id,i.id invoice_id,
                       COUNT(*) OVER (PARTITION BY p.id) invoice_count,
                       COUNT(*) OVER (PARTITION BY i.id) plan_count
                FROM eligible_plans p JOIN invoices i
                  ON i.original_id IS NULL AND p.invoice_id IS NULL AND p.direction='IN' AND COALESCE(p.category_name,'')<>'원장 잔액 정산'
                  AND p.amount=i.total_amount AND EXTRACT(YEAR_MONTH FROM p.planned_date)=EXTRACT(YEAR_MONTH FROM i.write_date)
                  AND i.party_key=%s
                WHERE NOT EXISTS (SELECT 1 FROM eligible_plans linked WHERE linked.invoice_id=i.id)
                  AND NOT EXISTS (SELECT 1 FROM accounting_bank_transactions b WHERE b.review_invoice_id=i.id)
            ), plans AS (
                SELECT p.*,COALESCE(p.invoice_id,m.invoice_id) document_id
                FROM eligible_plans p LEFT JOIN plan_matches m ON m.plan_id=p.id AND m.invoice_count=1 AND m.plan_count=1
                WHERE p.in_ledger OR m.invoice_id IS NOT NULL OR EXISTS (SELECT 1 FROM invoices i WHERE i.id=p.invoice_id)
            ), standalone_invoices AS (
                SELECT i.* FROM invoices i
                WHERE NOT EXISTS (SELECT 1 FROM plans p WHERE p.document_id=i.id)
            ), receipt_matches AS (
                SELECT b.id bank_id,i.id invoice_id,
                       COUNT(*) OVER (PARTITION BY b.id) invoice_count,
                       COUNT(*) OVER (PARTITION BY i.id) receipt_count
                FROM accounting_bank_transactions b JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id
                JOIN standalone_invoices i
                  ON i.original_id IS NULL AND i.total_amount=b.deposit_amount AND b.deposit_amount>0
                  AND EXTRACT(YEAR_MONTH FROM b.trans_at)=EXTRACT(YEAR_MONTH FROM i.write_date)
                  AND i.party_key IN (%s,%s)
                WHERE b.reviewed_without_plan=TRUE AND b.receipt_party IS NULL AND b.review_invoice_id IS NULL AND b.reviewed_by IS NOT NULL
                  AND b.classification<>'INTERNAL_TRANSFER' AND ba.currency='KRW'
                  AND NOT EXISTS (SELECT 1 FROM accounting_bank_transactions linked WHERE linked.review_invoice_id=i.id)
                  AND NOT EXISTS (SELECT 1 FROM accounting_tax_invoices c WHERE c.original_id=i.id AND c.status='ISSUED' AND c.deleted_at IS NULL)
            ), standalone_receipts AS (
                SELECT b.id,b.trans_at,b.deposit_amount,b.review_invoice_id invoice_id
                FROM accounting_bank_transactions b
                WHERE b.reviewed_without_plan=TRUE AND b.review_invoice_id IS NOT NULL
                UNION ALL
                SELECT b.id,b.trans_at,b.deposit_amount,m.invoice_id
                FROM receipt_matches m JOIN accounting_bank_transactions b ON b.id=m.bank_id
                WHERE m.invoice_count=1 AND m.receipt_count=1
            ), original_purchase_parties AS (
                SELECT %s party_key,MIN(counterparty) counterparty
                FROM accounting_original_ledger WHERE exclusion_reason IS NULL AND kind='PURCHASE'
                GROUP BY party_key HAVING COUNT(DISTINCT counterparty)=1
            ), entries AS (
                SELECT p.id,COALESCE(i.write_date,p.planned_date) entry_date,p.counterparty,p.title description,
                       'SALE' kind,COALESCE(i.total_amount,p.amount) amount,
                       COALESCE(i.tax_amount,0) vat,p.document_id invoice_id
                FROM plans p LEFT JOIN invoices i ON i.id=p.document_id WHERE p.direction='IN' AND COALESCE(p.category_name,'')<>'원장 잔액 정산'
                  AND (i.id IS NOT NULL OR (p.document_id IS NULL AND EXISTS(
                    SELECT 1 FROM accounting_payment_allocations actual WHERE actual.ledger_entry_id=p.id AND actual.status='CONFIRMED')))
                UNION ALL
                SELECT l.id,l.entry_date,COALESCE(o.counterparty,l.counterparty),l.description,'PURCHASE',l.amount,l.vat,NULL
                FROM accounting_counterparty_ledger l
                LEFT JOIN original_purchase_parties o ON o.party_key=%s
                WHERE l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND l.voided=FALSE
                UNION ALL
                SELECT -i.id,i.write_date,i.customer_name,i.description,'SALE',i.total_amount,i.tax_amount,i.id
                FROM standalone_invoices i
                UNION ALL
                SELECT a.id,DATE(a.settled_at),p.counterparty,p.title,
                       'RECEIPT',a.allocated_amount,0,p.document_id
                FROM plans p JOIN accounting_payment_allocations a ON a.ledger_entry_id=p.id AND a.status='CONFIRMED'
                WHERE p.direction='IN'
                UNION ALL
                SELECT a.id,DATE(a.settled_at),COALESCE(o.counterparty,l.counterparty,p.counterparty),p.title,'PAYMENT',a.allocated_amount,0,l.id
                FROM plans p JOIN accounting_payment_allocations a ON a.ledger_entry_id=p.id AND a.status='CONFIRMED'
                LEFT JOIN accounting_counterparty_ledger l ON l.purchase_cash_plan_id=p.id AND NOT l.voided
                LEFT JOIN original_purchase_parties o ON o.party_key=REPLACE(REPLACE(REGEXP_REPLACE(l.counterparty,'[[:space:]]+',''),'(주)',''),'주식회사','')
                WHERE p.direction='OUT' AND (p.category_name='원장 잔액 정산' OR l.id IS NOT NULL)
                  AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger paid WHERE paid.purchase_bank_id=a.bank_transaction_id AND NOT paid.voided)
                  AND NOT EXISTS (SELECT 1 FROM accounting_bank_transactions paid WHERE paid.id=a.bank_transaction_id AND paid.original_ledger_id IS NOT NULL)
                UNION ALL
                SELECT -b.id,DATE(b.trans_at),COALESCE(o.counterparty,l.counterparty),b.description,'PAYMENT',b.withdraw_amount,0,l.id
                FROM accounting_counterparty_ledger l JOIN accounting_bank_transactions b ON b.id=l.purchase_bank_id
                LEFT JOIN original_purchase_parties o ON o.party_key=%s
                WHERE l.voided=FALSE AND l.kind='PURCHASE'
                UNION ALL
                SELECT -b.id,DATE(b.trans_at),o.counterparty,o.description,'PAYMENT',b.withdraw_amount,0,NULL
                FROM accounting_bank_transactions b JOIN accounting_original_ledger o ON o.id=b.original_ledger_id
                WHERE o.exclusion_reason IS NULL AND o.kind='PURCHASE'
                UNION ALL
                SELECT -b.id,DATE(b.trans_at),b.receipt_party,b.description,'RECEIPT',b.deposit_amount,0,NULL
                FROM accounting_bank_transactions b
                WHERE b.reviewed_without_plan=TRUE AND b.receipt_party IS NOT NULL AND b.review_invoice_id IS NULL
                UNION ALL
                SELECT -b.id,DATE(b.trans_at),i.customer_name,i.description,'RECEIPT',b.deposit_amount,0,i.id
                FROM standalone_receipts b JOIN standalone_invoices i ON i.id=b.invoice_id
            )
            """.formatted(ledgerPartyKey("i.customer_name","JSON_UNQUOTE(JSON_EXTRACT(i.document_json,'$.customer.addr'))"),
                ledgerPartyKey("p.counterparty","''"),ledgerPartyKey("b.description","''"),
                ledgerPartyKey("b.counterparty_text","''"), purchasePartyKey("counterparty"),
                purchasePartyKey("l.counterparty"), purchasePartyKey("l.counterparty"));

    private static String purchasePartyKey(String name) {
        return "REPLACE(REPLACE(REGEXP_REPLACE(" + name + ", '[[:space:]]+', ''), '(주)', ''), '주식회사', '')";
    }

    private static final String PURCHASE_BANK_FROM="""
        FROM accounting_counterparty_ledger l JOIN accounting_bank_transactions b ON b.withdraw_amount=l.amount
        JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id AND ba.currency='KRW'
        WHERE l.id=? AND l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND l.voided=FALSE
          AND b.original_ledger_id IS NULL
          AND b.classification NOT IN ('INTERNAL_TRANSFER','CARD_PAYMENT','FINANCING')
          AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger used WHERE used.purchase_bank_id=b.id AND used.id<>l.id)
        """;
    public Object purchaseInvoices(java.time.YearMonth month){
        return jdbc.queryForList("""
            SELECT l.id,DATE_FORMAT(l.entry_date,'%Y-%m-%d') date,l.counterparty,l.description,l.amount,l.vat,l.tax_type,l.deductible,l.deduction_reviewed,l.original_purchase_id,
                   l.purchase_approval,l.purchase_bank_id,
                   DATE_FORMAT(b.trans_at,'%Y-%m-%d %H:%i') bank_date,b.withdraw_amount bank_amount,
                   b.description bank_description,ba.alias bank_account_name,ba.account_num_masked bank_account_masked,
                   (SELECT SUM(pa.allocated_amount) FROM accounting_payment_allocations pa
                    WHERE pa.ledger_entry_id=l.purchase_cash_plan_id AND pa.status='CONFIRMED') plan_paid,
                   c.card_transaction_id,DATE_FORMAT(c.card_date,'%Y-%m-%d') card_date,c.card_merchant,c.card_amount
            FROM accounting_counterparty_ledger l
            LEFT JOIN accounting_kt_purchase_card_matches c ON c.invoice_id=l.id AND l.purchase_bank_id IS NULL
            LEFT JOIN accounting_bank_transactions b ON b.id=l.purchase_bank_id
            LEFT JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id
            WHERE l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND l.voided=FALSE
              AND l.entry_date>=? AND l.entry_date<? ORDER BY l.entry_date DESC,l.id DESC
            """,month.atDay(1),month.plusMonths(1).atDay(1));
    }
    public Map<String,Object> purchaseInvoice(long id){
        var rows=jdbc.queryForList("""
            SELECT l.id,DATE_FORMAT(l.entry_date,'%Y-%m-%d') date,l.counterparty,l.kind,l.description,
                   l.amount,l.vat,l.deductible,l.tax_type,l.deduction_reviewed,l.original_purchase_id,l.purchase_approval,l.purchase_bank_id,l.version,
                   DATE_FORMAT(b.trans_at,'%Y-%m-%d %H:%i') bank_date,b.description bank_description,
                   b.withdraw_amount bank_amount,ba.alias bank_account_name,ba.account_num_masked bank_account_masked,
                   (SELECT SUM(pa.allocated_amount) FROM accounting_payment_allocations pa
                    WHERE pa.ledger_entry_id=l.purchase_cash_plan_id AND pa.status='CONFIRMED') plan_paid,
                   c.card_transaction_id,DATE_FORMAT(c.card_date,'%Y-%m-%d') card_date,c.card_merchant,c.card_amount
            FROM accounting_counterparty_ledger l
            LEFT JOIN accounting_kt_purchase_card_matches c ON c.invoice_id=l.id AND l.purchase_bank_id IS NULL
            LEFT JOIN accounting_bank_transactions b ON b.id=l.purchase_bank_id
            LEFT JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id
            WHERE l.id=? AND l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND l.voided=FALSE
            """,id);
        if(rows.isEmpty())throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND,"매입 세금계산서를 찾을 수 없습니다.");
        return rows.get(0);
    }
    public Object purchaseCandidates(long id){
        return jdbc.queryForList("SELECT b.id,DATE_FORMAT(b.trans_at,'%Y-%m-%d') date,b.description,b.withdraw_amount amount "+PURCHASE_BANK_FROM+" ORDER BY ABS(DATEDIFF(b.trans_at,l.entry_date)),b.id",id);
    }

    private static final String PURCHASE_PLAN_COLUMNS = """
        e.id,e.title,p.counterparty_name,e.amount,e.status,
        DATE_FORMAT(e.planned_date,'%Y-%m-%d') planned_date,
        DATE_FORMAT(p.original_date,'%Y-%m-%d') original_date,
        a.alias account_name
        """;
    private static final String PURCHASE_PLAN_FROM = """
        FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id
        LEFT JOIN accounting_bank_accounts a ON a.id=e.planned_bank_account_id
        """;

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void configurePurchase(long id,Long plan,Long previous,boolean repeat,boolean adjust,long user) {
        linkPurchasePlan(id,plan,previous,user);
        jdbc.update("UPDATE accounting_counterparty_ledger SET skip_plan_match=? WHERE id=?",plan==null,id);
        jdbc.update("DELETE FROM accounting_purchase_rules WHERE source_id=?",id);
        if(repeat && plan!=null) {
            int saved=jdbc.update("""
                INSERT INTO accounting_purchase_rules
                SELECT l.id,l.counterparty,TRIM(SUBSTRING_INDEX(l.description,' · ',1)),e.title,e.planned_bank_account_id,
                    PERIOD_DIFF(EXTRACT(YEAR_MONTH FROM COALESCE(p.original_date,e.planned_date)),EXTRACT(YEAR_MONTH FROM l.entry_date)),
                    ?,l.entry_date,?
                FROM accounting_counterparty_ledger l JOIN accounting_ledger_entries e ON e.id=l.purchase_cash_plan_id
                JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id
                WHERE l.id=? AND e.planned_date IS NOT NULL AND e.planned_bank_account_id IS NOT NULL
                """,adjust,user,id);
            if(saved!=1) throw new IllegalArgumentException("반복 연결은 출금일과 계좌가 있는 계획을 선택해주세요.");
        }
    }

    @org.springframework.scheduling.annotation.Scheduled(initialDelay=45000,fixedDelay=300000)
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void matchPurchases() {
        jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='057_finance_followup' FOR UPDATE");
        // A confirmed bank allocation takes precedence over a date or merchant guess.
        var matches=jdbc.queryForList("""
            WITH candidates AS (
              SELECT l.id invoice,e.id plan,l.updated_by actor,
                COUNT(*) OVER(PARTITION BY l.id) ni,COUNT(*) OVER(PARTITION BY e.id) np
              FROM accounting_counterparty_ledger l
              JOIN accounting_payment_allocations a ON a.bank_transaction_id=l.purchase_bank_id AND a.status='CONFIRMED'
              JOIN accounting_ledger_entries e ON e.id=a.ledger_entry_id
              JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id
              WHERE NOT l.voided AND NOT l.skip_plan_match AND l.purchase_approval IS NOT NULL AND l.purchase_cash_plan_id IS NULL
                AND l.amount=a.allocated_amount AND l.amount=e.amount AND e.direction='OUT' AND e.status<>'VOID' AND p.card_issuer IS NULL
                AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger used WHERE used.purchase_cash_plan_id=e.id)
            ) SELECT * FROM candidates WHERE ni=1 AND np=1
            """);
        for(var match:matches) linkPurchasePlan(numberOf(match,"invoice"),numberOf(match,"plan"),null,numberOf(match,"actor"));
        var candidates=jdbc.queryForList("""
            WITH candidates AS (
              SELECT l.id invoice,e.id plan,COALESCE(r.user_id,l.updated_by) actor,l.amount,e.amount old_amount,
                     COUNT(*) OVER(PARTITION BY l.id) ni,COUNT(*) OVER(PARTITION BY e.id) np
              FROM accounting_counterparty_ledger l
              LEFT JOIN accounting_purchase_rules r ON r.party=l.counterparty AND r.item=TRIM(SUBSTRING_INDEX(l.description,' · ',1))
              JOIN accounting_ledger_entries e ON e.direction='OUT' AND e.status='PLANNED'
              JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id
              WHERE l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL AND NOT l.voided AND NOT l.skip_plan_match
                AND l.purchase_cash_plan_id IS NULL AND l.purchase_bank_id IS NULL AND l.amount>0 AND l.counterparty NOT REGEXP '^(S|에스)[[:space:]]*신경'
                AND l.counterparty NOT LIKE '%%케이티%%' AND p.card_issuer IS NULL AND NOT p.execution_reviewed AND NOT p.execution_confirmed
                AND e.planned_date IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger used WHERE used.purchase_cash_plan_id=e.id)
                AND NOT EXISTS(SELECT 1 FROM accounting_payment_allocations a WHERE a.ledger_entry_id=e.id AND a.status='CONFIRMED')
                AND ((r.source_id IS NOT NULL AND l.entry_date>LAST_DAY(r.start_date) AND e.title=r.title AND e.planned_bank_account_id=r.account_id
                    AND PERIOD_DIFF(EXTRACT(YEAR_MONTH FROM COALESCE(p.original_date,e.planned_date)),EXTRACT(YEAR_MONTH FROM l.entry_date))=r.month_offset
                    AND (e.amount=l.amount OR (r.adjust_amount AND p.certainty='ESTIMATED')))
                  OR (r.source_id IS NULL AND e.amount=l.amount AND %s=%s AND CHAR_LENGTH(%s)>=2
                    AND EXTRACT(YEAR_MONTH FROM COALESCE(p.original_date,e.planned_date))=EXTRACT(YEAR_MONTH FROM l.entry_date)
                    AND NOT EXISTS(SELECT 1 FROM accounting_cash_plans other JOIN accounting_ledger_entries oe ON oe.id=other.ledger_entry_id
                      WHERE oe.id<>e.id AND oe.status<>'VOID' AND oe.direction='OUT' AND oe.amount=l.amount
                      AND other.counterparty_name=p.counterparty_name AND ABS(PERIOD_DIFF(EXTRACT(YEAR_MONTH FROM other.original_date),EXTRACT(YEAR_MONTH FROM l.entry_date)))<=1)))
            ) SELECT * FROM candidates WHERE ni=1 AND np=1
            """.formatted(purchasePartyKey("l.counterparty"),purchasePartyKey("p.counterparty_name"),purchasePartyKey("l.counterparty")));
        for(var row:candidates) {
            long plan=numberOf(row,"plan"),user=numberOf(row,"actor");
            long invoice=numberOf(row,"invoice");
            if(jdbc.queryForList("SELECT id FROM accounting_counterparty_ledger WHERE id=? AND amount=? AND NOT skip_plan_match AND purchase_bank_id IS NULL AND purchase_cash_plan_id IS NULL FOR UPDATE",invoice,row.get("amount")).isEmpty()) continue;
            if(jdbc.queryForList("""
                SELECT e.id FROM accounting_ledger_entries e JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id
                WHERE e.id=? AND e.status='PLANNED' AND e.amount=? AND NOT p.execution_reviewed AND NOT p.execution_confirmed
                AND (e.amount=? OR p.certainty='ESTIMATED')
                AND NOT EXISTS(SELECT 1 FROM accounting_payment_allocations a WHERE a.ledger_entry_id=e.id AND a.status='CONFIRMED') FOR UPDATE
                """,plan,row.get("old_amount"),row.get("amount")).isEmpty()) continue;
            linkPurchasePlan(invoice,plan,null,user);
            if(((BigDecimal)row.get("amount")).compareTo((BigDecimal)row.get("old_amount"))!=0) {
                jdbc.update("UPDATE accounting_ledger_entries SET amount=?,version=version+1,updated_by=? WHERE id=?",row.get("amount"),user,plan);
                audit(invoice,user,Map.of("planAmount",row.get("old_amount")),Map.of("planAmount",row.get("amount")));
            }
        }
    }

    private static long numberOf(Map<String,Object> row,String key) { return ((Number)row.get(key)).longValue(); }
    public Object purchasePlans(long id,String search) {
        var invoice = purchaseInvoice(id);
        var linked = jdbc.queryForList("SELECT "+PURCHASE_PLAN_COLUMNS+PURCHASE_PLAN_FROM+"""
            JOIN accounting_counterparty_ledger l ON l.purchase_cash_plan_id=e.id WHERE l.id=?
            """,id);
        LocalDate written = LocalDate.parse((String) invoice.get("date"));
        LocalDate month = written.withDayOfMonth(1);
        var candidates = jdbc.queryForList("""
            WITH eligible AS (
                SELECT %s,
                       (%s=%s OR (CHAR_LENGTH(%s)>=2 AND LOCATE(%s,%s)>0)) party_match,
                       e.amount=l.amount amount_match
                %s
                JOIN accounting_counterparty_ledger l ON l.id=?
                WHERE e.direction='OUT' AND e.status<>'VOID' AND p.card_issuer IS NULL
                  AND l.amount>0
                  AND (e.planned_date IS NULL OR COALESCE(p.original_date,e.planned_date)>=?
                       AND COALESCE(p.original_date,e.planned_date)<?)
                  AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger used WHERE used.purchase_cash_plan_id=e.id)
            )
            SELECT * FROM eligible
            WHERE (?='' AND (party_match OR amount_match))
               OR (?<>'' AND LOCATE(?,%s)>0)
            ORDER BY party_match DESC,
                     COALESCE(original_date,planned_date)>=? AND COALESCE(original_date,planned_date)<? DESC,
                     amount_match DESC,ABS(DATEDIFF(COALESCE(original_date,planned_date),?)),id
            LIMIT 30
            """.formatted(PURCHASE_PLAN_COLUMNS,purchasePartyKey("l.counterparty"),
                purchasePartyKey("p.counterparty_name"),purchasePartyKey("l.counterparty"),
                purchasePartyKey("l.counterparty"),purchasePartyKey("e.title"),PURCHASE_PLAN_FROM,
                purchasePartyKey("CONCAT_WS(' ',title,counterparty_name,account_name)")),
            id,month.minusMonths(1),month.plusMonths(2),search.strip(),search.strip(),
            search.replaceAll("\\s+",""),month,month.plusMonths(1),written);
        var result = new LinkedHashMap<String,Object>();
        result.put("rule",jdbc.queryForList("SELECT month_offset,adjust_amount FROM accounting_purchase_rules WHERE source_id=?",id).stream().findFirst().orElse(null));
        result.put("linked",linked.isEmpty()?null:linked.get(0));
        result.put("candidates",candidates);
        return result;
    }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void createPurchasePlan(long id,CashPlanService.PlanInput input,long user,CashPlanService cash) {
        if(!"OUT".equals(input.direction()) || input.months()!=1 || input.quarterEnd()
            || input.cardIssuer()!=null || input.amount()==null)
            throw new IllegalArgumentException("매입 계산서는 금액이 있는 일회성 출금 계획으로 등록해주세요.");
        var invoice = lockPurchasePlanTarget(id);
        if(invoice.get("purchase_cash_plan_id")!=null)
            throw new IllegalArgumentException("이미 연결된 출금 계획이 있습니다.");
        if(((BigDecimal) invoice.get("amount")).signum()<=0)
            throw new IllegalArgumentException("양수 매입 세금계산서만 출금 계획을 등록할 수 있습니다.");
        var ids = (List<?>) cash.create(input,user).get("ids");
        if(ids.size()!=1) throw new IllegalArgumentException("새 출금 계획으로 다시 등록해주세요.");
        linkPurchasePlan(id,((Number) ids.get(0)).longValue(),null,user);
    }

    private Map<String,Object> lockPurchasePlanTarget(long id) {
        var rows = jdbc.queryForList("""
            SELECT purchase_cash_plan_id,amount FROM accounting_counterparty_ledger
            WHERE id=? AND kind='PURCHASE' AND purchase_approval IS NOT NULL AND NOT voided FOR UPDATE
            """,id);
        if(rows.isEmpty()) throw new IllegalArgumentException("매입 세금계산서를 찾을 수 없습니다.");
        return rows.get(0);
    }

    @Transactional
    public void linkPurchasePlan(long id,Long planId,Long previousId,long user) {
        var invoice = lockPurchasePlanTarget(id);
        var current = (Number) invoice.get("purchase_cash_plan_id");
        Long currentId = current==null?null:current.longValue();
        if(!Objects.equals(currentId,previousId))
            throw new IllegalArgumentException("계획 연결이 변경되었습니다. 다시 조회해주세요.");
        if(Objects.equals(currentId,planId)) return;
        if(planId!=null && (((BigDecimal) invoice.get("amount")).signum()<=0
            || jdbc.queryForList("""
                SELECT p.ledger_entry_id FROM accounting_cash_plans p
                JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id
                WHERE e.id=? AND e.direction='OUT' AND e.status<>'VOID' AND p.card_issuer IS NULL FOR UPDATE
                """,planId).isEmpty()))
            throw new IllegalArgumentException("연결할 수 있는 출금 계획을 선택해주세요.");
        try {
            jdbc.update("UPDATE accounting_counterparty_ledger SET purchase_cash_plan_id=?,updated_by=?,version=version+1 WHERE id=?",planId,user,id);
        } catch(org.springframework.dao.DuplicateKeyException ex) {
            throw new IllegalArgumentException("다른 매입 세금계산서에 연결된 계획입니다.",ex);
        }
        audit(id,user,Collections.singletonMap("purchase_cash_plan_id",currentId),
            Collections.singletonMap("purchase_cash_plan_id",planId));
    }
    @Transactional
    public void linkPurchase(long id,Long bank,Long previous,long user){
        if(bank!=null && jdbc.queryForList("SELECT b.id "+PURCHASE_BANK_FROM+" AND b.id=? FOR UPDATE",id,bank).isEmpty())
            throw new IllegalArgumentException("연결 가능한 출금을 선택해주세요.");
        if(jdbc.update("UPDATE accounting_counterparty_ledger SET purchase_bank_id=?,updated_by=?,version=version+1 WHERE id=? AND purchase_bank_id <=> ? AND voided=FALSE AND kind='PURCHASE' AND purchase_approval IS NOT NULL",bank,user,id,previous)!=1)
            throw new IllegalArgumentException("연결 상태가 변경되었습니다. 다시 조회해주세요.");
    }

    private List<Map<String,Object>> manualRows(LocalDate from,LocalDate to) {
        return jdbc.queryForList("SELECT l.id,DATE_FORMAT(entry_date,'%Y-%m-%d') date,counterparty,kind,description,amount,vat,deductible,l.purchase_approval,l.purchase_bank_id,l.version,l.invoice_id,i.status invoice_status,i.nts_state,i.deleted_at IS NOT NULL invoice_deleted FROM accounting_counterparty_ledger l LEFT JOIN accounting_tax_invoices i ON i.id=l.invoice_id WHERE voided=FALSE AND entry_date>=? AND entry_date<? ORDER BY entry_date,l.id",from,to);
    }

    private List<Map<String,Object>> planRows(LocalDate from,LocalDate to) {
        return jdbc.queryForList(PLAN_ENTRIES+"""
            SELECT e.id,DATE_FORMAT(e.entry_date,'%Y-%m-%d') date,e.counterparty,e.description,e.kind,e.amount,e.vat,
                   IF(e.kind='SALE',e.invoice_id,NULL) invoice_id,i.customer_business_no business_no,i.status invoice_status,i.nts_state,i.deleted_at IS NOT NULL invoice_deleted,
                   COALESCE(l.deductible,0) deductible,l.deduction_reviewed,IF(e.kind='SALE',JSON_VALUE(i.document_json,'$.taxType'),l.tax_type) tax_type,l.purchase_approval,l.purchase_bank_id,
                   EXISTS (SELECT 1 FROM eligible_plans p WHERE p.id=e.id AND p.invoice_id=e.invoice_id AND e.kind='SALE') invoice_link_saved
            FROM entries e LEFT JOIN accounting_tax_invoices i ON i.id=e.invoice_id AND e.kind='SALE'
            LEFT JOIN accounting_counterparty_ledger l ON e.kind='PURCHASE' AND l.id=e.id
            WHERE e.entry_date>=? AND e.entry_date<?
            ORDER BY e.entry_date,e.kind IN ('RECEIPT','PAYMENT'),e.id
            """,from,to);
    }

    private List<Map<String,Object>> planInvoiceCandidates(LocalDate from,LocalDate to) {
        return jdbc.queryForList(PLAN_SOURCE+"""
            SELECT id,DATE_FORMAT(planned_date,'%Y-%m-%d') date,counterparty,title description,
                   'SALE' kind,amount,invoice_id,in_ledger
            FROM eligible_plans WHERE direction='IN' AND planned_date>=? AND planned_date<?
            ORDER BY planned_date,id
            """,from,to);
    }

    static String partyKey(String name,String address) {
        String normalized=name.replaceAll("\\s+","").toLowerCase(Locale.ROOT);
        return switch(normalized) {
            case "백산의료재단(k마디)" -> "백산의료재단";
            case "의료법인삼환의료재단대천중앙병원" -> "대천중앙병원";
            case "으랏차정형외과의원" -> "으랏차정형외과";
            case "참잘함한방병원" -> {
                String region=Objects.requireNonNullElse(address,"").trim();
                if(region.matches("^(경기도\\s+)?수원시(?:\\s+.*)?$")) yield "참잘함한방(수원)";
                if(region.matches("^서울(?:특별시|시)?\\s+강동구(?:\\s+.*)?$")) yield "참잘함한방(강동)";
                yield normalized;
            }
            default -> normalized;
        };
    }

    private record MatchKey(String month,String party,BigDecimal amount) {
        static MatchKey from(Map<String,Object> row) {
            return new MatchKey(row.get("date").toString().substring(0,7),
                partyKey((String)row.get("counterparty"),(String)row.get("address")),
                new BigDecimal(row.get("amount").toString()).stripTrailingZeros());
        }
    }

    public record InvoiceRecommendation(long id,String name,String address,BigDecimal amount) {}
    public record Recommendation(long rowId,String date,String counterparty,String description,
                                 boolean awaitingReceipt,InvoiceRecommendation invoice) {}

    private List<Recommendation> recommendInvoices(List<Map<String,Object>> rows,LocalDate from,LocalDate to) {
        var sales=new LinkedHashMap<MatchKey,List<Map<String,Object>>>();
        for(var row:rows) {
            if("SALE".equals(row.get("kind")) && row.get("invoice_id")==null && !"거래처 미지정".equals(row.get("counterparty")))
                sales.computeIfAbsent(MatchKey.from(row),k->new ArrayList<>()).add(row);
        }
        if(sales.isEmpty()) return List.of();
        var invoices=jdbc.queryForList("""
            SELECT i.id,i.write_date date,i.customer_name counterparty,i.total_amount amount,
                   JSON_UNQUOTE(JSON_EXTRACT(i.document_json,'$.customer.addr')) address
            FROM accounting_tax_invoices i
            WHERE i.write_date>=? AND i.write_date<? AND i.status='ISSUED' AND i.nts_state='4' AND i.environment<>'test'
              AND i.deleted_at IS NULL AND i.original_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM accounting_tax_invoices c WHERE c.original_id=i.id AND c.status='ISSUED')
              AND NOT EXISTS (SELECT 1 FROM accounting_cash_plans p WHERE p.invoice_id=i.id)
              AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger l WHERE l.invoice_id=i.id AND l.voided=FALSE)
              AND NOT EXISTS (SELECT 1 FROM accounting_bank_transactions b WHERE b.review_invoice_id=i.id)
            """,from,to);
        var matches=new HashMap<MatchKey,List<InvoiceRecommendation>>();
        for(var invoice:invoices) {
            var recommendation=new InvoiceRecommendation(((Number)invoice.get("id")).longValue(),
                (String)invoice.get("counterparty"),(String)invoice.get("address"),(BigDecimal)invoice.get("amount"));
            matches.computeIfAbsent(MatchKey.from(invoice),k->new ArrayList<>()).add(recommendation);
        }
        var recommendations=new ArrayList<Recommendation>();
        sales.forEach((key,candidates)->{
            var documents=matches.get(key);
            if(candidates.size()!=1 || documents==null || documents.size()!=1) return;
            var row=candidates.get(0);
            Object inLedger=row.get("in_ledger");
            boolean awaitingReceipt=Boolean.FALSE.equals(inLedger) || (inLedger instanceof Number n && n.intValue()==0);
            recommendations.add(new Recommendation(((Number)row.get("id")).longValue(),(String)row.get("date"),
                (String)row.get("counterparty"),(String)row.get("description"),awaitingReceipt,documents.get(0)));
        });
        return recommendations;
    }

    public record RecommendedLink(long rowId,long invoiceId) {}
    public record InvoiceBatch(int year,int quarter,boolean plans,List<RecommendedLink> links) {}

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Map<String,Integer> linkRecommendedInvoices(InvoiceBatch batch,long user) {
        if(batch.year()<2000 || batch.year()>2100 || batch.quarter()<1 || batch.quarter()>4)
            throw new IllegalArgumentException("연도와 분기를 확인해주세요.");
        if(batch.links()==null || batch.links().isEmpty() ||
            batch.links().stream().anyMatch(link->link==null || link.rowId()<=0 || link.invoiceId()<=0) ||
            batch.links().stream().map(RecommendedLink::rowId).distinct().count()!=batch.links().size() ||
            batch.links().stream().map(RecommendedLink::invoiceId).distinct().count()!=batch.links().size())
            throw new IllegalArgumentException("연결할 추천 문서를 확인해주세요.");
        if(!batch.plans()) requireReady();

        // Lock documents before ledger rows, as in the individual linking flow.
        for(long invoiceId:batch.links().stream().map(RecommendedLink::invoiceId).sorted().toList()) {
            if(jdbc.queryForList("SELECT id FROM accounting_tax_invoices WHERE id=? FOR UPDATE",Long.class,invoiceId).isEmpty())
                throw staleRecommendation();
        }
        String lockRow=batch.plans()
            ? "SELECT e.id FROM accounting_ledger_entries e JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id WHERE e.id=? FOR UPDATE"
            : "SELECT id FROM accounting_counterparty_ledger WHERE id=? FOR UPDATE";
        for(var link:batch.links().stream().sorted(Comparator.comparingLong(RecommendedLink::rowId)).toList()) {
            if(jdbc.queryForList(lockRow,Long.class,link.rowId()).isEmpty()) throw staleRecommendation();
        }

        LocalDate from=LocalDate.of(batch.year(),(batch.quarter()-1)*3+1,1),to=from.plusMonths(3);
        var rows=batch.plans()?planInvoiceCandidates(from,to):manualRows(from,to);
        var expected=new HashMap<Long,Long>();
        for(var recommendation:recommendInvoices(rows,from,to)) {
            expected.put(recommendation.rowId(),recommendation.invoice().id());
        }
        for(var link:batch.links()) {
            if(!Objects.equals(expected.get(link.rowId()),link.invoiceId())) throw staleRecommendation();
        }
        for(var link:batch.links()) linkInvoice(link.rowId(),batch.plans(),link.invoiceId(),null,user);
        return Map.of("linked",batch.links().size());
    }

    int linkHistoricalPlans(Map<Long,LocalDate> documents,long user) {
        int linked=0;
        var starts=new TreeSet<LocalDate>();
        for(LocalDate date:documents.values()) starts.add(LocalDate.of(date.getYear(),(date.getMonthValue()-1)/3*3+1,1));
        for(LocalDate from:starts) {
            var to=from.plusMonths(3);
            var recommendations=recommendInvoices(planInvoiceCandidates(from,to),from,to).stream()
                .filter(item->documents.containsKey(item.invoice().id()))
                .map(item->new RecommendedLink(item.rowId(),item.invoice().id())).toList();
            if(!recommendations.isEmpty()) {
                linkRecommendedInvoices(new InvoiceBatch(from.getYear(),(from.getMonthValue()-1)/3+1,true,recommendations),user);
                linked+=recommendations.size();
            }
        }
        return linked;
    }

    private static IllegalArgumentException staleRecommendation() {
        return new IllegalArgumentException("추천 문서가 변경되었습니다. 목록을 새로고침한 뒤 다시 연결해주세요.");
    }

    @Transactional
    public void linkInvoice(long id,boolean plans,Long invoice,Long previous,long user) {
        if(invoice!=null && jdbc.queryForList("SELECT id FROM accounting_tax_invoices WHERE id=? AND status='ISSUED' AND deleted_at IS NULL AND environment<>'test' FOR UPDATE",Long.class,invoice).isEmpty())
            throw new IllegalArgumentException("운영 환경에서 발급한 세금계산서를 선택해주세요.");
        if(invoice!=null && jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE review_invoice_id=?",Integer.class,invoice)>0)
            throw new IllegalArgumentException("계획 없는 입금에 연결된 세금계산서입니다.");
        if(invoice!=null && (!jdbc.queryForList("SELECT ledger_entry_id FROM accounting_cash_plans WHERE invoice_id=? AND NOT (? AND ledger_entry_id=?)",invoice,plans,id).isEmpty()
              || !jdbc.queryForList("SELECT id FROM accounting_counterparty_ledger WHERE invoice_id=? AND NOT voided AND NOT (? AND id=?)",invoice,plans?0:1,id).isEmpty()))
            throw new IllegalArgumentException("이미 연결된 계산서입니다.");
        String update=plans
            ? "UPDATE accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id SET p.invoice_id=? WHERE e.id=? AND e.direction='IN' AND e.status<>'VOID' AND p.invoice_id <=> ?"
            : "UPDATE accounting_counterparty_ledger SET invoice_id=?,version=version+1 WHERE id=? AND kind='SALE' AND voided=FALSE AND invoice_id <=> ?";
        if(jdbc.update(update,invoice,id,previous)!=1) throw new IllegalArgumentException("원장 연결 상태가 변경되었습니다. 새로고침해주세요.");
        jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE',?,?,JSON_OBJECT('invoiceId',?),JSON_OBJECT('invoiceId',?))",
            user,plans?"CASH_PLAN":"COUNTERPARTY_LEDGER",id,previous,invoice);
    }
    static void validate(Input p){
        if(p.date()==null || p.date().getYear()<2000 || p.date().getYear()>2100 || p.counterparty()==null || p.counterparty().isBlank() || p.counterparty().length()>200 || p.description()==null || p.description().isBlank() || p.description().length()>500 || !Set.of("SALE","PURCHASE","RECEIPT","PAYMENT").contains(Objects.requireNonNullElse(p.kind(),"")))throw new IllegalArgumentException("일자·거래처·구분·적요를 확인해주세요.");
        CashPlanService.positive(p.amount());
        if(p.vat()==null || p.vat().signum()<0 || p.vat().stripTrailingZeros().scale()>0 || p.vat().compareTo(p.amount())>0)throw new IllegalArgumentException("부가세는 합계금액 이하의 0원 이상 정수여야 합니다.");
        if(Set.of("RECEIPT","PAYMENT").contains(p.kind()) && p.vat().signum()!=0)throw new IllegalArgumentException("수금·지급에는 부가세를 입력할 수 없습니다.");
        if(p.deductible() && !"PURCHASE".equals(p.kind()))throw new IllegalArgumentException("매입에만 공제 여부를 지정할 수 있습니다.");
    }
    @Transactional public Object save(Long id,Input p,long user){
        requireReady();validate(p);
        jdbc.queryForMap("SELECT id FROM users WHERE id=? FOR UPDATE",user);
        Object old=null;
        if(id!=null){old=jdbc.queryForMap("SELECT * FROM accounting_counterparty_ledger WHERE id=? FOR UPDATE",id);if(((Map<?,?>)old).get("purchase_approval")!=null)throw new IllegalArgumentException("매입 증빙은 상세 화면에서 공제 여부만 변경할 수 있습니다.");if(jdbc.queryForObject("SELECT COUNT(*) FROM accounting_counterparty_ledger WHERE id=? AND version=? AND voided=FALSE",Integer.class,id,p.version())!=1)throw new IllegalArgumentException("다른 변경사항이 있습니다. 새로고침해주세요.");}
        if(id==null){jdbc.update("INSERT INTO accounting_counterparty_ledger(entry_date,counterparty,kind,description,amount,vat,deductible,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?)",p.date(),p.counterparty().trim(),p.kind(),p.description().trim(),p.amount(),p.vat(),p.deductible(),user,user);id=jdbc.queryForObject("SELECT LAST_INSERT_ID()",Long.class);}
        else jdbc.update("UPDATE accounting_counterparty_ledger SET entry_date=?,counterparty=?,kind=?,description=?,amount=?,vat=?,deductible=?,version=version+1,updated_by=? WHERE id=?",p.date(),p.counterparty().trim(),p.kind(),p.description().trim(),p.amount(),p.vat(),p.deductible(),user,id);
        audit(id,user,old,p);return Map.of("id",id);
    }
    @Transactional public void cancel(long id,int version,long user){requireReady();var old=jdbc.queryForMap("SELECT * FROM accounting_counterparty_ledger WHERE id=? FOR UPDATE",id);if(jdbc.update("UPDATE accounting_counterparty_ledger SET voided=TRUE,version=version+1,updated_by=? WHERE id=? AND version=? AND voided=FALSE AND purchase_approval IS NULL",user,id,version)!=1)throw new IllegalArgumentException("다른 변경사항이 있습니다. 새로고침해주세요.");audit(id,user,old,Map.of("voided",true));}
    private void audit(long id,long user,Object old,Object value){try{jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE','COUNTERPARTY_LEDGER',?,?,?)",user,id,old==null?null:mapper.writeValueAsString(old),mapper.writeValueAsString(value));}catch(Exception e){throw new IllegalStateException(e);}}
}
