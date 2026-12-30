package com.pentaworks.intranet.accounting;

import java.util.*;
import java.math.BigDecimal;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/financing")
public class FinancingController {
    private final JdbcTemplate db;
    private final AccountingService accounting;
    private final ObjectMapper mapper;
    public FinancingController(JdbcTemplate db,AccountingService accounting,ObjectMapper mapper){
        this.db=db;this.accounting=accounting;this.mapper=mapper;
    }
    private static final String eligible="""
        b.trans_at>='2026-01-01' AND ba.currency='KRW' AND b.classification IN ('NORMAL','UNCLASSIFIED','FINANCING')
        AND b.original_ledger_id IS NULL AND b.review_invoice_id IS NULL AND b.receipt_party IS NULL
        AND b.linked_transaction_id IS NULL AND b.transfer_group_key IS NULL
        AND NOT b.reviewed_without_plan AND (b.deposit_amount>0)<>(b.withdraw_amount>0)
        AND NOT EXISTS(SELECT 1 FROM accounting_counterparty_ledger l WHERE l.purchase_bank_id=b.id AND NOT l.voided)
        AND NOT EXISTS(SELECT 1 FROM accounting_payment_allocations a LEFT JOIN accounting_cash_plans p
          ON p.ledger_entry_id=a.ledger_entry_id WHERE a.bank_transaction_id=b.id AND a.status='CONFIRMED'
          AND (COALESCE(p.category_name,'') NOT IN ('이자','가수금','차입금') OR p.invoice_id IS NOT NULL
          OR a.allocated_amount<>b.deposit_amount+b.withdraw_amount))
        """;
    @GetMapping
    public Object list(@RequestParam(defaultValue="") String search){
        String term=search.strip();
        var rows=db.queryForList("""
            SELECT b.id,DATE_FORMAT(b.trans_at,'%Y-%m-%d') day,b.description,ba.alias account,b.user_memo,
              b.deposit_amount incoming,b.withdraw_amount outgoing,b.review_version rev,
              f.kind,f.lender,f.principal,f.interest,f.note,
              (SELECT GROUP_CONCAT(e.title) FROM accounting_payment_allocations a JOIN accounting_ledger_entries e
                ON e.id=a.ledger_entry_id WHERE a.bank_transaction_id=b.id AND a.status='CONFIRMED') plan
            FROM accounting_bank_transactions b JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id
            LEFT JOIN accounting_financing f ON f.bank_id=b.id
            WHERE f.bank_id IS NOT NULL OR (
            """+eligible+"""
            AND ((?<>'' AND LOCATE(?,CONCAT_WS(' ',b.description,b.user_memo,b.counterparty_text))>0)
            OR b.description REGEXP '가수금|차입금|대출금|^이자-|^조재영$|^정영빈$|^신명준$|우리금융캐피탈|오케이저축은행|농협마통'
            OR b.classification='FINANCING' OR EXISTS(SELECT 1 FROM accounting_payment_allocations a WHERE
              a.bank_transaction_id=b.id AND a.status='CONFIRMED')))
            ORDER BY b.trans_at DESC,b.id DESC
            """,term,term);
        return Map.of("rows",rows,"opening",db.queryForList("SELECT lender,kind,amount FROM accounting_financing_opening"),
            "accounts",db.queryForList("SELECT id,alias FROM accounting_bank_accounts WHERE active AND currency='KRW'"),
            "plans",db.queryForList("""
              SELECT e.id,e.title,DATE_FORMAT(e.planned_date,'%Y-%m-%d') day,e.amount,p.category_name,ba.alias account
              FROM accounting_ledger_entries e JOIN accounting_cash_plans p ON e.id=p.ledger_entry_id
              LEFT JOIN accounting_bank_accounts ba ON ba.id=e.planned_bank_account_id
              WHERE e.status='PLANNED' AND NOT p.execution_confirmed AND p.category_name IN ('이자','가수금','차입금')
              ORDER BY e.planned_date,e.id
              """));
    }
    record Entry(long id,int rev,String kind,String lender,long principal,long interest,String note,long amount){}
    static void check(boolean ok){if(!ok)throw new IllegalArgumentException("거래 상태와 금액을 확인하고 새로고침해주세요.");}
    static void validate(String kind,String lender,long principal,long interest,long amount,boolean incoming){
        check(Set.of("ADVANCE","LOAN").contains(kind)&&!lender.isBlank()&&lender.length()<=100);
        check(amount>0 && principal>=0 && principal<=amount && interest==amount-principal && (!incoming||interest==0));
    }
    private void audit(long id,long user,Object old,Object value) throws Exception{
        db.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE','FINANCING',?,?,?)",
            user,id,mapper.writeValueAsString(old),mapper.writeValueAsString(value));
    }
    @PostMapping
    @Transactional(rollbackFor=Exception.class)
    public Object update(@RequestBody Entry in,Authentication auth) throws Exception {
        long user=accounting.user(auth.getName());
        var b=db.queryForMap("SELECT * FROM accounting_bank_transactions WHERE id=? FOR UPDATE",in.id());
        check(((Number)b.get("review_version")).intValue()==in.rev());
        var old=db.queryForList("SELECT * FROM accounting_financing WHERE bank_id=? FOR UPDATE",in.id());
        if("UNDO".equals(in.kind())){
            check(old.size()==1);
            db.update("""
                UPDATE accounting_bank_transactions b JOIN accounting_financing f ON b.id=f.bank_id
                SET b.classification=f.prev_class,b.reviewed_without_plan=0,b.review_version=b.review_version+1,
                b.review_note=f.prev_note,b.reviewed_by=NULL,b.reviewed_at=NULL WHERE b.id=? AND f.managed
                """,in.id());
            db.update("DELETE FROM accounting_financing WHERE bank_id=?",in.id());
        }else{
            check(old.isEmpty() && in.note().length()<=500);
            check(!db.queryForList("SELECT b.id FROM accounting_bank_transactions b JOIN accounting_bank_accounts ba ON ba.id=b.bank_account_id WHERE b.id=? AND "+eligible+" FOR UPDATE",in.id()).isEmpty());
            long deposit=((BigDecimal)b.get("deposit_amount")).longValueExact();
            long amount=deposit+((BigDecimal)b.get("withdraw_amount")).longValueExact();
            check(amount==in.amount());
            boolean ignore="IGNORE".equals(in.kind());
            if(!ignore)validate(in.kind(),in.lender(),in.principal(),in.interest(),amount,deposit>0);
            boolean manage=!ignore&&db.queryForList("SELECT id FROM accounting_payment_allocations WHERE bank_transaction_id=? AND status='CONFIRMED'",in.id()).isEmpty();
            db.update("""
                INSERT INTO accounting_financing(bank_id,lender,kind,principal,interest,note,prev_class,prev_note,managed,created_by)
                VALUES(?,?,?,?,?,?,?,?,?,?)
                """,in.id(),ignore?"":in.lender().strip(),in.kind(),ignore?0:in.principal(),ignore?0:in.interest(),in.note(),b.get("classification"),b.get("review_note"),manage,user);
            if(manage)db.update("""
                UPDATE accounting_bank_transactions SET classification='FINANCING',reviewed_without_plan=1,
                review_version=review_version+1,review_note=?,reviewed_by=?,reviewed_at=NOW(6) WHERE id=?
                ""","차입금·가수금 관리 · "+in.lender(),user,in.id());
        }
        audit(in.id(),user,old,in);
        return Map.of("ok",true);
    }
    record Opening(String lender,String kind,long amount,Long previous){}
    @PostMapping("/opening")
    @Transactional(rollbackFor=Exception.class)
    public Object opening(@RequestBody Opening in,Authentication auth) throws Exception {
        long user=accounting.user(auth.getName());
        check(in.amount()>=0 && !in.lender().isBlank() && in.lender().length()<=100 && Set.of("ADVANCE","LOAN").contains(in.kind()));
        if(in.previous()==null)db.update("INSERT INTO accounting_financing_opening(lender,kind,amount,updated_by) VALUES(?,?,?,?)",in.lender().strip(),in.kind(),in.amount(),user);
        else check(db.update("UPDATE accounting_financing_opening SET amount=?,updated_by=? WHERE lender=? AND kind=? AND amount=?",in.amount(),user,in.lender(),in.kind(),in.previous())==1);
        audit(0,user,in.previous(),in);
        return Map.of("ok",true);
    }
}
