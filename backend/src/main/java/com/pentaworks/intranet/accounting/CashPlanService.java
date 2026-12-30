package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

@Service
public class CashPlanService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    public CashPlanService(JdbcTemplate jdbc,ObjectMapper mapper) { this.jdbc=jdbc; this.mapper=mapper; }
    public record PlanInput(String title,String direction,BigDecimal amount,LocalDate plannedDate,Long accountId,
        String counterparty,String category,String certainty,String memo,int months,boolean monthEnd,
        String cardIssuer,LocalDate billingMonth,int version,String requestKey,boolean previousBusinessDay,boolean nextBusinessDay,boolean quarterEnd,boolean datePending) {
        public PlanInput(String title,String direction,BigDecimal amount,LocalDate plannedDate,Long accountId,
            String counterparty,String category,String certainty,String memo,int months,boolean monthEnd,
            String cardIssuer,LocalDate billingMonth,int version,String requestKey) {
            this(title,direction,amount,plannedDate,accountId,counterparty,category,certainty,memo,months,monthEnd,
                cardIssuer,billingMonth,version,requestKey,false,false,false,false);
        }
    }
    public boolean ready() { return jdbc.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version='029_bank_review'",Integer.class)==1; }
    private void requireReady() { if(!ready()) throw new IllegalArgumentException("자금계획 DB 업데이트가 필요합니다. 서버 관리자에게 문의해주세요."); }
    private static final String SETTLED = """
        COALESCE((SELECT SUM(allocation.allocated_amount) FROM accounting_payment_allocations allocation
        WHERE allocation.ledger_entry_id=e.id AND allocation.status='CONFIRMED'),0)
        """;
    private static final String SELECT = """
        SELECT e.id,e.entry_group_key,e.title,e.direction,e.amount,e.planned_date,e.planned_bank_account_id account_id,
        e.memo,e.status,e.version,p.invoice_id,
        (SELECT l.id FROM accounting_counterparty_ledger l WHERE l.purchase_cash_plan_id=e.id AND NOT l.voided LIMIT 1) purchase_id,p.original_date,p.contract_end_date,p.original_amount,p.counterparty_name,p.category_name,p.certainty,
        p.card_issuer,p.billing_month,p.execution_confirmed,p.execution_reviewed,p.match_keywords,p.match_days,p.review_note,p.reviewed_at,p.reviewed_by,a.alias account_name,%s settled,CASE WHEN p.execution_confirmed THEN 0 ELSE GREATEST(0,e.amount-%s) END remaining
        FROM accounting_ledger_entries e JOIN accounting_cash_plans p ON e.id=p.ledger_entry_id
        LEFT JOIN accounting_bank_accounts a ON a.id=e.planned_bank_account_id
        """.formatted(SETTLED,SETTLED);
    private static final String OPEN = "e.status<>'VOID' AND p.execution_confirmed=FALSE";
    private static final String PLAN_ORDER = " ORDER BY e.planned_date,e.id";
    private static final int EARLIER_PAGE_SIZE = 50;

    public Map<String,Object> workspace(LocalDate from,LocalDate to) {
        return workspace(from,to,false);
    }
    public Map<String,Object> workspace(LocalDate from,LocalDate to,boolean plansOnly) {
        return workspace(from,to,plansOnly,"full");
    }
    public Map<String,Object> workspace(LocalDate from,LocalDate to,boolean plansOnly,String view) {
        return workspace(from,to,plansOnly,view,true);
    }
    public Map<String,Object> workspace(LocalDate from,LocalDate to,boolean plansOnly,String view,boolean includeEarlier) {
        requireReady(); dates(from,to);
        if(!Set.of("full","overview","calendar","daily","plans","bills").contains(view))
            throw new IllegalArgumentException("조회 화면을 확인해주세요.");
        String range = "e.planned_date BETWEEN ? AND ?";
        if(includeEarlier) range = "("+range+" OR (e.planned_date<? AND "+OPEN+"))";
        String card = view.equals("bills") ? " AND p.card_issuer IS NOT NULL" : "";
        Object[] params = includeEarlier ? new Object[]{from,to,from} : new Object[]{from,to};
        var plans=jdbc.queryForList(SELECT+"WHERE "+range+card+PLAN_ORDER,params);
        if(plansOnly || view.equals("plans") || view.equals("bills")) {
            var accounts=jdbc.queryForList("SELECT id,alias,bank_name,bank_code,account_num_masked FROM accounting_bank_accounts WHERE active=TRUE AND currency='KRW' ORDER BY id");
            return Map.of("plans",clean(plans),"accounts",clean(accounts),"days",List.of(),"balances",List.of());
        }
        var accounts=(view.equals("full") || view.equals("overview")) ? jdbc.queryForList("SELECT a.id,a.alias,a.bank_name,a.bank_code,a.account_num_masked,a.last_sync_at,a.last_sync_error,CASE WHEN t.id IS NULL THEN a.opening_balance ELSE t.balance_after END balance,CASE WHEN t.id IS NULL THEN a.opening_balance_at ELSE t.trans_at END balance_at FROM accounting_bank_accounts a LEFT JOIN accounting_bank_transactions t ON t.id=(SELECT t2.id FROM accounting_bank_transactions t2 WHERE t2.bank_account_id=a.id ORDER BY t2.trans_at DESC,t2.id DESC LIMIT 1) WHERE a.active=TRUE AND a.currency='KRW' ORDER BY a.id") : jdbc.queryForList("SELECT id,alias,bank_name,bank_code,account_num_masked FROM accounting_bank_accounts WHERE active=TRUE AND currency='KRW' ORDER BY id");
        var days=jdbc.queryForList("SELECT DATE(trans_at) date,bank_account_id account_id,SUM(CASE WHEN classification<>'INTERNAL_TRANSFER' THEN deposit_amount ELSE 0 END) income,SUM(CASE WHEN classification<>'INTERNAL_TRANSFER' THEN withdraw_amount ELSE transfer_fee END) expense,SUM(CASE WHEN classification='INTERNAL_TRANSFER' THEN deposit_amount-withdraw_amount+transfer_fee ELSE 0 END) transfer FROM accounting_bank_transactions WHERE trans_at>=? AND trans_at<? GROUP BY DATE(trans_at),bank_account_id ORDER BY date",from,to.plusDays(1));
        var balances=jdbc.queryForList("""
            WITH RECURSIVE dates AS (
                SELECT CAST(? AS DATE) day UNION ALL
                SELECT day+INTERVAL 1 DAY FROM dates WHERE day<CAST(? AS DATE)
            )
            SELECT dates.day date,a.id account_id,
                   CASE WHEN t.id IS NOT NULL THEN t.balance_after
                        WHEN a.opening_balance_at<dates.day+INTERVAL 1 DAY THEN a.opening_balance END balance,
                   CASE WHEN t.id IS NOT NULL THEN t.trans_at
                        WHEN a.opening_balance_at<dates.day+INTERVAL 1 DAY THEN a.opening_balance_at END balance_at
            FROM dates CROSS JOIN accounting_bank_accounts a
            LEFT JOIN accounting_bank_transactions t ON t.id=(
                SELECT t2.id FROM accounting_bank_transactions t2
                WHERE t2.bank_account_id=a.id AND t2.trans_at<dates.day+INTERVAL 1 DAY
                ORDER BY t2.trans_at DESC,t2.id DESC LIMIT 1
            )
            WHERE a.active=TRUE AND a.currency='KRW' ORDER BY dates.day,a.id
            """,from,to);
        LocalDate today=LocalDate.now(ZoneId.of("Asia/Seoul"));
        boolean calendar=view.equals("overview") || view.equals("calendar");
        var forecastCarry=calendar && from.isAfter(today) ? jdbc.queryForList("""
            SELECT e.planned_bank_account_id account_id,p.card_issuer,
                   SUM(CASE WHEN e.direction='IN' THEN 1 ELSE -1 END * GREATEST(0,e.amount-%s)) net
            FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id
            WHERE %s AND e.planned_date>=? AND e.planned_date<?
            GROUP BY e.planned_bank_account_id,p.card_issuer
            """.formatted(SETTLED,OPEN),today,from) : List.<Map<String,Object>>of();
        return Map.of("plans",clean(plans),"accounts",clean(accounts),"days",clean(days),"balances",clean(balances),
            "forecastCarry",clean(forecastCarry));
    }
    public Object forecast() {
        LocalDate today=LocalDate.now(ZoneId.of("Asia/Seoul"));
        var accounts=workspace(today,today,false,"overview",false).get("accounts");
        var plans=jdbc.queryForList(SELECT+"WHERE "+OPEN+
            " AND (e.planned_date IS NULL OR e.planned_date<=?)"+PLAN_ORDER,today.plusYears(1));
        return Map.of("accounts",accounts,"plans",clean(plans));
    }

    public List<Map<String,Object>> undatedPlans() {
        requireReady();
        return clean(jdbc.queryForList(SELECT+"WHERE e.planned_date IS NULL AND "+OPEN+" ORDER BY e.id DESC"));
    }
    public Map<String,Object> earlierPlans(LocalDate before,boolean billsOnly,LocalDate afterDate,Long afterId) {
        requireReady();
        if ((afterDate==null)!=(afterId==null) || (afterDate!=null && (!afterDate.isBefore(before) || afterId<=0))) {
            throw new IllegalArgumentException("이전 계획 조회 범위를 확인해주세요.");
        }
        String card = billsOnly ? " AND p.card_issuer IS NOT NULL" : "";
        String cursor = afterDate==null ? "" : " AND (e.planned_date>? OR (e.planned_date=? AND e.id>?))";
        Object[] params = afterDate==null ? new Object[]{before,EARLIER_PAGE_SIZE+1}
            : new Object[]{before,afterDate,afterDate,afterId,EARLIER_PAGE_SIZE+1};
        var rows = jdbc.queryForList(SELECT+"WHERE e.planned_date<? AND "+OPEN+card+cursor+PLAN_ORDER+" LIMIT ?",params);
        boolean hasMore = rows.size()>EARLIER_PAGE_SIZE;
        return Map.of("plans",clean(hasMore ? rows.subList(0,EARLIER_PAGE_SIZE) : rows),"hasMore",hasMore);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Map<String,Object> createBatch(List<PlanInput> plans,long user) {
        if(plans==null || plans.isEmpty() || plans.size()>60)throw new IllegalArgumentException("계획을 1~60건 입력해주세요.");
        if(plans.stream().anyMatch(p -> p!=null && p.cardIssuer()!=null))
            jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE");
        Set<String> keys=new HashSet<>();
        int count=0;
        for(int i=0;i<plans.size();i++){
            var plan=plans.get(i);
            try {
                if(plan==null || !keys.add(plan.requestKey()))
                    throw new IllegalArgumentException("같은 계획을 두 번 등록할 수 없습니다.");
                if(plan.months()>200-count)throw new IllegalArgumentException("한 번에 최대 200회차까지 생성할 수 있습니다.");
                create(plan,user);
                count+=plan.months();
            } catch(IllegalArgumentException e) {
                throw new IllegalArgumentException((i+1)+"번째 계획: "+e.getMessage(),e);
            }
        }
        return Map.of("count",count);
    }

    @org.springframework.scheduling.annotation.Scheduled(initialDelay=30000, fixedDelay=3600000)
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void refreshCardEstimates() {
        var today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        var month = today.withDayOfMonth(1);
        jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE");
        for (String issuer : List.of("HANA","BC")) {
            boolean hana = issuer.equals("HANA");
            var sources = jdbc.queryForList("""
                SELECT bank_account_id,ROUND(AVG(total),-6) estimate FROM (
                    SELECT bank_account_id,EXTRACT(YEAR_MONTH FROM trans_at) period_key,SUM(withdraw_amount) total
                    FROM accounting_bank_transactions WHERE description=? AND withdraw_amount>0 AND trans_at>=? AND trans_at<?
                    GROUP BY bank_account_id,EXTRACT(YEAR_MONTH FROM trans_at)
                ) monthly GROUP BY bank_account_id HAVING COUNT(*)=3
                """,hana?"하나카드기업":"비씨카드출금",month.minusMonths(3),month);
            if (sources.size()!=1) continue;
            long account=number(sources.get(0).get("bank_account_id"));
            var amount=money(sources.get(0),"estimate");
            if (amount.signum()<=0) continue;
            var users=jdbc.queryForList("SELECT e.created_by FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE p.card_issuer=? AND e.planned_bank_account_id=? ORDER BY e.id DESC LIMIT 1",Long.class,issuer,account);
            if (users.isEmpty()) continue;
            String note="최근 3개월 출금 평균 · 100만 원 단위 예상";
            for(int i=0;i<12;i++) {
                var billing=month.plusMonths(i);
                var date=KoreanBusinessCalendar.onOrAfter(billing.withDayOfMonth(hana?23:25));
                if(date.isBefore(today)) continue;
                var ids=jdbc.queryForList("SELECT ledger_entry_id FROM accounting_cash_plans WHERE card_issuer=? AND billing_month=?",Long.class,issuer,billing);
                String title=hana?"하나카드 대금":"BC카드 대금";
                int version=0;
                if(!ids.isEmpty()) {
                    if(ids.size()!=1) continue;
                    lock(ids.get(0));
                    var old=read(ids.get(0));
                    if(!"PLANNED".equals(old.get("status")) || !"ESTIMATED".equals(old.get("certainty"))
                        || Boolean.TRUE.equals(old.get("execution_confirmed")) || Boolean.TRUE.equals(old.get("execution_reviewed"))
                        || money(old,"settled").signum()!=0 || (money(old,"amount").signum()!=0 && !note.equals(old.get("memo")))
                        || amount.compareTo(money(old,"amount"))==0) continue;
                    title=text((String)old.get("title"));
                    version=((Number)old.get("version")).intValue();
                }
                var input=new PlanInput(title,"OUT",amount,date,account,hana?"하나카드":"BC카드","카드대금","ESTIMATED",note,1,false,issuer,billing,version,UUID.randomUUID().toString());
                if(ids.isEmpty()) create(input,users.get(0)); else update(ids.get(0),input,users.get(0));
            }
        }
    }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void applyStatement(CardExcelParser.Bill bill,long account,long user) {
        applyStatement(bill,account,user,"HANA");
    }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void applyStatement(CardExcelParser.Bill bill,long account,long user,String issuer) {
        var label="BC".equals(issuer)?"BC카드":"하나카드";
        var month=bill.statementDate().withDayOfMonth(1);
        jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE");
        var ids=jdbc.queryForList("SELECT e.id FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE card_issuer=? AND billing_month=? AND e.status<>'VOID'",Long.class,issuer,month);
        if(ids.size()>1) throw new IllegalArgumentException("해당 월의 카드 결제 계획을 확인해주세요.");
        var key=UUID.randomUUID().toString();
        if(ids.isEmpty()) {
            create(new PlanInput(label+" 결제대금","OUT",bill.amount(),bill.plannedDate(),account,label,"카드대금","CONFIRMED","",1,false,issuer,month,0,key),user);
            return;
        }
        var id=ids.get(0);lock(id);var old=read(id);
        if(money(old,"amount").compareTo(bill.amount())==0 && bill.plannedDate().toString().equals(String.valueOf(old.get("planned_date"))) && Objects.equals(number(old.get("account_id")),account) && "CONFIRMED".equals(old.get("certainty"))) return;
        if(!"PLANNED".equals(old.get("status")) || Boolean.TRUE.equals(old.get("execution_confirmed")) || Boolean.TRUE.equals(old.get("execution_reviewed")) || money(old,"settled").signum()!=0 || "CONFIRMED".equals(old.get("certainty")))
            throw new IllegalArgumentException("기존 확정·실행 계획과 명세서가 달라 저장을 중단했습니다. 해당 월의 카드 결제예정을 확인해주세요.");
        update(id,new PlanInput(text((String)old.get("title")),"OUT",bill.amount(),bill.plannedDate(),account,(String)old.get("counterparty_name"),(String)old.get("category_name"),"CONFIRMED",text((String)old.get("memo")).startsWith("최근 3개월 출금 평균")?"명세서 확정":(String)old.get("memo"),1,false,issuer,month,((Number)old.get("version")).intValue(),key),user);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED) public Map<String,Object> create(PlanInput p,long user) {
        requireReady();validate(p);key(p.requestKey());billLock(p);
        // Serialize creation per user, including retries and duplicate card-bill checks.
        jdbc.queryForMap("SELECT id FROM users WHERE id=? FOR UPDATE",user);
        String group=UUID.nameUUIDFromBytes((user+":"+p.requestKey()).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        var existing=jdbc.queryForList("SELECT id FROM accounting_ledger_entries WHERE entry_group_key=? ORDER BY line_no",group);
        if(!existing.isEmpty())return Map.of("ids",existing.stream().map(r->((Number)r.get("id")).longValue()).toList());
        List<Long> ids=new ArrayList<>();
        for(int i=0;i<p.months();i++) {
            LocalDate nominal=p.cardIssuer()==null?scheduledOccurrence(p,i):p.billingMonth().plusMonths(i).withDayOfMonth("HANA".equals(p.cardIssuer())?23:25);
            LocalDate date=p.cardIssuer()==null?adjustDate(nominal,p.previousBusinessDay(),p.nextBusinessDay()):KoreanBusinessCalendar.onOrAfter("CONFIRMED".equals(p.certainty()) && p.months()==1 ? p.plannedDate() : nominal);
            LocalDate bill=p.billingMonth()==null?null:p.billingMonth().plusMonths(i);
            checkBill(p.cardIssuer(),bill,null);
            jdbc.update("INSERT INTO accounting_ledger_entries(entry_group_key,line_no,entry_type,direction,title,entry_date,planned_date,planned_bank_account_id,amount,pnl_treatment,memo,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,'EXCLUDED',?,?,?)",group,i+1,p.cardIssuer()==null?"OTHER":"CARD_BILL",p.direction(),p.title().trim(),LocalDate.now(ZoneId.of("Asia/Seoul")),date,p.accountId(),plannedAmount(p),text(p.memo()),user,user);
            long id=jdbc.queryForObject("SELECT id FROM accounting_ledger_entries WHERE entry_group_key=? AND line_no=?",Long.class,group,i+1);
            jdbc.update("INSERT INTO accounting_cash_plans(ledger_entry_id,original_date,original_amount,counterparty_name,category_name,certainty,card_issuer,billing_month) VALUES(?,?,?,?,?,?,?,?)",id,nominal,plannedAmount(p),text(p.counterparty()),text(p.category()),p.certainty(),p.cardIssuer(),bill);
            ids.add(id);audit(user,"CREATE",id,null,read(id));
        }
        return Map.of("ids",ids);
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public Map<String,Object> update(long id,PlanInput p,long user) {
        requireReady();validate(p);billLock(p);lock(id);var old=read(id);version(old,p.version());
        if(p.datePending() && (Boolean.TRUE.equals(old.get("execution_confirmed")) || money(old,"settled").signum()!=0 || old.get("card_issuer")!=null || old.get("contract_end_date")!=null))
            throw new IllegalArgumentException("집행되었거나 계약·카드에 연결된 계획입니다.");
        if("VOID".equals(old.get("status")))throw new IllegalArgumentException("취소된 계획은 변경할 수 없습니다.");
        if(jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE ledger_entry_id=? AND status='CONFIRMED'",Integer.class,id)>0) {
            if(!Objects.equals(old.get("direction"),p.direction()) || !Objects.equals(number(old.get("account_id")),p.accountId()) || !Objects.equals(old.get("card_issuer"),p.cardIssuer()))throw new IllegalArgumentException("거래 연결을 해제한 뒤 입출금 방향·계좌·카드사를 변경해주세요.");
        }
        checkBill(p.cardIssuer(),p.billingMonth(),id);
        jdbc.update("UPDATE accounting_ledger_entries SET title=?,direction=?,amount=?,planned_date=?,planned_bank_account_id=?,memo=?,entry_type=?,version=version+1,updated_by=? WHERE id=?",p.title().trim(),p.direction(),plannedAmount(p),p.cardIssuer()==null?adjustDate(p.plannedDate(),p.previousBusinessDay(),p.nextBusinessDay()):KoreanBusinessCalendar.onOrAfter(p.plannedDate()),p.accountId(),text(p.memo()),p.cardIssuer()==null?"OTHER":"CARD_BILL",user,id);
        jdbc.update("UPDATE accounting_cash_plans SET execution_confirmed=FALSE,execution_reviewed=FALSE,counterparty_name=?,category_name=?,certainty=?,card_issuer=?,billing_month=? WHERE ledger_entry_id=?",text(p.counterparty()),text(p.category()),p.certainty(),p.cardIssuer(),p.billingMonth(),id);
        var result=read(id);audit(user,"UPDATE",id,old,result);return result;
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void cancel(long id,int version,long user) {
        requireReady();lock(id);var old=read(id);version(old,version);
        if(jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE ledger_entry_id=? AND status='CONFIRMED'",Integer.class,id)>0)throw new IllegalArgumentException("먼저 반영된 실적을 취소해주세요.");
        jdbc.update("UPDATE accounting_ledger_entries SET status='VOID',version=version+1,updated_by=? WHERE id=?",user,id);audit(user,"UPDATE",id,old,read(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void restore(long id,int version,long user) {
        requireReady();
        jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE");
        lock(id);
        var old=read(id);
        version(old,version);
        if(!"VOID".equals(old.get("status")))throw new IllegalArgumentException("취소된 계획만 복원할 수 있습니다.");
        String issuer=(String)old.get("card_issuer");
        if(issuer!=null)checkBill(issuer,LocalDate.parse((String)old.get("billing_month")),id);
        jdbc.update("UPDATE accounting_ledger_entries SET status='PLANNED',version=version+1,updated_by=? WHERE id=?",user,id);
        jdbc.update("UPDATE accounting_cash_plans SET execution_confirmed=FALSE,execution_reviewed=FALSE,review_note='',reviewed_at=NULL,reviewed_by=NULL WHERE ledger_entry_id=?",id);
        audit(user,"UPDATE",id,old,read(id));
    }
    public Map<String,Object> matches(long id,LocalDate from,LocalDate to) {
        requireReady();dates(from,to);var plan=read(id);
        plan.put("variable_public_payment",isVariablePublicPayment(plan));
        var candidates=bankCandidates(plan,from,to);
        var allocations=jdbc.queryForList("SELECT p.id,p.allocated_amount,p.settled_at,t.description,a.alias account_name FROM accounting_payment_allocations p JOIN accounting_bank_transactions t ON t.id=p.bank_transaction_id JOIN accounting_bank_accounts a ON a.id=t.bank_account_id WHERE p.ledger_entry_id=? AND p.status='CONFIRMED' ORDER BY p.id",id);
        return Map.of("plan",plan,"candidates",clean(candidates),"truncated",false,"allocations",clean(allocations),"effectiveKeywords",matchWords(plan));
    }
    private List<Map<String,Object>> bankCandidates(Map<String,Object> plan,LocalDate from,LocalDate to) {
        if(plan.get("planned_date")==null) return List.of();
        var rows=availableBankRows(plan,from,to);
        var pair=cardPair(plan);
        var competitors=clean(jdbc.queryForList(SELECT+"WHERE e.status<>'VOID' AND p.execution_confirmed=FALSE AND e.planned_date BETWEEN ? AND ?",from.minusDays(28),to.plusDays(28)));
        for(var row:rows) {
            annotateCandidate(plan,row);
            if(Boolean.TRUE.equals(row.get("recommended")) && amountGap(plan,row).compareTo(bestPlanGap(competitors,row))>0) {
                row.put("recommended",false);row.put("reason","다른 계획의 금액이 더 가까움 · 직접 확인");
            }
        }
        preferClosest(rows);
        for(var row:rows) if(pair.contains(number(row.get("id")))) {
            row.put("text_match",true); row.put("recommended",true); row.put("reason",PAIR_REASON);
        }
        rows.sort(Comparator.<Map<String,Object>,Boolean>comparing(r->Boolean.TRUE.equals(r.get("recommended"))).reversed().thenComparing(r->!Boolean.TRUE.equals(r.get("text_match"))));
        return rows;
    }
    private static final String PAIR_REASON="BC카드 출금 2건 합계가 계획 잔액과 일치";
    // The vehicle identifier can identify a debit from a different account for manual review.
    private static boolean vehicleRule(Map<String,Object> plan) {
        return "BMW(7306)".equals(plan.get("title")) && matchWords(plan).contains("업무차량7306");
    }
    private static boolean vehicleDebit(Map<String,Object> bank) {
        return "업무차량7306".equals(bank.get("description")) && money(bank,"withdraw_amount").signum()>0;
    }
    private static boolean otherAccount(Map<String,Object> plan, Map<String,Object> bank) {
        return plan.get("account_id")!=null && !Objects.equals(number(plan.get("account_id")),number(bank.get("bank_account_id")));
    }
    private List<Map<String,Object>> availableBankRows(Map<String,Object> plan,LocalDate from,LocalDate to) {
        return jdbc.queryForList("SELECT t.id,t.trans_at,t.description,t.counterparty_text,t.deposit_amount,t.withdraw_amount,a.alias account_name,t.bank_account_id,t.deposit_amount+t.withdraw_amount-COALESCE(s.used,0) available FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id LEFT JOIN (SELECT bank_transaction_id,SUM(ABS(allocated_amount)) used FROM accounting_payment_allocations WHERE status='CONFIRMED' GROUP BY bank_transaction_id) s ON s.bank_transaction_id=t.id WHERE t.trans_at>=? AND t.trans_at<? AND t.classification<>'INTERNAL_TRANSFER' AND t.reviewed_without_plan=FALSE AND a.currency='KRW' AND t.deposit_amount+t.withdraw_amount>COALESCE(s.used,0) AND (? IS NULL OR t.bank_account_id=? OR (? AND t.description='업무차량7306' AND t.withdraw_amount>0)) ORDER BY t.trans_at DESC,t.id DESC",from,to.plusDays(1),plan.get("account_id"),plan.get("account_id"),vehicleRule(plan));
    }
    private Set<Long> cardPair(Map<String,Object> plan) {
        if(!"BC".equals(plan.get("card_issuer")) || plan.get("account_id")==null || Boolean.TRUE.equals(plan.get("execution_confirmed"))) return Set.of();
        var date=LocalDate.parse(plan.get("planned_date").toString());
        int days=((Number)plan.get("match_days")).intValue();
        return uniqueCardPair(plan,availableBankRows(plan,date.minusDays(days),date.plusDays(days)));
    }
    static Set<Long> uniqueCardPair(Map<String,Object> plan,List<Map<String,Object>> rows) {
        var byDate=new HashMap<LocalDate,List<Map<String,Object>>>();
        var remaining=money(plan,"amount").subtract(money(plan,"settled"));
        for(var row:rows) {
            if(money(row,"withdraw_amount").signum()<=0 || !isBcDebit(row)) continue;
            if(money(row,"available").compareTo(remaining)==0) return Set.of();
            var date=((java.sql.Timestamp)row.get("trans_at")).toLocalDateTime().toLocalDate();
            byDate.computeIfAbsent(date,d->new ArrayList<>()).add(row);
        }
        Set<Long> pair=Set.of();
        for(var group:byDate.values()) {
            if(group.size()!=2 || money(group.get(0),"available").add(money(group.get(1),"available")).compareTo(remaining)!=0) continue;
            if(!pair.isEmpty()) return Set.of();
            pair=Set.of(number(group.get(0).get("id")),number(group.get(1).get("id")));
        }
        return pair;
    }
    private static boolean isBcDebit(Map<String,Object> row) {
        String text=normalize(String.valueOf(row.get("description")));
        return text.contains("비씨카드출금") || text.contains("bc카드출금");
    }
    private static final String PUBLIC_PAYMENT_REASON = "4대보험·세금 적요 및 날짜 일치";
    private static final Set<String> VARIABLE_PUBLIC_PAYMENTS = Set.of(
        "건강보험", "고용보험", "산재보험", "국민연금",
        "지방소득세", "사업소득세", "근로소득세", "원천세", "부가세", "부가가치세",
        "법인세", "재산세", "자동차세", "종합소득세", "주민세"
    );

    static boolean isVariablePublicPayment(Map<String,Object> plan) {
        return "OUT".equals(plan.get("direction"))
                && plan.get("card_issuer") == null
                && VARIABLE_PUBLIC_PAYMENTS.contains(normalize(String.valueOf(plan.get("title"))));
    }

    static void annotateCandidate(Map<String,Object> plan,Map<String,Object> row) {
            boolean reversal=money(row,"IN".equals(plan.get("direction"))?"deposit_amount":"withdraw_amount").signum()==0;
            String haystack=normalize(row.get("description")+" "+row.get("counterparty_text"));
            var words=matchWords(plan);
            boolean textMatch=words.stream().map(CashPlanService::normalize).filter(w->w.length()>=2).anyMatch(haystack::contains);
            if(words.stream().anyMatch(w->normalize(w).equals("문자수수료") || normalize(w).equals("문자통지수수료")))
                textMatch=textMatch || haystack.contains(normalize("SMS통지수수료"));
            String employee=payrollEmployee(plan);
            if(!employee.isEmpty())textMatch=textMatch && haystack.contains(normalize(employee));
            LocalDate date=((java.sql.Timestamp)row.get("trans_at")).toLocalDateTime().toLocalDate();
            long distance=Math.abs(java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(plan.get("planned_date").toString()),date));
            boolean inRange=distance<=((Number)plan.get("match_days")).intValue();
            boolean amountMatch=withinTolerance(money(plan,"amount"),money(row,"available").add(money(plan,"settled")));
            if("BC".equals(plan.get("card_issuer")) && isBcDebit(row)) {
                textMatch=true;
                amountMatch=amountGap(plan,row).signum()==0;
            }
            boolean variablePayment = isVariablePublicPayment(plan);
            row.put("amount_gap",amountGap(plan,row));
            row.put("reversal",reversal);row.put("text_match",textMatch);
            row.put("recommended",textMatch && inRange && (amountMatch || variablePayment) && !reversal);
            row.put("reason",!textMatch?"적요 직접 확인":reversal?"반환·취소 후보":!inRange?"날짜 범위 밖":variablePayment?PUBLIC_PAYMENT_REASON:amountMatch?"적요 일치 · 금액 정상 범위":"적요 일치 · 분할/합산 또는 금액 확인");
    }
    static BigDecimal amountGap(Map<String,Object> plan,Map<String,Object> bank) {
        return money(plan,"amount").subtract(money(plan,"settled")).subtract(money(bank,"available")).abs();
    }
    static void preferClosest(List<Map<String,Object>> candidates) {
        var best=candidates.stream().filter(c->Boolean.TRUE.equals(c.get("recommended"))).map(c->money(c,"amount_gap")).min(BigDecimal::compareTo);
        if(best.isEmpty())return;
        for(var candidate:candidates)if(Boolean.TRUE.equals(candidate.get("recommended"))) {
            boolean closest=money(candidate,"amount_gap").compareTo(best.get())==0;
            candidate.put("recommended",closest);
            if (closest && PUBLIC_PAYMENT_REASON.equals(candidate.get("reason"))) continue;
            candidate.put("reason",closest?"적요 일치 · 금액 가장 가까움":"적요 일치 · 더 가까운 금액의 후보 있음");
        }
    }
    private BigDecimal bestPlanGap(List<Map<String,Object>> plans,Map<String,Object> bank) {
        BigDecimal best=new BigDecimal("1E100");
        for(var plan:plans) {
            if(otherAccount(plan,bank) && !(vehicleRule(plan) && vehicleDebit(bank)))continue;
            var candidate=new LinkedHashMap<String,Object>(bank);annotateCandidate(plan,candidate);
            if(Boolean.TRUE.equals(candidate.get("recommended")))best=best.min(amountGap(plan,bank));
        }
        return best;
    }
    static String payrollEmployee(Map<String,Object> plan) {
        String title=String.valueOf(plan.get("title")).trim();
        if (!"OUT".equals(plan.get("direction")) || !title.matches(".+[(](오전|오후)[)](\\s*급여)?")) return "";
        return title.substring(0,title.lastIndexOf('(')).trim();
    }

    static List<String> matchWords(Map<String,Object> plan) {
            var words=new ArrayList<String>();
            String keywords=String.valueOf(plan.get("match_keywords"));
            if(!keywords.isBlank()) words.addAll(Arrays.asList(keywords.split("[,，\\n]")));
            else if(!payrollEmployee(plan).isEmpty()) words.add(payrollEmployee(plan));
            else {
                words.add(String.valueOf(plan.get("counterparty_name")));
                String title=String.valueOf(plan.get("title")).replaceAll("[0-9]+[년월일회차]*", " ").trim();
                words.add(title);
                switch(normalize(String.valueOf(plan.get("title")))) {
                    case "기업은행2억4천대출" -> words.add("이자-32-00033");
                    case "db화재보험" -> words.add("DB손00911");
                    case "광명오피스텔" -> words.add("오피스텔성기훈");
                    case "백산의료재단k마디유지보수료" -> words.add("의료법인백산의료재");
                    case "조재영농협대출" -> words.add("조재영가수금원금이자");
                    case "정영빈가수금이자" -> words.add("정영빈");
                }
                if(title.contains("건강보험"))words.add("국민건강");
                if(title.contains("산재"))words.add("산재보험");
                if(title.contains("문자") && title.contains("수수료"))words.add("SMS통지수수료");
                for(String known:List.of("건강보험","국민연금","고용보험","산재보험"))if(title.contains(known))words.add(known);
            }
        if(!"-".equals(keywords) && plan.get("shared_keywords") instanceof List<?> shared)
            shared.forEach(word -> words.add(word.toString()));
        return words.stream().map(String::trim).filter(w->normalize(w).length()>=2).distinct().toList();
    }
    public List<Map<String,Object>> bankHints(List<Long> ids) {
        requireReady();
        if(ids==null || ids.isEmpty() || ids.size()>50 || ids.stream().anyMatch(id->id==null || id<=0))throw new IllegalArgumentException("거래는 1~50건 선택해주세요.");
        String placeholders=String.join(",",Collections.nCopies(ids.size(),"?"));
        var transactions=jdbc.queryForList("SELECT t.id,t.trans_at,t.bank_account_id,t.description,t.counterparty_text,t.deposit_amount,t.withdraw_amount,t.classification,t.reviewed_without_plan,a.currency,t.deposit_amount+t.withdraw_amount-(SELECT COALESCE(SUM(ABS(x.allocated_amount)),0) FROM accounting_payment_allocations x WHERE x.bank_transaction_id=t.id AND x.status='CONFIRMED') available FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id WHERE t.id IN ("+placeholders+")",ids.toArray());
        if(transactions.isEmpty())return List.of();
        var dates=transactions.stream().map(t->((java.sql.Timestamp)t.get("trans_at")).toLocalDateTime().toLocalDate()).sorted().toList();
        var plans=clean(jdbc.queryForList(SELECT+"WHERE e.status<>'VOID' AND p.execution_confirmed=FALSE AND e.planned_date BETWEEN ? AND ?",dates.get(0).minusDays(28),dates.get(dates.size()-1).plusDays(28)));
        var links=jdbc.queryForList("SELECT DISTINCT x.bank_transaction_id,e.id,e.title FROM accounting_payment_allocations x JOIN accounting_ledger_entries e ON e.id=x.ledger_entry_id WHERE x.status='CONFIRMED' AND x.bank_transaction_id IN ("+placeholders+")",ids.toArray());
        List<Map<String,Object>> result=new ArrayList<>();
        var pairs=new HashMap<Long,Set<Long>>();
        for(var bank:transactions) {
            var linked=links.stream().filter(l->Objects.equals(number(l.get("bank_transaction_id")),number(bank.get("id")))).map(l->Map.of("id",l.get("id"),"title",l.get("title"))).toList();
            List<Map<String,Object>> recommended=new ArrayList<>();
            var closestGap=bestPlanGap(plans,bank);
            if(money(bank,"available").signum()>0 && !Boolean.TRUE.equals(bank.get("reviewed_without_plan")) && !"INTERNAL_TRANSFER".equals(bank.get("classification")) && "KRW".equals(bank.get("currency")))for(var plan:plans) {
                if(otherAccount(plan,bank) && !(vehicleRule(plan) && vehicleDebit(bank)))continue;
                var candidate=new LinkedHashMap<String,Object>(bank);annotateCandidate(plan,candidate);
                boolean paired=pairs.computeIfAbsent(number(plan.get("id")),key->cardPair(plan)).contains(number(bank.get("id")));
                if(paired || Boolean.TRUE.equals(candidate.get("recommended")) && amountGap(plan,bank).compareTo(closestGap)==0)
                    recommended.add(Map.of("id",plan.get("id"),"title",plan.get("title"),"paired",paired));
            }
            result.add(Map.of("id",bank.get("id"),"linked",linked,"recommended",recommended));
        }
        return result;
    }
    static String normalize(String value) { return value.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", ""); }
    static boolean withinTolerance(BigDecimal expected,BigDecimal actual) { return expected.signum()>0 && actual.subtract(expected).abs().compareTo(expected.multiply(new BigDecimal("0.20")).max(new BigDecimal("10000")))<=0; }

    public Map<String,Object> review(LocalDate from,LocalDate to) {
        requireReady();dates(from,to);
        var plans=jdbc.queryForList(SELECT+"WHERE e.status<>'VOID' AND (e.planned_date BETWEEN ? AND ? OR (e.planned_date<? AND p.execution_confirmed=FALSE))"+PLAN_ORDER,from,to,from);
        var cleaned=clean(plans);
        for(var plan:cleaned) {
            var date=LocalDate.parse(plan.get("planned_date").toString());
            int days=((Number)plan.get("match_days")).intValue();
            var candidates=bankCandidates(plan,date.minusDays(days),date.plusDays(days));
            plan.put("recommendations",clean(candidates.stream().filter(r->Boolean.TRUE.equals(r.get("text_match"))).toList()));
        }
        var unlinked=jdbc.queryForList("SELECT t.id,t.bank_account_id,t.trans_at,t.description,t.counterparty_text,a.alias account_name,t.deposit_amount,t.withdraw_amount,t.deposit_amount+t.withdraw_amount-COALESCE(s.used,0) available FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id LEFT JOIN (SELECT bank_transaction_id,SUM(ABS(allocated_amount)) used FROM accounting_payment_allocations WHERE status='CONFIRMED' GROUP BY bank_transaction_id) s ON s.bank_transaction_id=t.id WHERE t.trans_at>=? AND t.trans_at<? AND t.classification<>'INTERNAL_TRANSFER' AND t.reviewed_without_plan=FALSE AND a.currency='KRW' AND t.deposit_amount+t.withdraw_amount>COALESCE(s.used,0) ORDER BY t.trans_at DESC,t.id DESC",from,to.plusDays(1));
        var reviewedTransactions=jdbc.queryForList("SELECT t.id,t.bank_account_id,t.trans_at,t.description,t.counterparty_text,a.alias account_name,t.deposit_amount,t.withdraw_amount,t.review_note,t.reviewed_at FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id WHERE t.trans_at>=? AND t.trans_at<? AND t.reviewed_without_plan=TRUE ORDER BY t.trans_at DESC,t.id DESC",from,to.plusDays(1));
        return Map.of("plans",cleaned,"unlinked",clean(unlinked),"reviewedTransactions",clean(reviewedTransactions),"accounts",clean(jdbc.queryForList("SELECT alias,last_sync_at,last_sync_error FROM accounting_bank_accounts WHERE active=TRUE AND currency='KRW'")));
    }
    public Map<String,Object> bankReview(long id,LocalDate from,LocalDate to) {
        requireReady();dates(from,to);
        var rows=jdbc.queryForList("SELECT t.id,t.bank_account_id,t.trans_at,t.description,t.counterparty_text,t.deposit_amount,t.withdraw_amount,t.classification,t.reviewed_without_plan,t.review_version,t.review_note,t.reviewed_at,t.review_invoice_id,t.receipt_party,a.alias account_name,a.currency,t.deposit_amount+t.withdraw_amount-(SELECT COALESCE(SUM(ABS(x.allocated_amount)),0) FROM accounting_payment_allocations x WHERE x.bank_transaction_id=t.id AND x.status='CONFIRMED') available FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id WHERE t.id=?",id);
        if(rows.isEmpty())throw new IllegalArgumentException("거래를 찾을 수 없습니다.");
        var bank=rows.get(0);
        var plans=new ArrayList<>(clean(jdbc.queryForList(SELECT+"WHERE e.status<>'VOID' AND ((e.planned_date BETWEEN ? AND ? AND p.execution_confirmed=FALSE AND (e.planned_bank_account_id IS NULL OR e.planned_bank_account_id=? OR (? AND e.title='BMW(7306)'))) OR EXISTS (SELECT 1 FROM accounting_payment_allocations x WHERE x.ledger_entry_id=e.id AND x.bank_transaction_id=? AND x.status='CONFIRMED'))"+PLAN_ORDER,from,to,bank.get("bank_account_id"),vehicleDebit(bank),id)));
        for(var plan:plans) {
            var candidate=new LinkedHashMap<String,Object>(bank);annotateCandidate(plan,candidate);
            if(otherAccount(plan,bank) && !vehicleRule(plan))candidate.put("recommended",false);
            plan.put("recommended",Boolean.TRUE.equals(candidate.get("recommended")) && amountGap(plan,bank).compareTo(bestPlanGap(plans,bank))==0);plan.put("match_reason",candidate.get("reason"));plan.put("reversal",candidate.get("reversal"));
            if(cardPair(plan).contains(id)) {plan.put("recommended",true);plan.put("match_reason",PAIR_REASON);}
            plan.put("linked_amount",jdbc.queryForObject("SELECT COALESCE(SUM(allocated_amount),0) FROM accounting_payment_allocations WHERE ledger_entry_id=? AND bank_transaction_id=? AND status='CONFIRMED'",BigDecimal.class,plan.get("id"),id));
        }
        plans.sort(Comparator.<Map<String,Object>,Boolean>comparing(p->money(p,"linked_amount").signum()!=0).reversed().thenComparing(p->!Boolean.TRUE.equals(p.get("recommended"))));
        return Map.of("transaction",clean(rows).get(0),"plans",plans,"invoices",reviewInvoices(bank,null),
                "receiptParties",receiptParties(bank));
    }
    private List<String> receiptParties(Map<String,Object> bank) {
        if(money(bank,"deposit_amount").signum()<=0 || !"KRW".equals(bank.get("currency"))) return List.of();
        var date=LocalDate.parse(clean(List.of(bank)).get(0).get("trans_at").toString().substring(0,10));
        if(date.isBefore(LocalDate.of(2026,12,1))) return List.of();
        return jdbc.queryForList("""
            SELECT DISTINCT counterparty FROM accounting_original_ledger
            WHERE exclusion_reason IS NULL AND kind IN ('SALE','RECEIPT') ORDER BY counterparty
            """,String.class);
    }
    private List<Map<String,Object>> reviewInvoices(Map<String,Object> bank,Long invoiceId) {
        if(money(bank,"deposit_amount").signum()<=0 || !"KRW".equals(bank.get("currency"))) return List.of();
        LocalDate date=LocalDate.parse(clean(List.of(bank)).get(0).get("trans_at").toString().substring(0,10));
        var month=YearMonth.from(date);
        var candidates=jdbc.queryForList("""
            SELECT i.id,i.write_date,i.customer_name,i.total_amount,
                   JSON_UNQUOTE(JSON_EXTRACT(i.document_json,'$.customer.addr')) address
            FROM accounting_tax_invoices i
            WHERE i.status='ISSUED' AND i.nts_state='4' AND i.environment<>'test' AND i.deleted_at IS NULL
              AND i.original_id IS NULL AND i.total_amount=? AND i.write_date>=? AND i.write_date<?
              AND (? IS NULL OR i.id=?)
              AND NOT EXISTS (SELECT 1 FROM accounting_tax_invoices c WHERE c.original_id=i.id AND c.status='ISSUED' AND c.deleted_at IS NULL)
              AND NOT EXISTS (SELECT 1 FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE p.invoice_id=i.id AND e.status<>'VOID')
              AND NOT EXISTS (SELECT 1 FROM accounting_counterparty_ledger l WHERE l.invoice_id=i.id AND l.voided=FALSE)
              AND NOT EXISTS (SELECT 1 FROM accounting_bank_transactions t WHERE t.review_invoice_id=i.id AND t.id<>?)
            ORDER BY i.write_date DESC,i.id DESC
            """,money(bank,"deposit_amount"),month.atDay(1),month.plusMonths(1).atDay(1),invoiceId,invoiceId,bank.get("id"));
        return clean(candidates.stream().filter(row -> {
            String party=CounterpartyLedgerService.partyKey((String)row.get("customer_name"),(String)row.get("address"));
            return !party.isBlank() && java.util.stream.Stream.of(bank.get("description"),bank.get("counterparty_text"))
                .anyMatch(memo -> party.equals(CounterpartyLedgerService.partyKey(Objects.toString(memo,""),null)));
        }).toList());
    }
    public record BankReviewInput(int version,boolean confirmed,String note,BigDecimal amount,Long invoiceId,String receiptParty) {
        public BankReviewInput(int version,boolean confirmed,String note,BigDecimal amount,Long invoiceId) {
            this(version,confirmed,note,amount,invoiceId,null);
        }
        public BankReviewInput(int version,boolean confirmed,String note,BigDecimal amount) {
            this(version,confirmed,note,amount,null);
        }
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void confirmBankWithoutPlan(long id,BankReviewInput input,long user) {
        requireReady();
        if(input.invoiceId()!=null) {
            if(!input.confirmed() || jdbc.queryForList("SELECT id FROM accounting_tax_invoices WHERE id=? FOR UPDATE",input.invoiceId()).isEmpty())
                throw new IllegalArgumentException("연결할 세금계산서를 확인해주세요.");
        }
        var rows=jdbc.queryForList("SELECT t.*, a.currency FROM accounting_bank_transactions t JOIN accounting_bank_accounts a ON a.id=t.bank_account_id WHERE t.id=? FOR UPDATE",id);
        if(rows.isEmpty())throw new IllegalArgumentException("거래를 찾을 수 없습니다.");
        var bank=rows.get(0);
        if("FINANCING".equals(bank.get("classification")) && !jdbc.queryForList("SELECT bank_id FROM accounting_financing WHERE bank_id=? AND managed",bank.get("id")).isEmpty())throw new IllegalArgumentException("차입금·가수금 관리에서 연결을 먼저 해제해주세요.");
        if(((Number)bank.get("review_version")).intValue()!=input.version() || input.amount()==null || input.amount().compareTo(money(bank,"deposit_amount").add(money(bank,"withdraw_amount")))!=0)throw new IllegalArgumentException("거래가 변경됐습니다. 새로고침해주세요.");
        if(text(input.note()).length()>1000 || (input.confirmed() && text(input.note()).isBlank()))throw new IllegalArgumentException("계획 없이 확인하는 사유를 1~1,000자로 입력해주세요.");
        if("INTERNAL_TRANSFER".equals(bank.get("classification")) || jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE bank_transaction_id=? AND status='CONFIRMED'",Integer.class,id)>0)throw new IllegalArgumentException("계획에 연결된 거래 또는 내부이체입니다. 연결된 내역에서 확인해주세요.");
        if(input.receiptParty()!=null && (!input.confirmed() || input.invoiceId()!=null || !receiptParties(bank).contains(input.receiptParty())))
            throw new IllegalArgumentException("수금 처리할 거래처를 다시 선택해주세요.");
        if(input.invoiceId()!=null && reviewInvoices(bank,input.invoiceId()).size()!=1)
            throw new IllegalArgumentException("금액·거래처와 연결 상태가 일치하는 세금계산서를 다시 선택해주세요.");
        var old=new LinkedHashMap<>(bank);old.remove("raw_payload");
        jdbc.update("UPDATE accounting_bank_transactions SET reviewed_without_plan=?,review_invoice_id=?,receipt_party=?,original_ledger_id=IF(?,original_ledger_id,NULL),review_version=review_version+1,review_note=?,reviewed_by=?,reviewed_at=NOW(6) WHERE id=?",input.confirmed(),input.invoiceId(),input.receiptParty(),input.confirmed(),text(input.note()),user,id);
        try {jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE','BANK_REVIEW',?,?,?)",user,id,mapper.writeValueAsString(clean(List.of(old)).get(0)),mapper.writeValueAsString(input));}catch(java.io.IOException e){throw new IllegalStateException(e);}
    }
    public record ReviewInput(int version,boolean complete,String note,List<CashPlanController.AllocationItem> items) {}
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void confirmExecution(long id,ReviewInput input,long user) {
        requireReady();lock(id);var old=read(id);version(old,input.version());
        if("VOID".equals(old.get("status")))throw new IllegalArgumentException("취소된 계획입니다.");
        if(text(input.note()).length()>1000)throw new IllegalArgumentException("확인 메모는 1,000자 이내로 입력해주세요.");
        var items=input.items()==null?List.<CashPlanController.AllocationItem>of():input.items();
        if(items.size()>200 || items.stream().anyMatch(Objects::isNull) || items.stream().map(CashPlanController.AllocationItem::transactionId).distinct().count()!=items.size())throw new IllegalArgumentException("중복 없이 200건 이내로 선택해주세요.");
        int version=input.version();
        for(var item:items.stream().sorted(Comparator.comparingLong(CashPlanController.AllocationItem::transactionId)).toList())
            allocate(id,new CashPlanController.Allocation(item.transactionId(),item.amount(),version++,item.requestKey()),user,false,true);
        var current=read(id);
        if(input.complete() && money(current,"settled").signum()<=0)throw new IllegalArgumentException("실제 입출금 거래를 연결한 뒤 완료해주세요.");
        if(input.complete() && !isVariablePublicPayment(current) && !withinTolerance(money(current,"amount"),money(current,"settled")) && text(input.note()).isBlank())throw new IllegalArgumentException("금액 미정 또는 정상 범위(±20% 또는 차액 1만 원 이하) 밖 완료에는 확인 사유를 입력해주세요.");
        jdbc.update("UPDATE accounting_cash_plans SET execution_confirmed=?,execution_reviewed=TRUE,review_note=?,reviewed_by=?,reviewed_at=NOW(6) WHERE ledger_entry_id=?",input.complete(),text(input.note()),user,id);
        jdbc.update("UPDATE accounting_ledger_entries SET version=version+1,updated_by=? WHERE id=?",user,id);
        audit(user,"UPDATE",id,old,read(id));
    }
    public Map<String,Object> matchRule(long id) {
        var plan=read(id);
        return Map.of("plan",plan,"effectiveKeywords",matchWords(plan));
    }
    public record MatchRule(int version,String keywords,int days) {}
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Map<String,Object> matchRule(long id,MatchRule input,long user) {
        lock(id);var old=read(id);version(old,input.version());
        if(input.days()<0 || input.days()>28 || text(input.keywords()).length()>500)throw new IllegalArgumentException("날짜 범위는 0~28일, 검색어는 500자 이내로 입력해주세요.");
        jdbc.update("UPDATE accounting_cash_plans SET match_keywords=?,match_days=? WHERE ledger_entry_id=?",text(input.keywords()),input.days(),id);
        jdbc.update("UPDATE accounting_ledger_entries SET version=version+1,updated_by=? WHERE id=?",user,id);audit(user,"UPDATE",id,old,read(id));
        return matchRule(id);
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void allocateBatch(long id,CashPlanController.AllocationBatch input,long user) {
        var items=input.items();
        if(items==null || items.isEmpty() || items.size()>200 || items.stream().anyMatch(Objects::isNull))
            throw new IllegalArgumentException("반영할 거래를 1~200건 선택해주세요.");
        Set<Long> transactionIds=new HashSet<>();
        Set<String> requestKeys=new HashSet<>();
        for(var item:items) {
            if(!transactionIds.add(item.transactionId()) || !requestKeys.add(item.requestKey()))
                throw new IllegalArgumentException("같은 거래를 두 번 선택할 수 없습니다.");
        }
        int version=input.version();
        // Acquire transaction locks in the same order across concurrent batches.
        for(var item:items.stream().sorted(Comparator.comparingLong(CashPlanController.AllocationItem::transactionId)).toList()) {
            allocate(id,new CashPlanController.Allocation(item.transactionId(),item.amount(),version++,item.requestKey()),user,true);
        }
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void allocate(long id,CashPlanController.Allocation input,long user) {
        allocate(id,input,user,false);
    }
    private void allocate(long id,CashPlanController.Allocation input,long user,boolean wholeTransaction) { allocate(id,input,user,wholeTransaction,false); }
    private void allocate(long id,CashPlanController.Allocation input,long user,boolean wholeTransaction,boolean review) {
        requireReady();positive(input.amount());key(input.requestKey());lock(id);var plan=read(id);
        String requestKey="cash:"+user+":"+input.requestKey();
        var previous=jdbc.queryForList("SELECT ledger_entry_id,bank_transaction_id,allocated_amount,status FROM accounting_payment_allocations WHERE idempotency_key=?",requestKey);
        if(!previous.isEmpty()) { var row=previous.get(0);if(number(row.get("ledger_entry_id"))!=id || number(row.get("bank_transaction_id"))!=input.transactionId() || money(row,"allocated_amount").abs().compareTo(input.amount())!=0 || !"CONFIRMED".equals(row.get("status")))throw new IllegalArgumentException("이미 처리된 요청입니다. 화면을 새로고침해주세요.");return; }
        version(plan,input.version());
        if("VOID".equals(plan.get("status")))throw new IllegalArgumentException("취소된 계획입니다.");
        var rows=jdbc.queryForList("SELECT * FROM accounting_bank_transactions WHERE id=? FOR UPDATE",input.transactionId());
        if(rows.isEmpty())throw new IllegalArgumentException("거래를 찾을 수 없습니다.");var bank=rows.get(0);
        if("FINANCING".equals(bank.get("classification")) && !jdbc.queryForList("SELECT bank_id FROM accounting_financing WHERE bank_id=? AND managed",bank.get("id")).isEmpty())throw new IllegalArgumentException("차입금·가수금 관리에서 연결을 먼저 해제해주세요.");
        if(Boolean.TRUE.equals(bank.get("reviewed_without_plan")))throw new IllegalArgumentException("계획 없는 거래 확인을 먼저 해제해주세요.");
        if("INTERNAL_TRANSFER".equals(bank.get("classification")))throw new IllegalArgumentException("내부이체는 외부 입출금 계획에 연결할 수 없습니다.");
        if (otherAccount(plan,bank)) {
            String actual = jdbc.queryForObject("SELECT alias FROM accounting_bank_accounts WHERE id=?", String.class, bank.get("bank_account_id"));
            String direction = money(bank,"withdraw_amount").signum()>0 ? "출금" : "입금";
            throw new IllegalArgumentException("계획에 지정한 계좌는 %s이고, 실제 %s 계좌는 %s입니다. 이 거래가 맞으면 계획명을 눌러 ‘입출금 계좌’를 %s로 변경·저장한 뒤 다시 확인해주세요."
                .formatted(plan.get("account_name"),direction,actual,actual));
        }
        if(!"KRW".equals(jdbc.queryForObject("SELECT currency FROM accounting_bank_accounts WHERE id=?",String.class,bank.get("bank_account_id"))))throw new IllegalArgumentException("원화 계좌만 연결할 수 있습니다.");
        BigDecimal amount=money(bank,"IN".equals(plan.get("direction"))?"deposit_amount":"withdraw_amount");
        boolean reversal=amount.signum()==0;
        if(reversal && !review)throw new IllegalArgumentException("입출금 방향이 다릅니다.");
        if(reversal)amount=money(bank,"deposit_amount").add(money(bank,"withdraw_amount"));
        BigDecimal used=jdbc.queryForObject("SELECT COALESCE(SUM(ABS(allocated_amount)),0) FROM accounting_payment_allocations WHERE bank_transaction_id=? AND status='CONFIRMED'",BigDecimal.class,input.transactionId());
        if(wholeTransaction && (input.amount().compareTo(amount)!=0 || used.signum()!=0))
            throw new IllegalArgumentException("은행거래의 전체 금액으로만 확인할 수 있습니다. 거래 목록을 다시 확인해주세요.");
        if(reversal && input.amount().compareTo(money(plan,"settled"))>0)throw new IllegalArgumentException("반환액이 기존 집행액을 초과합니다.");
        if(input.amount().compareTo(amount.subtract(used))>0 || (!review && input.amount().compareTo(money(plan,"remaining"))>0))throw new IllegalArgumentException("거래의 반영 가능 금액 또는 계획의 남은 금액을 초과합니다.");
        jdbc.update("INSERT INTO accounting_payment_allocations(ledger_entry_id,bank_transaction_id,payment_method,allocated_amount,settled_at,status,idempotency_key,created_by) VALUES(?,?,'BANK',?,?,'CONFIRMED',?,?)",id,input.transactionId(),reversal?input.amount().negate():input.amount(),bank.get("trans_at"),requestKey,user);
        jdbc.update("UPDATE accounting_ledger_entries SET version=version+1,updated_by=? WHERE id=?",user,id);
        if("UNCLASSIFIED".equals(bank.get("classification")))jdbc.update("UPDATE accounting_bank_transactions SET classification=? WHERE id=?",plan.get("card_issuer")==null?"NORMAL":"CARD_PAYMENT",input.transactionId());
        jdbc.update("UPDATE accounting_cash_plans SET execution_confirmed=FALSE,execution_reviewed=FALSE WHERE ledger_entry_id=?",id);
        audit(user,"UPDATE",id,plan,read(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void unlink(long id,long allocationId,long user) {
        requireReady();lock(id);var old=read(id);
        var rows=jdbc.queryForList("SELECT bank_transaction_id,allocated_amount FROM accounting_payment_allocations WHERE id=? AND ledger_entry_id=? AND status='CONFIRMED'",allocationId,id);
        if(rows.isEmpty())throw new IllegalArgumentException("반영 내역을 찾을 수 없습니다.");
        jdbc.queryForMap("SELECT id FROM accounting_bank_transactions WHERE id=? FOR UPDATE",rows.get(0).get("bank_transaction_id"));
        if(money(old,"settled").subtract(money(rows.get(0),"allocated_amount")).signum()<0)throw new IllegalArgumentException("연결된 반환 거래를 먼저 해제해주세요.");
        jdbc.update("UPDATE accounting_payment_allocations SET status='VOID' WHERE id=?",allocationId);
        jdbc.update("UPDATE accounting_cash_plans SET execution_confirmed=FALSE,execution_reviewed=FALSE WHERE ledger_entry_id=?",id);
        jdbc.update("UPDATE accounting_ledger_entries SET version=version+1,updated_by=? WHERE id=?",user,id);audit(user,"UPDATE",id,old,read(id));
    }
    private void checkBill(String issuer,LocalDate month,Long except) {
        if(issuer==null)return;
        if(jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE p.card_issuer=? AND p.billing_month=? AND e.status<>'VOID' AND (? IS NULL OR e.id<>?)",Integer.class,issuer,month,except,except)>0)throw new IllegalArgumentException("해당 카드사의 결제월 청구 계획이 이미 있습니다. 기존 계획을 수정해주세요.");
    }
    private static final String TRANSFER_CANDIDATE_JOINS = """
        FROM accounting_bank_transactions w
        JOIN accounting_bank_accounts wa ON wa.id=w.bank_account_id AND wa.currency='KRW'
        JOIN accounting_bank_accounts da ON da.id<>wa.id AND da.currency='KRW'
          AND ((wa.bank_name='기업은행' AND da.bank_name='하나은행')
            OR (wa.bank_name='하나은행' AND da.bank_name='기업은행'))
          AND REGEXP_REPLACE(w.description,'[[:space:]]+','') IN (CONCAT('자금이체',da.bank_name),CONCAT(da.bank_name,'자금이체'))
        JOIN accounting_bank_transactions d ON d.bank_account_id=da.id
          AND d.trans_at BETWEEN w.trans_at - INTERVAL 2 MINUTE AND w.trans_at + INTERVAL 2 MINUTE
          AND d.deposit_amount>0 AND w.withdraw_amount>0
          AND ((w.withdraw_amount=d.deposit_amount AND REGEXP_REPLACE(d.description,'[[:space:]]+','') IN (CONCAT('자금이체',wa.bank_name),CONCAT(wa.bank_name,'자금이체')))
            OR (REGEXP_REPLACE(d.description,'[[:space:]]+','') IN ('(주)펜타웍스','㈜펜타웍스') AND w.withdraw_amount-d.deposit_amount IN (0,500)))
        """;
    private static String eligibleTransfer(String side) {
        return """
            %1$s.linked_transaction_id IS NULL AND %1$s.classification IN ('UNCLASSIFIED','NORMAL')
            AND %1$s.reviewed_without_plan=FALSE
            AND NOT EXISTS (SELECT 1 FROM accounting_payment_allocations x WHERE x.bank_transaction_id=%1$s.id AND x.status='CONFIRMED')
            AND NOT EXISTS (SELECT 1 FROM accounting_ledger_entries e WHERE e.source_bank_transaction_id=%1$s.id AND e.status<>'VOID')
            """.formatted(side);
    }
    private static final String TRANSFER_COLUMNS = """
        w.id withdrawal_id,d.id deposit_id,w.trans_at withdrawal_at,d.trans_at deposit_at,
        wa.alias withdrawal_account,da.alias deposit_account,w.description withdrawal_memo,d.description deposit_memo,
        w.withdraw_amount withdrawal_amount,d.deposit_amount deposit_amount
        """;
    public List<Map<String,Object>> transfers(LocalDate from,LocalDate to) {
        requireReady();BarobillClient.checkDates(from,to);
        return clean(jdbc.queryForList("""
            WITH candidates AS (
                SELECT %s,w.withdraw_amount-d.deposit_amount fee,FALSE confirmed,
                  (%s AND %s) eligible,
                  COUNT(*) OVER (PARTITION BY w.id) withdrawal_matches,
                  COUNT(*) OVER (PARTITION BY d.id) deposit_matches
                %s
                WHERE w.trans_at>=? AND w.trans_at<?
            )
            SELECT %s,w.transfer_fee fee,TRUE confirmed
            FROM accounting_bank_transactions w
            JOIN accounting_bank_transactions d ON d.id=w.linked_transaction_id AND d.linked_transaction_id=w.id
            JOIN accounting_bank_accounts wa ON wa.id=w.bank_account_id
            JOIN accounting_bank_accounts da ON da.id=d.bank_account_id
            WHERE w.classification='INTERNAL_TRANSFER' AND w.withdraw_amount>0 AND w.trans_at>=? AND w.trans_at<?
            UNION ALL
            SELECT withdrawal_id,deposit_id,withdrawal_at,deposit_at,withdrawal_account,deposit_account,
                withdrawal_memo,deposit_memo,withdrawal_amount,deposit_amount,fee,confirmed
            FROM candidates
            WHERE eligible AND withdrawal_matches=1 AND deposit_matches=1 AND withdrawal_at>=? AND withdrawal_at<?
            ORDER BY withdrawal_at DESC,withdrawal_id DESC
            """.formatted(TRANSFER_COLUMNS,eligibleTransfer("w"),eligibleTransfer("d"),
                TRANSFER_CANDIDATE_JOINS,TRANSFER_COLUMNS),
            from.minusDays(1),to.plusDays(2),from,to.plusDays(1),from,to.plusDays(1)));
    }
    // Include classified rows when counting matches so they cannot make an ambiguous pair look unique.
    private List<Map<String,Object>> transferPeers(long id,String side) {
        return jdbc.queryForList("SELECT w.id withdrawal_id,d.id deposit_id,w.withdraw_amount-d.deposit_amount fee "
            +TRANSFER_CANDIDATE_JOINS+" WHERE "+side+".id=?",id);
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void matchInternalTransfer(long id,boolean withdrawal,long user) {
        var peers=transferPeers(id,withdrawal?"w":"d");
        if(peers.size()!=1)return;
        var peer=peers.get(0);
        long out=number(peer.get("withdrawal_id")),in=number(peer.get("deposit_id"));
        if(transferPeers(withdrawal?in:out,withdrawal?"d":"w").size()!=1)return;
        var eligible=jdbc.queryForList("SELECT t.id FROM accounting_bank_transactions t WHERE t.id IN (?,?) AND "
            +eligibleTransfer("t")+" ORDER BY t.id FOR UPDATE",out,in);
        if(eligible.size()!=2)return;
        transfer(new CashPlanController.Transfer(out,in,money(peer,"fee")),user);
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void transfer(CashPlanController.Transfer input,long user) {
        requireReady();
        if(input.withdrawalId()==input.depositId() || input.fee()==null || input.fee().signum()<0 || input.fee().stripTrailingZeros().scale()>0)throw new IllegalArgumentException("입출금 거래와 수수료를 확인해주세요.");
        var rows=jdbc.queryForList("SELECT * FROM accounting_bank_transactions WHERE id IN (?,?) ORDER BY id FOR UPDATE",input.withdrawalId(),input.depositId());
        if(rows.size()!=2)throw new IllegalArgumentException("거래를 찾을 수 없습니다.");
        var out=rows.stream().filter(r->number(r.get("id"))==input.withdrawalId()).findFirst().orElseThrow();
        var in=rows.stream().filter(r->number(r.get("id"))==input.depositId()).findFirst().orElseThrow();
        if(Objects.equals(number(out.get("linked_transaction_id")),input.depositId()) && Objects.equals(number(in.get("linked_transaction_id")),input.withdrawalId()) && money(out,"transfer_fee").compareTo(input.fee())==0)return;
        if(Objects.equals(out.get("bank_account_id"),in.get("bank_account_id")) || money(out,"withdraw_amount").signum()<=0 || money(in,"deposit_amount").signum()<=0 || money(out,"withdraw_amount").compareTo(money(in,"deposit_amount").add(input.fee()))!=0)throw new IllegalArgumentException("서로 다른 계좌의 출금 = 입금 + 수수료가 일치해야 합니다.");
        if(jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_accounts WHERE id IN (?,?) AND currency='KRW'",Integer.class,out.get("bank_account_id"),in.get("bank_account_id"))!=2)throw new IllegalArgumentException("원화 계좌만 연결할 수 있습니다.");
        if(rows.stream().anyMatch(r->Boolean.TRUE.equals(r.get("reviewed_without_plan")) || r.get("linked_transaction_id")!=null || !Set.of("UNCLASSIFIED","NORMAL").contains(String.valueOf(r.get("classification")))) || jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE bank_transaction_id IN (?,?) AND status='CONFIRMED'",Integer.class,input.withdrawalId(),input.depositId())>0 || jdbc.queryForObject("SELECT COUNT(*) FROM accounting_ledger_entries WHERE source_bank_transaction_id IN (?,?) AND status<>'VOID'",Integer.class,input.withdrawalId(),input.depositId())>0)throw new IllegalArgumentException("이미 분류되거나 계획·장부에 연결된 거래입니다. 기존 연결을 먼저 확인해주세요.");
        String group=UUID.randomUUID().toString();
        jdbc.update("UPDATE accounting_bank_transactions SET classification='INTERNAL_TRANSFER',linked_transaction_id=?,transfer_group_key=?,transfer_fee=? WHERE id=?",input.depositId(),group,input.fee(),input.withdrawalId());
        jdbc.update("UPDATE accounting_bank_transactions SET classification='INTERNAL_TRANSFER',linked_transaction_id=?,transfer_group_key=?,transfer_fee=0 WHERE id=?",input.withdrawalId(),group,input.depositId());
        auditTransfer(user,input.withdrawalId(),rows,Map.of("depositId",input.depositId(),"fee",input.fee(),"group",group));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED) public void undoTransfer(long id,long user) {
        requireReady();var peers=jdbc.queryForList("SELECT linked_transaction_id FROM accounting_bank_transactions WHERE id=?",id);
        if(peers.isEmpty() || peers.get(0).get("linked_transaction_id")==null)throw new IllegalArgumentException("연결된 내부이체가 없습니다.");
        long peer=number(peers.get(0).get("linked_transaction_id"));
        var rows=jdbc.queryForList("SELECT * FROM accounting_bank_transactions WHERE id IN (?,?) ORDER BY id FOR UPDATE",id,peer);
        if(rows.size()!=2 || rows.stream().anyMatch(r->!Objects.equals(number(r.get("linked_transaction_id")),number(r.get("id"))==id?peer:id)))throw new IllegalArgumentException("이체 연결이 변경되었습니다. 새로고침해주세요.");
        jdbc.update("UPDATE accounting_bank_transactions SET classification='UNCLASSIFIED',linked_transaction_id=NULL,transfer_group_key=NULL,transfer_fee=0 WHERE id IN (?,?)",id,peer);
        auditTransfer(user,id,rows,Map.of("unlinked",true));
    }
    private void auditTransfer(long user,long id,List<Map<String,Object>> rows,Object value) {
        var safe=rows.stream().map(r->{var copy=new LinkedHashMap<>(r);copy.remove("raw_payload");return (Map<String,Object>)copy;}).toList();
        try {jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE','BANK_TRANSFER',?,?,?)",user,id,mapper.writeValueAsString(clean(safe)),mapper.writeValueAsString(value));}catch(java.io.IOException e){throw new IllegalStateException(e);}
    }
    private void billLock(PlanInput p) { if(p.cardIssuer()!=null)jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE"); }
    private void validate(PlanInput p) {
        if(p.title()==null || p.title().isBlank() || p.title().length()>255)throw new IllegalArgumentException("항목명은 1~255자로 입력해주세요.");
        if(!Set.of("IN","OUT").contains(Objects.requireNonNullElse(p.direction(),"")) || !Set.of("CONFIRMED","ESTIMATED").contains(Objects.requireNonNullElse(p.certainty(),"")))throw new IllegalArgumentException("방향과 확정 여부를 확인해주세요.");
        if(p.amount()==null) {
            if(!"OUT".equals(p.direction()) || !"ESTIMATED".equals(p.certainty()))
                throw new IllegalArgumentException("금액 미정은 추정 출금 계획에만 사용할 수 있습니다.");
        } else positive(p.amount());
        if(p.datePending()) {
            if(p.plannedDate()!=null || p.months()!=1 || p.monthEnd() || p.quarterEnd() || p.cardIssuer()!=null || p.previousBusinessDay() || p.nextBusinessDay())
                throw new IllegalArgumentException("날짜 미정은 일회성 계획에서만 선택할 수 있습니다.");
        } else if(p.plannedDate()==null || p.plannedDate().getYear()<2000 || p.plannedDate().getYear()>2100 || p.months()<1 || p.months()>200 || scheduledOccurrence(p,p.months()-1).getYear()>2100)throw new IllegalArgumentException("예정일과 종료월을 확인해주세요. 한 번에 최대 200회차까지 등록할 수 있습니다.");
        if(text(p.counterparty()).length()>200 || text(p.category()).length()>100 || text(p.memo()).length()>5000)throw new IllegalArgumentException("거래처·분류·메모가 너무 깁니다.");
        if(p.accountId()!=null && jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_accounts WHERE id=? AND active=TRUE AND currency='KRW'",Integer.class,p.accountId())!=1)throw new IllegalArgumentException("사용 가능한 원화 계좌를 선택해주세요.");
        if(p.quarterEnd() && p.cardIssuer()!=null)throw new IllegalArgumentException("카드대금은 분기 말일 일정을 사용할 수 없습니다.");
        if(p.cardIssuer()!=null && (!Set.of("BC","HANA").contains(p.cardIssuer()) || !"OUT".equals(p.direction()) || p.billingMonth()==null || p.billingMonth().getDayOfMonth()!=1 || p.accountId()==null))throw new IllegalArgumentException("카드대금은 카드사·결제월·출금계좌가 필요합니다.");
        if(p.cardIssuer()!=null) {
            var bank=jdbc.queryForMap("SELECT bank_code,bank_name FROM accounting_bank_accounts WHERE id=?",p.accountId());
            if(!cardBankMatches(p.cardIssuer(),String.valueOf(bank.get("bank_code")),String.valueOf(bank.get("bank_name"))))throw new IllegalArgumentException("BC카드는 기업은행, 하나카드는 하나은행 출금계좌를 선택해주세요.");
        }
        if(p.cardIssuer()==null && p.billingMonth()!=null)throw new IllegalArgumentException("일반 계획에는 카드 결제월을 지정할 수 없습니다.");
    }
    private static LocalDate scheduledOccurrence(PlanInput plan,int index) {
        if(plan.datePending()) return null;
        LocalDate start = plan.plannedDate();
        if(!plan.quarterEnd()) return occurrence(start,index,plan.monthEnd());
        int monthsUntilQuarterEnd = (3 - start.getMonthValue() % 3) % 3;
        LocalDate quarterEndMonth = start.plusMonths(monthsUntilQuarterEnd + index * 3L);
        return quarterEndMonth.withDayOfMonth(quarterEndMonth.lengthOfMonth());
    }
    private static BigDecimal plannedAmount(PlanInput p) {
        return p.amount()==null ? BigDecimal.ZERO : p.amount();
    }
    static boolean cardBankMatches(String issuer,String code,String name) {
        return "BC".equals(issuer) ? Set.of("IBK","003","3").contains(code) || name.contains("기업") : "HANA".equals(issuer) && (Set.of("HANA","081","81").contains(code) || name.contains("하나"));
    }
    static LocalDate adjustDate(LocalDate nominal,boolean previousBusinessDay) {
        return adjustDate(nominal,previousBusinessDay,false);
    }
    static LocalDate adjustDate(LocalDate nominal,boolean previousBusinessDay,boolean nextBusinessDay) {
        if(previousBusinessDay && nextBusinessDay)throw new IllegalArgumentException("휴일 조정 방향은 하나만 선택해주세요.");
        if(nextBusinessDay)return KoreanBusinessCalendar.onOrAfter(nominal);
        return previousBusinessDay ? KoreanBusinessCalendar.onOrBefore(nominal) : nominal;
    }
    static LocalDate occurrence(LocalDate start,int month,boolean end) { var target=YearMonth.from(start).plusMonths(month);return target.atDay(end?target.lengthOfMonth():Math.min(start.getDayOfMonth(),target.lengthOfMonth())); }
    static void positive(BigDecimal amount) { if(amount==null || amount.signum()<=0 || amount.stripTrailingZeros().scale()>0 || amount.compareTo(new BigDecimal("999999999999"))>0)throw new IllegalArgumentException("금액은 1~999,999,999,999원의 정수로 입력해주세요."); }
    private void lock(long id) { if(jdbc.queryForList("SELECT e.id FROM accounting_ledger_entries e JOIN accounting_cash_plans p ON p.ledger_entry_id=e.id WHERE e.id=? FOR UPDATE",id).isEmpty())throw new IllegalArgumentException("계획을 찾을 수 없습니다."); }
    private Map<String,Object> read(long id) { var rows=jdbc.queryForList(SELECT+"WHERE e.id=?",id);if(rows.isEmpty())throw new IllegalArgumentException("계획을 찾을 수 없습니다.");return clean(rows).get(0); }
    private static void version(Map<String,Object> plan,int version) { if(((Number)plan.get("version")).intValue()!=version)throw new IllegalArgumentException("다른 변경사항이 있습니다. 화면을 새로고침한 뒤 다시 시도해주세요."); }
    private static void dates(LocalDate from,LocalDate to) { if(from==null || to==null || to.isBefore(from) || java.time.temporal.ChronoUnit.DAYS.between(from,to)>199)throw new IllegalArgumentException("조회 기간은 200일 이내로 선택해주세요."); }
    private static void key(String key) { if(key==null || !key.matches("[a-zA-Z0-9-]{16,80}"))throw new IllegalArgumentException("요청 식별자가 올바르지 않습니다."); }
    private static String text(String v) { return v==null?"":v.trim(); }
    private static Long number(Object v) { return v==null?null:((Number)v).longValue(); }
    private static BigDecimal money(Map<String,Object> row,String field) { return new BigDecimal(row.get(field).toString()); }
    private List<Map<String,Object>> clean(List<Map<String,Object>> rows) {
        var directory=rows.isEmpty() || !rows.get(0).containsKey("match_keywords") ? null : new PartyDirectory(jdbc);
        return rows.stream().map(row->{var copy=new LinkedHashMap<>(row);
        if(directory!=null)directory.enrich(copy);
        copy.replaceAll((k,v)->v instanceof java.sql.Date d?d.toLocalDate().toString():v instanceof java.sql.Timestamp t?t.toLocalDateTime().toString():v);return (Map<String,Object>)copy;}).toList(); }
    private void audit(long user,String action,long id,Object old,Object value) { try {jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,?,'CASH_PLAN',?,?,?)",user,action,id,old==null?null:mapper.writeValueAsString(old),mapper.writeValueAsString(value));}catch(java.io.IOException e){throw new IllegalStateException(e);} }
}
