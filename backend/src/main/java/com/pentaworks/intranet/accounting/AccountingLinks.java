package com.pentaworks.intranet.accounting;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountingLinks {
    private final JdbcTemplate db;
    private final CashPlanService cash;
    private final CounterpartyLedgerService ledger;
    public AccountingLinks(JdbcTemplate db,CashPlanService cash,CounterpartyLedgerService ledger){
        this.db=db;this.cash=cash;this.ledger=ledger;
    }
    static long num(Map<String,Object> r,String k){
        Object value=r.get(k);
        return value==null ? 0 : new BigDecimal(value.toString()).longValueExact();
    }
    static boolean yes(Map<String,Object> r,String k){return Set.of("true","1").contains(String.valueOf(r.get(k)));}
    static LocalDate date(Map<String,Object> r,String k){return LocalDate.parse(r.get(k).toString().substring(0,10));}
    static LocalDate today(){return LocalDate.now(ZoneId.of("Asia/Seoul"));}
    static String uuid(){return UUID.randomUUID().toString();}
    void lock(){
        db.queryForMap("SELECT version FROM schema_migrations WHERE version='074_party_links' FOR UPDATE");
        db.queryForMap("SELECT version FROM schema_migrations WHERE version='057_finance_followup' FOR UPDATE");
    }
    record Doc(long id,String dir,String label,PartyDirectory.Party party,LocalDate day,long amount,
               String item,long linked,boolean blocked,boolean invalid) {}
    record Plan(long id,String dir,PartyDirectory.Party party,LocalDate day,long amount,long account,
                long settled,boolean reviewed,boolean estimated,long version,boolean used,int days){}
    record Bank(long id,String dir,PartyDirectory.Party party,LocalDate day,long amount,long account,String text,boolean hint){}
    record Issue(String direction,long document,String party,long amount,String item,String reason,String candidates,long partyId,String hint){}
    record Change(String direction,long document,String party,long amount,String action,long plan,long bank){}
    record Result(List<Issue> issues,List<Change> changes){}
    private static final String DOCS="""
        SELECT i.id,'IN' dir,i.customer_name party,i.customer_business_no business,i.write_date dt,
          i.total_amount amount,JSON_VALUE(i.document_json,'$.items[0].name') item,
          (SELECT MIN(p.ledger_entry_id) FROM accounting_cash_plans p
           JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE p.invoice_id=i.id AND e.status<>'VOID') linked,
          (i.original_id IS NOT NULL OR EXISTS(SELECT 1 FROM accounting_tax_invoices j WHERE j.original_id=i.id
            AND j.status='ISSUED' AND j.deleted_at IS NULL)) blocked,
          (i.status<>'ISSUED' OR i.deleted_at IS NOT NULL OR COALESCE(i.nts_state,'')<>'4') invalid
        FROM accounting_tax_invoices i
        WHERE i.environment<>'test' AND i.write_date BETWEEN '2026-12-01' AND ?
         AND ((i.status='ISSUED' AND i.deleted_at IS NULL) OR EXISTS(SELECT 1 FROM accounting_cash_plans p WHERE p.invoice_id=i.id))
         AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger l WHERE l.invoice_id=i.id AND NOT l.voided)
         AND NOT EXISTS(SELECT 1 FROM accounting_bank_transactions b WHERE b.review_invoice_id=i.id)
        UNION ALL
        SELECT l.id,'OUT',l.counterparty,NULL,l.entry_date,l.amount,SUBSTRING_INDEX(l.description,' · ',1),
          l.purchase_cash_plan_id,l.skip_plan_match,l.voided
        FROM accounting_counterparty_ledger l
        WHERE l.entry_date BETWEEN '2026-12-01' AND ? AND l.kind='PURCHASE' AND l.purchase_approval IS NOT NULL
          AND (NOT l.voided OR l.purchase_cash_plan_id IS NOT NULL) AND l.purchase_bank_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM accounting_kt_purchase_card_matches c WHERE c.invoice_id=l.id)
        """;
    private List<Doc> documents(PartyDirectory d){
        var docs=new ArrayList<Doc>();
        for(var r:db.queryForList(DOCS,today(),today())){
            String name=r.get("party").toString();
            if(PartyDirectory.excluded(name))continue;
            var party=d.invoice(name,r.get("business"));
            docs.add(new Doc(num(r,"id"),(String)r.get("dir"),name,party,date(r,"dt"),num(r,"amount"),
                Objects.toString(r.get("item"),""),num(r,"linked"),yes(r,"blocked"),yes(r,"invalid")));
        }
        return docs;
    }
    private List<Plan> plans(PartyDirectory d){
        var list=new ArrayList<Plan>();
        for(var r:db.queryForList("""
            SELECT e.id,e.direction,e.amount,e.title,e.planned_date,e.version,e.planned_bank_account_id acc,p.match_days,
             p.counterparty_name,p.certainty,p.execution_reviewed,p.execution_confirmed,
             (p.invoice_id IS NOT NULL OR EXISTS(SELECT 1 FROM accounting_counterparty_ledger l
             WHERE l.purchase_cash_plan_id=e.id AND NOT l.voided)) used_doc,
             (SELECT SUM(a.allocated_amount) FROM accounting_payment_allocations a WHERE a.ledger_entry_id=e.id AND a.status='CONFIRMED') paid
            FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id
            WHERE e.status<>'VOID' AND (e.planned_date>='2026-12-01' OR e.planned_date IS NULL)
              AND p.card_issuer IS NULL AND COALESCE(p.category_name,'')<>'원장 잔액 정산'
              AND CONCAT(p.category_name,' ',e.title) NOT REGEXP '급여|상여|퇴직금|4대보험|사대보험|차입금|대출|예수금|내부이체|계좌간이체|카드대금|법인세|원천세|부가세 납부|부가세 환급'
            """)){
            var party=d.find(r.get("counterparty_name"));
            if(party==null && Objects.toString(r.get("counterparty_name"),"").isBlank())party=d.find(r.get("title"));
            list.add(new Plan(num(r,"id"),(String)r.get("direction"),party,r.get("planned_date")==null?null:date(r,"planned_date"),
                num(r,"amount"),num(r,"acc"),num(r,"paid"),yes(r,"execution_reviewed")||yes(r,"execution_confirmed"),
                "ESTIMATED".equals(r.get("certainty")),num(r,"version"),yes(r,"used_doc"),(int)num(r,"match_days")));
        }
        return list;
    }
    private List<Bank> banks(PartyDirectory d){
        var list=new ArrayList<Bank>();
        for(var r:db.queryForList("""
            SELECT b.id,b.bank_account_id acc,DATE(b.trans_at) dt,b.description,b.counterparty_text,b.deposit_amount,b.withdraw_amount
            FROM accounting_bank_transactions b JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id
            WHERE ba.active AND ba.currency='KRW' AND b.trans_at>='2026-12-01' AND b.classification='UNCLASSIFIED'
             AND NOT b.reviewed_without_plan AND b.review_version=0 AND b.original_ledger_id IS NULL AND b.review_invoice_id IS NULL
             AND b.linked_transaction_id IS NULL AND b.transfer_group_key IS NULL
             AND NOT EXISTS(SELECT 1 FROM accounting_payment_allocations a WHERE a.bank_transaction_id=b.id)
             AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger l WHERE l.purchase_bank_id=b.id AND NOT l.voided)
            """)){
            long in=num(r,"deposit_amount"),out=num(r,"withdraw_amount");
            var text=Objects.toString(r.get("description"),"");
            var p=d.bankParty(text,in,out);
            var q=d.bank.get(PartyDirectory.key(r.get("counterparty_text")));
            if(p==null)p=q;
            boolean hint=p==null;
            if(hint)p=d.hints.get(PartyDirectory.key(r.get("description")));
            if(p==null || (q!=null && !p.equals(q)) || PartyDirectory.excluded(r.get("description")))continue;

            if((in>0)==(out>0))continue;
            list.add(new Bank(num(r,"id"),in>0?"IN":"OUT",p,date(r,"dt"),in+out,num(r,"acc"),(String)r.get("description"),hint));
        }
        return list;
    }

    @Scheduled(initialDelay=75000,fixedDelay=300000)
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void automatic(){
        if(!PartyDirectory.ready(db))return;
        var actor=db.queryForList("SELECT id FROM users WHERE role='ADMIN' AND active=1 ORDER BY id LIMIT 1",Long.class);
        if(!actor.isEmpty())process(actor.get(0));
    }

    @SuppressWarnings("unchecked")
    Result process(long actor){
        if(actor!=0)lock();
        var directory=new PartyDirectory(db);
        var issues=new ArrayList<Issue>();
        var changes=new ArrayList<Change>();
        var docs=documents(directory);
        var plans=plans(directory);
        var banks=banks(directory);
        var balances=new HashMap<String,Long>();
        var rows=(List<Map<String,Object>>)((Map<?,?>)ledger.balances()).get("rows");
        for(var row:rows){
            var kind=row.get("kind").toString();
            String dir=Set.of("SALE","RECEIPT").contains(kind)?"IN":"OUT";
            balances.merge(dir+row.get("party_id"),num(row,"amount")*(Set.of("SALE","PURCHASE").contains(kind)?1:-1),Long::sum);
        }
        var terms=db.queryForList("SELECT t.* FROM accounting_party_terms t JOIN accounting_bank_accounts a ON a.id=t.account_id WHERE a.active AND a.currency='KRW'");
        var usedBanks=new HashSet<Long>();
        var handled=db.queryForList("SELECT DISTINCT CONCAT(direction,document_id) FROM accounting_link_events",String.class);
        for(var doc:docs){
            var p=doc.party;
            String reason="",candidate="";
            var plan=plans.stream().filter(x->x.id==doc.linked).findFirst().orElse(null);
            if(doc.invalid || doc.blocked || doc.amount<=0) reason=doc.invalid?"전송 상태·취소 확인":"수정 또는 수동 제외 확인";
            else if(p==null)reason="사업자번호·지점 확인";
            else if(doc.linked>0 && (plan==null || !p.equals(plan.party) || plan.amount!=doc.amount))reason="기존 연결 금액·거래처 확인";
            else if(plan!=null && plan.settled==doc.amount)continue;
            else if(plan==null && handled.contains(doc.dir+doc.id))reason="해제된 연결 · 자동 재연결 보류";
            if(!reason.isEmpty()){
                issues.add(new Issue(doc.dir,doc.id,doc.label,doc.amount,doc.item,reason,candidate,0,""));continue;
            }
            var term=terms.stream().filter(t->num(t,"party_id")==p.id() && doc.dir.equals(t.get("direction"))).findFirst().orElse(null);
            var target=YearMonth.from(doc.day).plusMonths(term==null?0:num(term,"month_offset"));
            var choices=plans.stream().filter(x->!x.used && x.dir.equals(doc.dir) && p.equals(x.party)
                && (x.day==null || YearMonth.from(x.day).equals(target))).toList();
            var other=docs.stream().filter(x->x!=doc && p.equals(x.party) && x.dir.equals(doc.dir) && !x.invalid
                && YearMonth.from(x.day).equals(YearMonth.from(doc.day))).toList();
            var available=banks.stream().filter(b->!usedBanks.contains(b.id) && b.party.equals(p) && b.dir.equals(doc.dir) && !b.day.isBefore(doc.day)
                && !b.day.isAfter(today())).toList();
            long balance=balances.getOrDefault(doc.dir+p.id(),0L);
            if(plan==null){
                var exact=choices.stream().filter(x->x.amount==doc.amount && x.day!=null).toList();
                if(exact.size()==1 && other.stream().noneMatch(x->x.amount==doc.amount)){
                    plan=exact.get(0);
                    if((plan.reviewed || plan.settled!=0) && plan.settled!=plan.amount){
                        reason="이미 검토한 계획";plan=null;
                    }else{
                        changes.add(new Change(doc.dir,doc.id,doc.label,doc.amount,"LINK",plan.id,0));
                        if(actor!=0)link(doc,plan,"LINK",actor);
                    }
                }else if(choices.size()==1 && choices.get(0).day!=null && other.isEmpty() && term!=null &&
                        yes(term,"adjust_amount") && choices.get(0).estimated && !choices.get(0).reviewed &&
                        choices.get(0).settled==0 && choices.get(0).account==num(term,"account_id")){
                    var x=choices.get(0);
                    changes.add(new Change(doc.dir,doc.id,doc.label,doc.amount,"ADJUST",x.id,0));
                    if(actor!=0)link(doc,x,"ADJUST",actor);
                    continue;
                }else if(choices.isEmpty() && other.isEmpty() && (term!=null || (available.size()==1 &&
                          !available.get(0).hint && balance==doc.amount && available.get(0).amount==doc.amount && YearMonth.from(available.get(0).day).equals(target)))
                          && plans.stream().noneMatch(x->p.equals(x.party)&&x.dir.equals(doc.dir)&&!x.used&&x.day!=null
                          && Math.abs(java.time.temporal.ChronoUnit.DAYS.between(doc.day,x.day))<=35 && x.amount==doc.amount)){
                    var paid=term==null?available.get(0):null;
                    var day=paid!=null?paid.day:target.atDay(Math.min(target.lengthOfMonth(),(int)num(term,"due_day")));
                    long account=paid!=null?paid.account:num(term,"account_id");
                    changes.add(new Change(doc.dir,doc.id,doc.label,doc.amount,"CREATE",0,0));
                    plan=create(doc,day,account,actor);
                }else{
                    reason=choices.isEmpty()?"결제 조건·계획 확인":exact.isEmpty()?"계획 금액·귀속월 확인":"동일 후보 중복";
                    candidate=choices.stream().map(x->"#"+x.id+" "+x.day+" "+x.amount+"원"+(x.settled>0?" (집행 내역 있음)":"")).collect(Collectors.joining(", "));
                }
            }
            if(plan!=null && plan.settled==doc.amount)continue;
            if(plan!=null && !available.isEmpty()){
                long left=doc.amount-plan.settled;
                var x=plan;
                var eligible=available.stream().filter(b->!b.hint && b.account==x.account && x.day!=null &&
                        Math.abs(java.time.temporal.ChronoUnit.DAYS.between(b.day,x.day))<=x.days).toList();
                if(!x.reviewed && left>0 && balance==left && eligible.size()==1 && available.size()==1 &&
                        (eligible.get(0).amount==left || (term!=null && eligible.get(0).amount<left)) && other.isEmpty() && choices.stream().noneMatch(y->y.id!=x.id && y.amount==left)){
                    var b=eligible.get(0);
                    usedBanks.add(b.id);
                    changes.add(new Change(doc.dir,doc.id,doc.label,b.amount,"PAY",x.id,b.id));
                    if(actor!=0)pay(doc,x,b,actor);
                }else{
                    reason="이월·분할·합산 또는 계좌 확인";
                    if(available.stream().anyMatch(Bank::hint))reason="개인명·추천 전용 적요 확인";
                }
            }
            if(!reason.isEmpty() && !available.isEmpty()){
                String bankInfo=available.stream().map(b->"#"+b.id+" "+b.day+" "+b.text+" "+b.amount+"원").collect(Collectors.joining(", "));
                if(plan!=null)candidate="계획 #"+plan.id;
                var due=docs.stream().filter(v->p.equals(v.party)&&v.dir.equals(doc.dir)&&v.amount>0&&!v.invalid&&!v.blocked
                    && plans.stream().noneMatch(planRow->planRow.id==v.linked && planRow.settled>0))
                    .sorted(Comparator.comparing(Doc::day).thenComparing(Doc::id)).toList();
                if(due.size()>1 && available.size()==1 && balance==available.get(0).amount && due.stream().mapToLong(Doc::amount).sum()==available.get(0).amount){
                    reason="합산 거래 배분 후보";
                    candidate=due.stream().map(v->"계산서 #"+v.id+" "+v.amount+"원").collect(Collectors.joining(" + "));
                }
                candidate+=(candidate.isEmpty()?"":" · ")+bankInfo+" · 원장 잔액 "+balance+"원";
                if(balance>doc.amount && available.stream().anyMatch(b->b.amount==doc.amount))
                    reason="이월 잔액과 당월 계산서 중 지급 대상 확인";
            }
            if(plan!=null && reason.isEmpty() && plan.day!=null && plan.day.isBefore(today()) && available.isEmpty())
                reason="예정일 경과 · 미정산 잔액 "+(doc.amount-plan.settled)+"원";
            if(!reason.isEmpty())issues.add(new Issue(doc.dir,doc.id,doc.label,doc.amount,doc.item,reason,candidate,p.id(),
                doc.dir.equals("IN") && available.size()==1 && available.get(0).hint && available.get(0).amount==doc.amount
                ?available.get(0).text:""));
        }
        return new Result(issues,changes);
    }
    private void event(Doc d,long plan,String action,Long allocation,Long old,long actor){
        db.update("INSERT INTO accounting_link_events(direction,document_id,plan_id,action,allocation_id,old_amount,actor) VALUES(?,?,?,?,?,?,?)",
                d.dir,d.id,plan,action,allocation,old,actor);
    }
    private void check(boolean result){
        if(!result)throw new IllegalArgumentException("연결 상태가 변경되었습니다. 새로고침 후 확인해 주세요.");
    }
    private void verify(Doc d){
        if(d.dir.equals("IN"))check(!db.queryForList("""
            SELECT id FROM accounting_tax_invoices WHERE id=? AND status='ISSUED' AND nts_state='4'
            AND deleted_at IS NULL AND total_amount=? AND customer_name=?
            AND NOT EXISTS(SELECT 1 FROM accounting_bank_transactions b WHERE b.review_invoice_id=accounting_tax_invoices.id)
            AND NOT EXISTS(SELECT 1 FROM accounting_tax_invoices c WHERE c.original_id=accounting_tax_invoices.id AND c.status='ISSUED' AND c.deleted_at IS NULL)
            FOR UPDATE
            """,d.id,d.amount,d.label).isEmpty());
        else check(!db.queryForList("""
            SELECT id FROM accounting_counterparty_ledger WHERE id=? AND amount=? AND counterparty=?
            AND NOT voided AND purchase_bank_id IS NULL AND NOT skip_plan_match FOR UPDATE
            """,d.id,d.amount,d.label).isEmpty());
    }
    private void link(Doc d,Plan p,String action,long user){
        verify(d);
        check(!db.queryForList("SELECT id FROM accounting_ledger_entries WHERE id=? AND version=? AND status<>'VOID' AND amount=? FOR UPDATE",p.id,p.version,p.amount).isEmpty());
        if(action.equals("ADJUST"))
            check(db.update("UPDATE accounting_ledger_entries SET amount=?,version=version+1,updated_by=? WHERE id=?",d.amount,user,p.id)==1);
        if(d.dir.equals("IN")){
            check(db.queryForList("SELECT ledger_entry_id FROM accounting_cash_plans WHERE invoice_id=?",d.id).isEmpty());
            ledger.linkInvoice(p.id,true,d.id,null,user);
        }else ledger.linkPurchasePlan(d.id,p.id,null,user);
        event(d,p.id,action,null,p.amount,user);
    }
    private Plan create(Doc d,LocalDate day,long account,long user){
        long id=0,version=0;
        if(user!=0){
            String title=d.party.name()+" "+d.item;
            var input=new CashPlanService.PlanInput(title.substring(0,Math.min(150,title.length())),d.dir,
                BigDecimal.valueOf(d.amount),day,account,d.party.name(),"세금계산서","CONFIRMED",
                "계산서 자동 연결 #"+d.id,1,false,null,null,0,uuid());
            id=((Number)((List<?>)cash.create(input,user).get("ids")).get(0)).longValue();
            version=db.queryForObject("SELECT version FROM accounting_ledger_entries WHERE id=?",Long.class,id);
        }
        var plan=new Plan(id,d.dir,d.party,day,d.amount,account,0,false,false,version,false,10);
        if(user!=0)link(d,plan,"CREATE",user);
        return plan;
    }
    private void pay(Doc d,Plan p,Bank b,long user){
        verify(d);
        check(!db.queryForList("""
            SELECT id FROM accounting_bank_transactions WHERE id=? AND classification='UNCLASSIFIED'
            AND NOT reviewed_without_plan AND review_version=0 AND original_ledger_id IS NULL
            AND bank_account_id=? AND (deposit_amount+withdraw_amount)=? AND description <=> ?
            AND linked_transaction_id IS NULL AND transfer_group_key IS NULL
            AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger WHERE purchase_bank_id=? AND NOT voided)
            AND NOT EXISTS(SELECT 1 FROM accounting_payment_allocations WHERE bank_transaction_id=?) FOR UPDATE
            """,b.id,b.account,b.amount,b.text,b.id,b.id).isEmpty());
        check(!db.queryForList("SELECT ledger_entry_id FROM accounting_cash_plans WHERE ledger_entry_id=? AND NOT execution_reviewed AND NOT execution_confirmed FOR UPDATE",p.id).isEmpty());
        if(d.dir.equals("IN"))check(!db.queryForList("SELECT ledger_entry_id FROM accounting_cash_plans WHERE ledger_entry_id=? AND invoice_id=? FOR UPDATE",p.id,d.id).isEmpty());
        else check(!db.queryForList("SELECT id FROM accounting_counterparty_ledger WHERE id=? AND purchase_cash_plan_id=? FOR UPDATE",d.id,p.id).isEmpty());
        var item=new CashPlanController.AllocationItem(b.id,BigDecimal.valueOf(b.amount),uuid());
        if(p.settled+b.amount<p.amount)
            cash.allocate(p.id,new CashPlanController.Allocation(b.id,BigDecimal.valueOf(b.amount),(int)p.version,uuid()),user);
        else cash.confirmExecution(p.id,new CashPlanService.ReviewInput((int)p.version,true,"계산서·계좌·거래처·잔액 일치",List.of(item)),user);
        Long id=db.queryForObject("SELECT id FROM accounting_payment_allocations WHERE ledger_entry_id=? AND bank_transaction_id=? AND status='CONFIRMED'",Long.class,p.id,b.id);
        event(d,p.id,"PAY",id,null,user);
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void undo(long id,long actor){
        lock();
        var r=db.queryForMap("SELECT * FROM accounting_link_events WHERE id=? AND reversed_at IS NULL FOR UPDATE",id);
        long plan=num(r,"plan_id"), doc=num(r,"document_id");
        check(db.queryForList("SELECT id FROM accounting_link_events WHERE plan_id=? AND id>? AND reversed_at IS NULL",plan,id).isEmpty());
        var e=db.queryForMap("SELECT version,amount FROM accounting_ledger_entries WHERE id=? AND status<>'VOID' FOR UPDATE",plan);
        String action=r.get("action").toString();
        if(action.equals("PAY"))cash.unlink(plan,num(r,"allocation_id"),actor);
        else {
            boolean sale="IN".equals(r.get("direction"));
            if(sale) ledger.linkInvoice(plan,true,null,doc,actor);
            else {
                ledger.linkPurchasePlan(doc,null,plan,actor);
                db.update("UPDATE accounting_counterparty_ledger SET skip_plan_match=TRUE WHERE id=?",doc);
            }
            if(action.equals("CREATE")){
                check(!db.queryForList("SELECT id FROM accounting_ledger_entries WHERE id=? AND memo=? AND version<=4 FOR UPDATE",
                    plan,"계산서 자동 연결 #"+doc).isEmpty());
                cash.cancel(plan,(int)num(e,"version"),actor);
            }
            if(action.equals("ADJUST")){
                check(db.queryForList("SELECT id FROM accounting_payment_allocations WHERE ledger_entry_id=? AND status='CONFIRMED'",plan).isEmpty());
                db.update("UPDATE accounting_ledger_entries SET amount=?,version=version+1,updated_by=? WHERE id=?",r.get("old_amount"),actor,plan);
            }
        }
        db.update("UPDATE accounting_link_events SET reversed_at=NOW(),reversed_by=? WHERE id=?",actor,id);
    }
}
