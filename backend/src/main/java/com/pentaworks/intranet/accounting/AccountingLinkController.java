package com.pentaworks.intranet.accounting;

import java.util.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/links")
public class AccountingLinkController {
    private final JdbcTemplate db;
    private final AccountingService accounting;
    private final AccountingLinks links;
    private final ObjectMapper mapper;
    public AccountingLinkController(JdbcTemplate db,AccountingService accounting,AccountingLinks links,ObjectMapper mapper){
        this.db=db;this.accounting=accounting;this.links=links;this.mapper=mapper;
    }
    @GetMapping
    public Object summary(){
        return Map.of("review",links.process(0),"history",db.queryForList("""
            SELECT h.id,h.direction,h.document_id,h.plan_id,h.action,h.reversed_at,h.created_at,e.title,e.amount,
                   a.bank_transaction_id,a.allocated_amount,h.old_amount
            FROM accounting_link_events h JOIN accounting_ledger_entries e ON e.id=h.plan_id
            LEFT JOIN accounting_payment_allocations a ON a.id=h.allocation_id
            ORDER BY h.id DESC LIMIT 150
            """));
    }
    @GetMapping("/parties")
    public Object parties(){
        var parties=db.queryForList("SELECT id,name,business_no FROM accounting_counterparties WHERE active ORDER BY name");
        var directory=new PartyDirectory(db);
        var counts=new HashMap<Long,Integer>();
        var months=new HashMap<Long,Set<String>>();
        for(var row:db.queryForList("""
            SELECT counterparty,NULL AS biz,entry_date AS dt FROM accounting_original_ledger
              WHERE exclusion_reason IS NULL AND kind IN ('SALE','PURCHASE') AND entry_date<'2026-12-01'
            UNION ALL SELECT customer_name,customer_business_no,write_date FROM accounting_tax_invoices
              WHERE write_date>='2026-12-01' AND environment<>'test' AND status='ISSUED'
                AND deleted_at IS NULL AND nts_state='4' AND original_id IS NULL
            UNION ALL SELECT counterparty,NULL,entry_date FROM accounting_counterparty_ledger
              WHERE entry_date>='2026-12-01' AND kind='PURCHASE' AND NOT voided AND purchase_approval IS NOT NULL
            """)){
            var party=directory.invoice(row.get("counterparty"),row.get("biz"));
            if(party==null)continue;
            counts.merge(party.id(),1,Integer::sum);
            months.computeIfAbsent(party.id(),k->new HashSet<>()).add(row.get("dt").toString().substring(0,7));
        }
        for(var party:parties){
            long id=((Number)party.get("id")).longValue();
            party.put("transactions",counts.getOrDefault(id,0));
            party.put("months",months.getOrDefault(id,Set.of()).size());
        }
        return Map.of("parties",parties,
          "aliases",db.queryForList("SELECT party_id,role,label FROM accounting_party_aliases ORDER BY role,label"),
          "terms",db.queryForList("SELECT * FROM accounting_party_terms"),
          "accounts",db.queryForList("SELECT id,alias FROM accounting_bank_accounts WHERE active AND currency='KRW'"));
    }
    @PostMapping("/run")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object run(Authentication auth){return links.process(accounting.user(auth.getName()));}
    @PostMapping("/undo/{id}")
    public void undo(@PathVariable long id,Authentication auth){links.undo(id,accounting.user(auth.getName()));}

