package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

final class ResearchStatement {
    record Expense(long id,String day,String vendor,long amount,String items,boolean overseas,
                   String purpose,String issuer,String aliases,BigDecimal usd,boolean allowMissing) {}
    record Card(long id,String day,String vendor,long amount,String issuer,BigDecimal foreign,String currency,String raw,boolean billed) {}
    record Match(Expense expense,Card card,String items) {}
    private static String key(String value){
        return Normalizer.normalize(value,Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
            .replace("주식회사","").replace("(주)","").replaceAll("[^a-z0-9가-힣一-龥]","");
    }
    private static final Pattern USD=Pattern.compile("(?i)USD\\s*([0-9]+(?:\\.[0-9]{1,2})?)(?![0-9.,]\\d)");
    private static BigDecimal expected(Expense e){
        if(e.usd!=null)return e.usd;
        var m=USD.matcher(e.purpose);
        if(!m.find())return null;
        var value=new BigDecimal(m.group(1));
        return m.find()?null:value;
    }
    static boolean matches(Expense e,Card c,ObjectMapper mapper){
        if(!e.day.equals(c.day)||e.issuer!=null&&!e.issuer.equals(c.issuer))return false;
        String vendor=key(e.vendor),merchant=key(c.vendor);
        boolean tao=e.overseas&&(vendor.startsWith("타오바오")||vendor.startsWith("taobao"))
            &&Set.of("worldtaobaocom","taobaocom","taobao","타오바오").contains(merchant);
        boolean alias=e.aliases!=null&&Arrays.stream(e.aliases.split(",")).map(ResearchStatement::key).anyMatch(merchant::equals);
        if(merchant.length()<2||!(tao||alias||vendor.equals(merchant)))return false;
        if(e.amount>0&&e.amount!=c.amount)return false;
        if(!e.overseas)return e.amount>0;
        BigDecimal usd=expected(e);
        if(c.foreign!=null)return usd!=null&&"USD".equalsIgnoreCase(c.currency)&&usd.compareTo(c.foreign)==0;
        if(c.currency!=null&&!"USD".equalsIgnoreCase(c.currency))return false;
        try{
            var raw=mapper.readTree(c.raw);
            for(String k:List.of("미화금액","이용금액(USD)","해외이용금액(USD)","USD","달러금액")){
                String value=raw.path(k).asText("").replace(",","").strip();
                if(!value.isEmpty())return usd!=null&&usd.compareTo(new BigDecimal(value))==0;
            }
            if(raw.hasNonNull("외화금액")||raw.hasNonNull("현지금액"))return false;
        }catch(Exception malformed){return false;}
        if(e.amount>0)return true;
        // Only an explicitly reviewed purchase can use a KRW-only statement.
        // Range rejects implausible charges; never compute the booked amount from it.
        return tao && e.allowMissing && usd!=null && c.amount>=usd.doubleValue()*1000 && c.amount<=usd.doubleValue()*1900;
    }
    static String fill(Expense e,Card card,ObjectMapper mapper){
        try{
            var items=mapper.readTree(e.items);
            if(!items.isArray()||items.isEmpty())return null;
            long sum=0;
            ObjectNode pending=null;
            for(var item:items){
                if(!item.path("amount").isIntegralNumber())return null;
                long amount=item.get("amount").longValue();
                if(amount<0||amount==0&&pending!=null)return null;
                if(amount==0)pending=(ObjectNode)item;
                sum=Math.addExact(sum,amount);
            }
            if(pending==null)return sum==card.amount?e.items:null;
            if(e.amount!=0||sum>=card.amount)return null;
            pending.put("amount",card.amount-sum);
            return mapper.writeValueAsString(items);
        }catch(Exception invalid){return null;}
    }
    static List<Match> select(List<Expense> expenses,List<Card> cards,Set<Long> incoming,ObjectMapper mapper){
        var possible=new ArrayList<Match>();
        var counts=new HashMap<Long,Integer>();
        for(var e:expenses){
            var options=cards.stream().filter(c->matches(e,c,mapper)).toList();
            for(var c:options)counts.merge(c.id,1,Integer::sum);
            if(options.size()!=1)continue;
            var c=options.get(0);
            if(e.allowMissing && c.foreign==null && cards.stream().anyMatch(other->
                !other.equals(c)&&other.day.equals(c.day)&&key(other.vendor).equals(key(c.vendor))))continue;
            if(!incoming.contains(c.id)||!c.billed)continue;
            var items=fill(e,c,mapper);
            if(items!=null)possible.add(new Match(e,c,items));
        }
        return possible.stream().filter(m->counts.get(m.card.id)==1).toList();
    }
    static int link(JdbcTemplate db,ObjectMapper mapper,Set<Long> incoming,long user,long upload){
        if(incoming.isEmpty()||db.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version='079_research_statement'",Integer.class)==0)return 0;
        var expenses=db.query("""
            SELECT e.*,r.issuer,r.merchant_pattern,r.expected_usd,r.allow_missing_fx
            FROM research_expenses e LEFT JOIN research_statement_rules r ON r.expense_id=e.id
            WHERE e.card_transaction_id IS NULL AND e.status='작성 중' AND e.deduction='검토 전'
              AND COALESCE(r.disabled,0)=0 ORDER BY e.id FOR UPDATE
            """,(r,i)->new Expense(r.getLong("id"),r.getString("purchased"),r.getString("vendor"),r.getLong("amount"),
                r.getString("items"),r.getBoolean("overseas"),r.getString("purpose"),r.getString("issuer"),
                r.getString("merchant_pattern"),r.getBigDecimal("expected_usd"),r.getBoolean("allow_missing_fx")));
        if(expenses.isEmpty())return 0;
        var cards=db.query("""
            SELECT t.id,t.approval_date,t.merchant_name,%s charge,c.issuer,t.foreign_amount,t.foreign_currency,t.raw_payload,t.billed_amount
            FROM accounting_card_transactions t JOIN accounting_cards c ON c.id=t.card_id
            WHERE t.approval_date IN (SELECT purchased FROM research_expenses WHERE card_transaction_id IS NULL)
              AND t.source_sheet<>'BC_HISTORY_BILL' AND COALESCE(t.approval_cancel_amount,0)=0 AND COALESCE(t.purchase_cancel_amount,0)=0
              AND NOT EXISTS(SELECT 1 FROM research_expenses e WHERE e.card_transaction_id=t.id)
              AND %s
            """.formatted(ResearchCards.AMOUNT,ResearchCards.ELIGIBLE),
            (r,i)->new Card(r.getLong("id"),r.getString("approval_date"),r.getString("merchant_name"),r.getLong("charge"),
                r.getString("issuer"),r.getBigDecimal("foreign_amount"),r.getString("foreign_currency"),r.getString("raw_payload"),r.getObject("billed_amount")!=null));
        int linked=0;
        for(var m:select(expenses,cards,incoming,mapper)){
            var c=m.card;var e=m.expense;
            linked+=db.update("""
                UPDATE research_expenses SET card_transaction_id=?,amount=?,items=?,edited_by=?,edited_at=NOW(),version=version+1
                WHERE id=? AND card_transaction_id IS NULL
                """,c.id,c.amount,m.items,user,e.id);
            db.update("""
                INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value)
                VALUES(?,'UPDATE','RESEARCH_EXPENSE',?,JSON_OBJECT('amount',?,'items',?),
                JSON_OBJECT('card_transaction_id',?,'amount',?,'upload',?,'automatic',1))
                """,user,e.id,e.amount,e.items,c.id,c.amount,upload);
        }
        return linked;
    }
}
