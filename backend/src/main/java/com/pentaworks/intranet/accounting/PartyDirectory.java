package com.pentaworks.intranet.accounting;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;

final class PartyDirectory {
    record Party(long id,String name,String business) {}
    final Map<String,Party> names=new HashMap<>(), bank=new HashMap<>(), depositors=new HashMap<>(), hints=new HashMap<>(), business=new HashMap<>();
    final Map<Long,List<String>> words=new HashMap<>();
    final Set<String> ambiguous=new HashSet<>();
    static String key(Object o) {
        return Objects.toString(o,"").toLowerCase(Locale.ROOT)
            .replace("주식회사","").replace("(주)","").replace("㈜","").replaceAll("(?U)\\s+","");
    }
    static boolean excluded(Object o) {
        String n=key(o);
        return n.startsWith("s신경") || n.startsWith("에스신경");
    }
    static boolean ready(JdbcTemplate db){
        return Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version='074_party_links')",Boolean.class));
    }
    PartyDirectory(JdbcTemplate db) {
        if(!ready(db))return;
        for(var a:db.queryForList("""
            SELECT p.id,p.name,p.business_no,a.label,a.role FROM accounting_counterparties p
            JOIN accounting_party_aliases a ON p.id=a.party_id WHERE p.active ORDER BY p.id,a.role,a.label
            """)) {
            String label=a.get("label").toString();
            Party p=new Party(((Number)a.get("id")).longValue(),(String)a.get("name"),Objects.toString(a.get("business_no"),""));
            if(excluded(label)||excluded(p.name()))continue;
            if(!p.business().isBlank()){
                var old=business.put(p.business(),p);
                if(old!=null && !old.equals(p))ambiguous.add(p.business());
            }
            if("NAME".equals(a.get("role")))names.put(key(label),p);
            if("DEPOSITOR".equals(a.get("role")))depositors.put(label.strip(),p);
            else if(!"HINT".equals(a.get("role")))bank.put(key(label),p);
            else hints.put(key(label),p);
            words.computeIfAbsent(p.id(),k->new ArrayList<>()).add(label);
        }
        ambiguous.forEach(business::remove);
    }
    Party bankParty(String text,long deposit,long withdrawal){
        var personal=depositors.get(text.strip());
        if(personal!=null)return deposit>0 && withdrawal==0?personal:null;
        return bank.get(key(text));
    }
    Party find(Object value){return names.get(key(value));}
    Party invoice(Object name,Object number) {
        if(excluded(name))return null;
        var p=find(name);
        String no=Objects.toString(number,"");
        if(no.isBlank())return p;
        if(ambiguous.contains(no))return null;
        var byNumber=business.get(no);
        if(p!=null && ((!p.business().isBlank()&&!no.equals(p.business())) || (byNumber!=null&&!p.equals(byNumber))))return null;
        return byNumber==null?p:byNumber;
    }
    void normalize(List<Map<String,Object>> rows){
        for(var row:rows){
            var p=invoice(row.get("counterparty"),row.get("business_no"));
            if(p!=null){row.put("counterparty",p.name());row.put("party_id",p.id());}
        }
    }
    void enrich(Map<String,Object> plan) {
        var party=find(plan.get("counterparty_name"));
        if(party==null)party=find(plan.get("title"));
        if(party==null)return;
        plan.put("party_id",party.id());
        plan.put("shared_keywords",words.get(party.id()));
    }
}
