package com.pentaworks.intranet.accounting;

import java.util.*;
import java.math.BigDecimal;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/equipment")
public class EquipmentController {
    private final JdbcTemplate db;
    private final AccountingService accounting;
    private final ObjectMapper mapper;
    public EquipmentController(JdbcTemplate db,AccountingService accounting,ObjectMapper mapper){
        this.db=db;this.accounting=accounting;this.mapper=mapper;
    }
    private static final String DOCS="""
SELECT d.*,k.equipment_id,k.category FROM (
 SELECT id,'OUT' direction,DATE_FORMAT(entry_date,'%Y-%m-%d') day,counterparty party,description item,amount,vat,tax_type,deductible,deduction_reviewed
 FROM accounting_counterparty_ledger WHERE kind='PURCHASE' AND purchase_approval IS NOT NULL AND NOT voided
 UNION ALL
 SELECT id,'IN',DATE_FORMAT(write_date,'%Y-%m-%d'),customer_name,CONVERT(JSON_VALUE(document_json,'$.items[0].name') USING utf8mb4) COLLATE utf8mb4_unicode_ci,total_amount,tax_amount,CAST(JSON_VALUE(document_json,'$.taxType') AS SIGNED),0,0
 FROM accounting_tax_invoices WHERE status='ISSUED' AND deleted_at IS NULL AND environment<>'test' AND nts_state='4'
 ) d LEFT JOIN accounting_equipment_links k ON k.direction=d.direction AND k.document_id=d.id
        """;
    @GetMapping
    public Object list(){
        return Map.of("items",db.queryForList("SELECT id,title,quote,sale_type,version FROM accounting_equipment ORDER BY id DESC"),
                      "documents",db.queryForList(DOCS+" ORDER BY d.day DESC,d.id DESC"));
    }
    record Edit(long id,int version,String title,Long quote,int saleType,String action,String direction,long doc,String category){}
    record Review(long id,int version,Boolean deductible){}
    private void check(boolean ok){
        if(!ok)throw new IllegalArgumentException("입력값과 최신 연결 상태를 확인해 주세요.");
    }
    private void audit(long user,String type,long id,Object old,Object value)throws Exception{
        db.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,'UPDATE',?,?,?,?)",
            user,type,id,mapper.writeValueAsString(old),mapper.writeValueAsString(value));
    }
    @PostMapping("/deduction") @Transactional(rollbackFor=Exception.class)
    public Object review(@RequestBody Review r,Authentication auth)throws Exception{
        long user=accounting.user(auth.getName());
        var old=db.queryForMap("SELECT deductible,deduction_reviewed FROM accounting_counterparty_ledger WHERE id=? FOR UPDATE",r.id);
        check(r.deductible!=null && db.update("""
            UPDATE accounting_counterparty_ledger SET deductible=?,deduction_reviewed=1,updated_by=?,version=version+1
            WHERE id=? AND version=? AND kind='PURCHASE' AND purchase_approval IS NOT NULL AND NOT voided AND tax_type=1 AND vat<>0
            """,r.deductible,user,r.id,r.version)==1);
        audit(user,"PURCHASE_VAT",r.id,old,r);
        return Map.of("ok",true);
    }
    @PostMapping @Transactional(rollbackFor=Exception.class)
    public Object edit(@RequestBody Edit r,Authentication auth)throws Exception{
        long user=accounting.user(auth.getName()),id=r.id;
        var old=db.queryForList("SELECT title,quote,sale_type,version FROM accounting_equipment WHERE id=? FOR UPDATE",id);
        if(id!=0)check(db.update("UPDATE accounting_equipment SET updated_by=?,version=version+1 WHERE id=? AND version=?",user,id,r.version)==1);
        if("save".equals(r.action)){
            check(r.title!=null&&!r.title.isBlank()&&r.title.length()<=160&&r.saleType>=1&&r.saleType<=3&&(r.quote==null||r.quote>=0&&r.quote<=999999999999999L));
            if(id==0){
                db.update("INSERT INTO accounting_equipment(title,quote,sale_type,updated_by) VALUES(?,?,?,?)",r.title.trim(),r.quote,r.saleType,user);
                id=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
            }else db.update("UPDATE accounting_equipment SET title=?,quote=?,sale_type=? WHERE id=?",r.title.trim(),r.quote,r.saleType,id);
        }else if("link".equals(r.action)){
            check(id>0&&("IN".equals(r.direction)?"매출".equals(r.category):"OUT".equals(r.direction)&&List.of("장비 매입","철거비","운송비","수리비","설치비","기타").contains(r.category)));
            check(db.queryForList(DOCS+" WHERE d.direction=? AND d.id=? AND k.equipment_id IS NULL",r.direction,r.doc).size()==1);
            check(db.update("INSERT IGNORE INTO accounting_equipment_links VALUES(?,?,?,?,?)",id,r.direction,r.doc,r.category,user)==1);
        }else check("unlink".equals(r.action)&&db.update("DELETE FROM accounting_equipment_links WHERE equipment_id=? AND direction=? AND document_id=? AND category=?",id,r.direction,r.doc,r.category)==1);
        audit(user,"EQUIPMENT",id,old,r);
        return Map.of("id",id);
    }
}