    public record Edit(long id,String name,String business,String aliases,String hints,String bank,String depositors,String revision){}
    private void require(boolean valid,String message){if(!valid)throw new IllegalArgumentException(message);}
    private void audit(long party,Object before,Object after,Authentication auth) throws Exception{
        db.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE','PARTY_LINK',?,?,?)",
            accounting.user(auth.getName()),party,mapper.writeValueAsString(before),mapper.writeValueAsString(after));
    }
    @PostMapping("/parties")
    @Transactional(rollbackFor=Exception.class)
    public long save(@RequestBody Edit edit,Authentication auth) throws Exception {
        links.lock();
        long id=edit.id();
        var name=edit.name().strip();
        String business=Objects.toString(edit.business(),"").replace("-","").strip();
        require(name.length()>=2 && name.length()<=200 && !PartyDirectory.excluded(name),"거래처명과 제외 대상을 확인해주세요.");
        require(business.isEmpty()||business.matches("[0-9]{10}"),"사업자번호 10자리를 확인해주세요.");
        if(!business.isEmpty())require(db.queryForList("SELECT id FROM accounting_counterparties WHERE business_no=? AND id<>?",business,id).isEmpty(),"이미 등록된 사업자번호입니다.");
        var before=db.queryForList("SELECT p.name,p.business_no,a.role,a.label FROM accounting_counterparties p LEFT JOIN accounting_party_aliases a ON a.party_id=p.id WHERE p.id=? ORDER BY a.role,a.label",id);
        if(id==0){
            db.update("INSERT INTO accounting_counterparties(name,party_type,business_no) VALUES(?,'OTHER',NULLIF(?,''))",name,business);
            id=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        }else{
            require(!before.isEmpty()&&name.equals(before.get(0).get("name")),"기준 거래처명을 확인해주세요.");
            String old=Objects.toString(before.get(0).get("business_no"),"");
            String revision=old+before.stream().map(a->"|"+a.get("role")+":"+a.get("label")).reduce("",String::concat);
            require(revision.equals(edit.revision()),"다른 사용자가 변경했습니다. 새로고침해주세요.");
            db.update("UPDATE accounting_counterparties SET business_no=NULLIF(?,'') WHERE id=?",business,id);
            db.update("DELETE FROM accounting_party_aliases WHERE party_id=?",id);
        }
        var values=new LinkedHashMap<String,String>();
        values.put("NAME",name+","+edit.aliases());values.put("BANK",edit.bank());require(edit.depositors()!=null,"새로고침 후 저장해주세요.");
        values.put("DEPOSITOR",edit.depositors());values.put("HINT",edit.hints());
        Set<String> seen=new HashSet<>();
        for(var entry:values.entrySet())for(String part:entry.getValue().split("[,，\\n]")){
            String label=part.strip(),key=PartyDirectory.key(label);
            if(label.isEmpty()||!seen.add(key))continue;
            require(key.length()>=2 && label.length()<=200 && seen.size()<=40 && !PartyDirectory.excluded(label),"별칭은 2~200자, 최대 40개입니다. 제외 대상은 등록할 수 없습니다.");
            require(db.queryForList("SELECT party_id FROM accounting_party_aliases WHERE alias_key=?",key).isEmpty(),label+"은 이미 다른 거래처에 등록되어 있습니다.");
            db.update("INSERT INTO accounting_party_aliases(alias_key,party_id,label,role) VALUES(?,?,?,?)",key,id,label,entry.getKey());
        }
        audit(id,before,edit,auth);
        return id;
    }
    public record Terms(long id,String direction,long account,int offset,int day,boolean adjust){}
    @PostMapping("/terms")
    @Transactional(rollbackFor=Exception.class)
    public void terms(@RequestBody Terms input,Authentication auth) throws Exception {
        links.lock();
        require(Set.of("IN","OUT").contains(input.direction()) && input.offset()>=0 && input.offset()<=3 &&
            input.day()>=1 && input.day()<=31,"결제 조건을 확인해주세요.");
        var before=db.queryForList("SELECT * FROM accounting_party_terms WHERE party_id=? AND direction=?",input.id(),input.direction());
        db.update("DELETE FROM accounting_party_terms WHERE party_id=? AND direction=?",input.id(),input.direction());
        if(input.account()!=0){
            require(!db.queryForList("SELECT id FROM accounting_bank_accounts WHERE id=? AND active AND currency='KRW'",input.account()).isEmpty(),"원화 계좌를 선택해주세요.");
            db.update("INSERT INTO accounting_party_terms(party_id,direction,account_id,month_offset,due_day,adjust_amount) VALUES(?,?,?,?,?,?)",
                input.id(),input.direction(),input.account(),input.offset(),input.day(),input.adjust());
        }
        audit(input.id(),before,input,auth);
    }
}
