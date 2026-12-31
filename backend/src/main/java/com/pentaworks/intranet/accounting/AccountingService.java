package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AccountingService {
    public List<Map<String,Object>> cardSpending(int year) {
        requireSchema();
        if(year < 1900 || year > 9998) throw new IllegalArgumentException("연도를 확인해주세요.");
        var start = LocalDate.of(year, 1, 1);
        return jdbc.queryForList("""
            SELECT MONTH(COALESCE(d.billing_month,t.approval_date)) AS periodMonth,
                   t.merchant_name AS merchant, t.card_id AS cardId, COUNT(*) AS qty,
                   SUM(COALESCE(t.billed_amount,t.net_purchase_amount,t.net_approval_amount,0)) AS spend
            FROM accounting_card_transactions t
            LEFT JOIN accounting_card_cash_details d ON d.card_transaction_id=t.id
            WHERE t.removed_at IS NULL AND COALESCE(d.billing_month,t.approval_date) >= ?
              AND COALESCE(d.billing_month,t.approval_date) < ?
            GROUP BY 1,2,3
            """, start, start.plusYears(1));
    }

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final AccountCrypto crypto;
    private final TransactionTemplate transaction;
    private final CashPlanService cashPlans;
    public AccountingService(JdbcTemplate jdbc,ObjectMapper mapper,AccountCrypto crypto,PlatformTransactionManager manager,CashPlanService cashPlans) {
        this.cashPlans=cashPlans;
        this.jdbc=jdbc;this.mapper=mapper;this.crypto=crypto;transaction=new TransactionTemplate(manager);transaction.setTimeout(120);transaction.setIsolationLevel(org.springframework.transaction.TransactionDefinition.ISOLATION_READ_COMMITTED);
    }
    public boolean schemaReady() { return jdbc.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version IN ('013_accounting','014_accounting_import','015_sessions_sync_history')",Integer.class)==3; }
    void requireSchema(){if(!schemaReady())throw new IllegalArgumentException("회계 DB 업데이트가 필요합니다. 서버 관리자에게 문의해주세요.");}
    public List<Map<String,Object>> cards(){requireSchema();return jdbc.queryForList("SELECT id,issuer,card_num_masked,alias,active FROM accounting_cards WHERE id NOT IN (SELECT alias_id FROM accounting_card_aliases) ORDER BY issuer,alias");}
    public List<Map<String,Object>> accounts(){requireSchema();return jdbc.queryForList("SELECT a.id,a.bank_code,a.bank_name,a.account_num_masked,a.alias,a.currency,a.active,a.last_sync_at,a.last_sync_error,(SELECT MAX(t.last_imported_at) FROM accounting_bank_transactions t WHERE t.bank_account_id=a.id) last_imported_at FROM accounting_bank_accounts a ORDER BY a.bank_name,a.id").stream().map(this::snapshot).toList();}

    CardExcelParser.Parsed readHanaStatement(byte[] bytes) {
        var number=jdbc.queryForObject("SELECT JSON_UNQUOTE(JSON_EXTRACT(profile_json,'$.corpNum')) FROM accounting_invoice_issuer WHERE id=1",String.class);
        var cards=jdbc.queryForList("SELECT REPLACE(card_num_masked,'-','') FROM accounting_cards WHERE issuer='HANA' AND active=TRUE",String.class);
        return HanaStatement.parse(bytes,number.replace("-","").trim(),cards);
    }
    CardExcelParser.Parsed resolveCardAliases(CardExcelParser.Parsed parsed) {
        var aliases = new HashMap<String,String>();
        jdbc.query("""
            SELECT a.card_num_masked,REPLACE(c.card_num_masked,'-','')
            FROM accounting_card_aliases m JOIN accounting_cards a ON a.id=m.alias_id
            JOIN accounting_cards c ON c.id=m.card_id WHERE a.issuer='BC'
            """, (org.springframework.jdbc.core.RowCallbackHandler) r -> { aliases.put(r.getString(1),r.getString(2)); });
        var rows = parsed.rows().stream().map(r -> new CardExcelParser.CardRow(r.issuer(),
            aliases.getOrDefault(r.cardNumber(),r.cardNumber()),r.key(),r.sheet(),r.row(),r.fields(),r.raw())).toList();
        return new CardExcelParser.Parsed(parsed.issuer(),parsed.fileHash(),rows,parsed.bill());
    }

    String statementCompanyName() {
        return jdbc.queryForObject("SELECT JSON_UNQUOTE(JSON_EXTRACT(profile_json,'$.corpName')) FROM accounting_invoice_issuer WHERE id=1",String.class);
    }
    String statementCompany() {
        return jdbc.queryForObject("SELECT JSON_UNQUOTE(JSON_EXTRACT(profile_json,'$.corpNum')) FROM accounting_invoice_issuer WHERE id=1",String.class).replace("-","").trim();
    }
    long statementAccount(CardExcelParser.Parsed parsed) {
        var bill=parsed.bill();
        if("HANA".equals(parsed.issuer())) return statementAccount(bill);
        var candidates=jdbc.queryForList("SELECT id,bank_code,bank_name FROM accounting_bank_accounts WHERE active=TRUE AND currency='KRW'");
        var matches=new ArrayList<Long>();
        for(var candidate:candidates) {
            if(!CashPlanService.cardBankMatches("BC",String.valueOf(candidate.get("bank_code")),String.valueOf(candidate.get("bank_name")))) continue;
            long id=((Number)candidate.get("id")).longValue();
            String number=accountNumber(id).replaceAll("[^0-9]","");
            if(number.matches(bill.accountSuffix().replace("*","[0-9]"))) matches.add(id);
        }
        if(matches.size()!=1) throw new IllegalArgumentException("명세서와 일치하는 기업은행 결제계좌를 확인해주세요.");
        return matches.get(0);
    }
    long statementAccount(CardExcelParser.Bill bill) {
        var matches=jdbc.queryForList("SELECT id FROM accounting_bank_accounts WHERE active=TRUE AND currency='KRW' AND (bank_name LIKE '%하나%' OR bank_code='081') AND RIGHT(account_num_masked,4)=?",Long.class,bill.accountSuffix());
        if(matches.size()!=1) throw new IllegalArgumentException("명세서의 하나은행 결제계좌와 일치하는 활성 계좌를 한 개 등록해주세요.");
        return matches.get(0);
    }
    void confirmStatementRows(CardExcelParser.Parsed parsed,long account) {
        var bill=parsed.bill();
        for(var row:parsed.rows()) {
            var id=jdbc.queryForObject("SELECT t.id FROM accounting_card_transactions t JOIN accounting_cards c ON c.id=t.card_id WHERE c.issuer=? AND REPLACE(c.card_num_masked,'-','')=? AND (t.source_event_key=? OR t.alternate_event_key=?)",Long.class,parsed.issuer(),row.cardNumber(),row.key(),row.key());
            var prior=jdbc.queryForList("SELECT billing_month,payment_date,account_id,certainty FROM accounting_card_cash_details WHERE card_transaction_id=? FOR UPDATE",id);
            var month=bill.statementDate().withDayOfMonth(1);
            if(!prior.isEmpty() && "CONFIRMED".equals(prior.get(0).get("certainty"))) {
                var old=prior.get(0);
                if(month.toString().equals(String.valueOf(old.get("billing_month"))) && bill.plannedDate().toString().equals(String.valueOf(old.get("payment_date"))) && Objects.equals(account,((Number)old.get("account_id")).longValue())) continue;
                throw new IllegalArgumentException("이미 다른 결제 정보로 확정한 카드 거래가 있습니다.");
            }
            jdbc.update("INSERT INTO accounting_card_cash_details(card_transaction_id,billing_month,payment_date,account_id,certainty,version) VALUES(?,?,?,?,'CONFIRMED',1) ON DUPLICATE KEY UPDATE billing_month=VALUES(billing_month),payment_date=VALUES(payment_date),account_id=VALUES(account_id),certainty='CONFIRMED',version=version+1",id,month,bill.plannedDate(),account);
        }
    }
    void validateBcBatch(CardExcelParser.Parsed parsed,boolean lock) {
        if(parsed.bill()==null || !"BC".equals(parsed.issuer())) return;
        if(lock) jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='022_cash_planning' FOR UPDATE");
        var month=parsed.bill().statementDate().withDayOfMonth(1);
        var previous=jdbc.queryForList("""
            SELECT DISTINCT u.file_hash FROM accounting_card_cash_details d
            JOIN accounting_card_transactions t ON t.id=d.card_transaction_id
            JOIN accounting_cards c ON c.id=t.card_id
            JOIN accounting_card_upload_changes ch ON ch.transaction_id=t.id
            JOIN accounting_card_uploads u ON u.id=ch.upload_id
            WHERE c.issuer='BC' AND d.billing_month=? AND LOWER(u.filename) LIKE '%.pdf' AND u.status='APPLIED'
            """,String.class,month);
        if(previous.stream().anyMatch(hash->!parsed.fileHash().equals(hash)))
            throw new IllegalArgumentException("이 결제월에 다른 BC PDF 묶음이 이미 등록되어 있습니다.");
    }
    List<String> newCardNumbers(CardExcelParser.Parsed parsed) {
        var numbers=new TreeSet<String>();
        var checked=new HashSet<String>();
        for(var row:parsed.rows()) {
            if(!checked.add(row.cardNumber()))continue;
            var matches=cardMatches(row);
            if(matches.isEmpty()) numbers.add(row.cardNumber());
            else if(matches.size()!=1 || !Boolean.TRUE.equals(jdbc.queryForObject(
                    "SELECT active FROM accounting_cards WHERE id=?",Boolean.class,matches.get(0).get("id"))))
                throw new IllegalArgumentException("중복 또는 비활성 카드입니다. 등록된 카드를 확인해주세요.");
        }
        return List.copyOf(numbers);
    }
    public Map<String,Object> cardPreview(CardExcelParser.Parsed parsed) {
        requireSchema(); validateBcBatch(parsed,false); int added=0,updated=0,unchanged=0; BigDecimal total=BigDecimal.ZERO; List<Map<String,Object>> preview=new ArrayList<>();
        for(var row:parsed.rows()) {
            var matches=cardMatches(row);if(matches.size()>1)throw new IllegalArgumentException("같은 마스킹 번호의 카드가 여러 개 등록돼 있습니다. 카드 등록을 확인해주세요.");
            Map<String,Object> old=matches.isEmpty()?null:matchCard(((Number)matches.get(0).get("id")).longValue(),row);
            if(old!=null && old.get("removed_at")!=null && !"UPLOAD_ROLLBACK".equals(old.get("removed_reason")))throw new IllegalArgumentException("제거한 거래가 포함되어 있습니다. 목록에서 복원한 뒤 다시 업로드해주세요.");
            var fields=importFields(old,row);
            String status=old==null?"NEW":old.get("removed_at")==null && equalFields(old,fields)?"UNCHANGED":"UPDATE";
            if(status.equals("NEW"))added++; else if(status.equals("UPDATE"))updated++;else unchanged++;
            if(status.equals("UPDATE")) ensureCardUnallocated(old,fields);
            total=total.add(row.net());
            if(preview.size()<100){var item=new LinkedHashMap<String,Object>();item.put("row",row.row());item.put("cardNumber",row.cardNumber());item.put("date",row.fields().get("approval_date"));item.put("approvalNo",row.fields().get("approval_no"));item.put("merchant",row.fields().get("merchant_name"));item.put("amount",row.net());item.put("status",status);item.put("approvalStatus",row.fields().get("approval_status"));preview.add(item);}
        }
        var result=new LinkedHashMap<String,Object>();result.put("issuer",parsed.issuer());result.put("fileHash",parsed.fileHash());result.put("total",parsed.rows().size());result.put("inserted",added);result.put("updated",updated);result.put("unchanged",unchanged);result.put("netAmount",total);result.put("rows",preview);result.put("newCards",newCardNumbers(parsed));if(parsed.bill()!=null){statementAccount(parsed);result.put("bill",parsed.bill());}
        if(parsed.bill()!=null && "BC".equals(parsed.issuer())) {
            var departments=new TreeMap<String,BigDecimal>();
            for(var row:parsed.rows()) departments.merge(row.sheet(),row.net(),BigDecimal::add);
            result.put("departments",departments);
        }
        return result;
    }
    public Map<String,Object> importCards(CardExcelParser.Parsed parsed,String filename,long user) {
        requireSchema();
        return transaction.execute(tx->{
            // Consistent lock order across multi-card uploads avoids duplicate mapping and deadlocks.
            Map<String,Long> cardIds=new HashMap<>();
            for(var row:parsed.rows().stream().sorted(Comparator.comparing(CardExcelParser.CardRow::cardNumber)).toList()) {
                if(cardIds.containsKey(row.cardNumber()))continue;
                String identity=CardExcelParser.sha((row.issuer()+"|"+row.cardNumber()).getBytes(StandardCharsets.UTF_8));
                var matches=cardMatches(row);
                if(matches.size()>1)throw new IllegalArgumentException("같은 마스킹 번호의 카드가 여러 개 등록돼 있습니다.");
                if(matches.isEmpty())jdbc.update("INSERT INTO accounting_cards(issuer,card_num_masked,alias,import_identity) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE import_identity=VALUES(import_identity)",row.issuer(),row.cardNumber(),row.issuer()+" · "+row.cardNumber().substring(row.cardNumber().length()-4),identity);
                else jdbc.update("UPDATE accounting_cards SET import_identity=? WHERE id=?",identity,matches.get(0).get("id"));
                var card=jdbc.queryForMap("SELECT id,active FROM accounting_cards WHERE import_identity=? FOR UPDATE",identity);
                if(!Boolean.parseBoolean(String.valueOf(card.get("active"))) && !"1".equals(String.valueOf(card.get("active"))))throw new IllegalArgumentException("비활성 카드는 업로드할 수 없습니다.");
                cardIds.put(row.cardNumber(),((Number)card.get("id")).longValue());
            }
            Set<Long> firstBills=new HashSet<>();
            long uploadId=newId("accounting_card_uploads",new LinkedHashMap<>(Map.of("filename",filename,"issuer",parsed.issuer(),"file_hash",parsed.fileHash(),"row_count",parsed.rows().size(),"uploaded_by",user)));
            int added=0,updated=0,unchanged=0;
            for(var row:parsed.rows()) {
                long card=cardIds.get(row.cardNumber());var old=matchCard(card,row);
                if(old!=null && old.get("removed_at")!=null && !"UPLOAD_ROLLBACK".equals(old.get("removed_reason")))throw new IllegalArgumentException("제거한 거래는 목록에서 복원한 뒤 업로드해주세요.");
                var fields=importFields(old,row);
                if(old!=null && old.get("removed_at")==null && equalFields(old,fields)){jdbc.update("UPDATE accounting_card_transactions SET last_imported_at=CURRENT_TIMESTAMP(6) WHERE id=?",old.get("id"));unchanged++;continue;}
                if(old!=null)ensureCardUnallocated(old,fields);
                var f=new LinkedHashMap<>(fields);f.put("removed_at",null);f.put("removed_reason",null);f.put("source_filename",filename);f.put("source_sheet",row.sheet());f.put("source_row",row.row());f.put("raw_payload",json(row.raw()));
                if(old==null){f.put("card_id",card);f.put("source_event_key",row.key());f.put("imported_by",user);insert("accounting_card_transactions",f);added++;}
                else {update("accounting_card_transactions",f,old.get("id"));jdbc.update("UPDATE accounting_card_transactions SET last_imported_at=CURRENT_TIMESTAMP(6) WHERE id=?",old.get("id"));audit(user,"UPDATE","ACCOUNTING_CARD",old.get("id"),withoutRaw(old),row.fields());updated++;}
                Map<String,Object> current=existingCard(card,row.key());
                if(fields.get("billed_amount")!=null && (old==null||old.get("billed_amount")==null))
                    firstBills.add(((Number)current.get("id")).longValue());
                jdbc.update("UPDATE accounting_card_transactions SET revision=revision+1 WHERE id=?",current.get("id"));
                long revision=((Number)current.get("revision")).longValue()+1;
                jdbc.update("INSERT INTO accounting_card_upload_changes(upload_id,transaction_id,before_value,expected_revision) VALUES(?,?,?,?)",uploadId,current.get("id"),old==null?null:json(snapshot(old)),revision);
            }
            jdbc.update("UPDATE accounting_card_uploads SET inserted_count=?,updated_count=?,unchanged_count=? WHERE id=?",added,updated,unchanged,uploadId);
            // Link only unambiguous approvals; historical cancellations may have no original in this file.
            for(long card:cardIds.values())jdbc.update("UPDATE accounting_card_transactions c JOIN (SELECT card_id,approval_no,approval_date,MIN(id) id,COUNT(*) n FROM accounting_card_transactions WHERE event_type='APPROVAL' AND card_id=? GROUP BY card_id,approval_no,approval_date) a ON c.card_id=a.card_id AND c.approval_no=a.approval_no AND c.approval_date=a.approval_date SET c.related_approval_id=a.id WHERE c.event_type='CANCELLATION' AND a.n=1 AND c.related_approval_id IS NULL",card);
            int linked=ResearchStatement.link(jdbc,mapper,firstBills,user,uploadId);
            Map<String,Object> result=Map.of("researchLinked",linked,"total",parsed.rows().size(),"inserted",added,"updated",updated,"unchanged",unchanged,"issuer",parsed.issuer(),"fileHash",parsed.fileHash(),"uploadId",uploadId);
            audit(user,"CREATE","ACCOUNTING_IMPORT",null,null,result);return result;
        });
    }
    private Map<String,Object> importFields(Map<String,Object> old,CardExcelParser.CardRow row) {
        var fields=new LinkedHashMap<>(row.fields());
        if(old==null || ("BC".equals(row.issuer()) && fields.get("billed_amount")==null && old.get("billed_amount")==null)) return fields;
        String prior=String.valueOf(old.get("merchant_name")),incoming=(String)fields.get("merchant_name");
        if(prior.startsWith(incoming)) fields.put("merchant_name",prior);
        if(fields.get("billed_amount")!=null && old.get("approval_amount")!=null) {
            // This upload only describes billing. Keep the original approval and purchase evidence.
            fields.keySet().retainAll(Set.of("billed_amount","statement_principal","merchant_name"));
        }
        if(!row.key().equals(old.get("source_event_key")) && !row.key().equals(old.get("alternate_event_key"))) fields.put("alternate_event_key",row.key());
        return fields;
    }
    private Map<String,Object> matchCard(long card,CardExcelParser.CardRow row) {
        var exact=existingCard(card,row.key());
        if(exact!=null) return exact;
        boolean statement=row.fields().get("billed_amount")!=null;
        var principal=(BigDecimal)row.fields().get(statement?"statement_principal":"approval_amount");
        if(principal==null || principal.signum()==0) return null;
        String comparison=statement?"billed_amount IS NULL AND approval_amount=?":"approval_amount IS NULL AND statement_principal=?";
        var candidates=jdbc.queryForList("SELECT * FROM accounting_card_transactions WHERE card_id=? AND approval_date=? AND removed_at IS NULL AND alternate_event_key IS NULL AND "+comparison,card,row.fields().get("approval_date"),principal);
        String name=importMerchantKey(row,(String)row.fields().get("merchant_name"));
        candidates.removeIf(r->!name.equals(importMerchantKey(row,(String)r.get("merchant_name"))));
        if(candidates.size()>1) throw new IllegalArgumentException("승인·청구내역에 카드, 사용일, 가맹점, 이용금액이 같은 거래가 여러 건입니다. 원본을 확인해주세요.");
        return candidates.isEmpty()?null:candidates.get(0);
    }
    private String importMerchantKey(CardExcelParser.CardRow row,String name) {
        return "BC".equals(row.issuer())?name.replaceAll("\\s+",""):CardExcelParser.statementMerchantKey(name.replaceAll("\\s+"," "));
    }
    private List<Map<String,Object>> cardMatches(CardExcelParser.CardRow row){return jdbc.queryForList("SELECT id FROM accounting_cards WHERE issuer=? AND REPLACE(UPPER(card_num_masked),'-','')=?",row.issuer(),row.cardNumber());}
    private Map<String,Object> existingCard(long card,String key){var list=jdbc.queryForList("SELECT * FROM accounting_card_transactions WHERE card_id=? AND (source_event_key=? OR alternate_event_key=?)",card,key,key);return list.isEmpty()?null:list.get(0);}
    private void ensureCardUnallocated(Map<String,Object> old,Map<String,Object> fields){
        boolean amountChanged=List.of("approval_amount","approval_cancel_amount","purchase_amount","purchase_cancel_amount","billed_amount").stream().anyMatch(k->fields.containsKey(k) && !equalValue(old.get(k),fields.get(k)));
        if(amountChanged && jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE card_transaction_id=? AND status='CONFIRMED'",Integer.class,old.get("id"))>0)throw new IllegalArgumentException("이미 지급 연결된 카드 거래의 금액이 변경됐습니다. 연결 내역을 먼저 확인해주세요.");
    }
    public int refreshAccounts(List<BarobillClient.RemoteAccount> remote,long user) {
        requireSchema();if(!crypto.ready())throw new IllegalArgumentException("서버 계좌 암호화 설정이 필요합니다.");
        return transaction.execute(tx->{int count=0;
            for(var a:remote) {
                if(a.foreign())continue; // Foreign account API requires a different method and per-currency identity.
                String key=crypto.identity(a.bankCode(),a.number());
                String alias=a.alias().isBlank()?a.bankName()+" "+AccountCrypto.masked(a.number()):a.alias();
                jdbc.update("INSERT INTO accounting_bank_accounts(bank_code,bank_name,account_num_encrypted,account_identity_hash,account_num_masked,alias,currency) VALUES(?,?,?,?,?,?,'KRW') ON DUPLICATE KEY UPDATE bank_name=VALUES(bank_name)",a.bankCode(),a.bankName(),crypto.encrypt(a.number()),key,AccountCrypto.masked(a.number()),alias);count++;
            }
            audit(user,"CREATE","ACCOUNTING_ACCOUNTS",null,null,Map.of("count",count));return count;
        });
    }
    public String accountNumber(long id){requireSchema();var account=jdbc.queryForMap("SELECT account_num_encrypted,currency,active FROM accounting_bank_accounts WHERE id=?",id);if(!"KRW".equals(account.get("currency")))throw new IllegalArgumentException("현재 계좌조회는 원화 계좌를 지원합니다.");if(!Boolean.parseBoolean(String.valueOf(account.get("active"))) && !"1".equals(String.valueOf(account.get("active"))))throw new IllegalArgumentException("비활성 계좌입니다.");return crypto.decrypt(String.valueOf(account.get("account_num_encrypted")));}
    private static final Set<String> TRANSFER_REMARKS = Set.of(
        "자금이체하나은행","하나은행자금이체","자금이체기업은행","기업은행자금이체","(주)펜타웍스","㈜펜타웍스");
    private static boolean transferRemark(Object description) {
        return description instanceof String text && TRANSFER_REMARKS.contains(text.replaceAll("(?U)\\s+", ""));
    }
    public Map<String,Object> importBank(long id,String number,LocalDate from,LocalDate to,List<Map<String,String>> rows,long user) {
        requireSchema();BarobillClient.checkDates(from,to);
        // Validate the complete remote result before acquiring any write locks.
        List<Map<String,Object>> parsed=new ArrayList<>();
        for(var raw:rows) {
            if(!number.equals(raw.getOrDefault("BankAccountNum","").replace("-","").replace(" ","")))throw new IllegalArgumentException("응답 계좌번호가 선택한 계좌와 다릅니다.");
            String currency=raw.getOrDefault("CurrencyCode","");if(!currency.isBlank() && !currency.equals("KRW"))throw new IllegalArgumentException("외화 거래가 포함되어 있어 저장하지 않았습니다.");
            String key=raw.get("TransRefKey");if(key==null || key.isBlank() || key.length()>255)throw new IllegalArgumentException("계좌 거래키가 올바르지 않습니다.");
            LocalDateTime at;try{at=LocalDateTime.parse(raw.get("TransDT"),DateTimeFormatter.ofPattern("uuuuMMddHHmmss").withResolverStyle(java.time.format.ResolverStyle.STRICT));}catch(Exception ex){throw new IllegalArgumentException("계좌 거래일시가 올바르지 않습니다.");}
            if(at.toLocalDate().isBefore(from)||at.toLocalDate().isAfter(to))throw new IllegalArgumentException("조회 기간 밖의 계좌 거래가 포함되어 있습니다.");
            BigDecimal deposit=CardExcelParser.money(raw.get("Deposit"),false),withdraw=CardExcelParser.money(raw.get("Withdraw"),false);
            if(!((deposit.signum()>0 && withdraw.signum()==0)||(withdraw.signum()>0 && deposit.signum()==0)))throw new IllegalArgumentException("입출금 금액이 올바르지 않습니다. 거래를 저장하지 않았습니다.");
            var safeRaw=new LinkedHashMap<>(raw);safeRaw.remove("BankAccountNum");
            Map<String,Object> f=new LinkedHashMap<>();f.put("trans_ref_key",key);f.put("trans_at",at);f.put("deposit_amount",deposit);f.put("withdraw_amount",withdraw);f.put("balance_after",CardExcelParser.money(raw.get("Balance"),true));f.put("description",raw.getOrDefault("TransRemark1",""));f.put("counterparty_text",raw.getOrDefault("TransRemark2",""));f.put("raw_payload",json(safeRaw));parsed.add(f);
        }
        return transaction.execute(tx->{
            boolean hasTransferRemarks=parsed.stream().anyMatch(row -> transferRemark(row.get("description")));
            if (hasTransferRemarks) jdbc.queryForMap("SELECT version FROM schema_migrations WHERE version='029_bank_review' FOR UPDATE");
            Map<Long,Boolean> newTransfers=new LinkedHashMap<>();
            String bankCode=jdbc.queryForObject("SELECT bank_code FROM accounting_bank_accounts WHERE id=? FOR UPDATE",String.class,id);
            Set<Object> keys=new HashSet<>();int added=0,updated=0,unchanged=0;
            for(int index=0;index<parsed.size();index++) {
                var f=parsed.get(index);
                if(!keys.add(f.get("trans_ref_key")))throw new IllegalArgumentException("중복된 계좌 거래키가 있습니다.");
                var oldRows=jdbc.queryForList("SELECT * FROM accounting_bank_transactions WHERE bank_account_id=? AND trans_ref_key=? FOR UPDATE",id,f.get("trans_ref_key"));
                var old=oldRows.isEmpty()?null:oldRows.get(0);
                // JSON formatting is provider metadata; money/time/remarks determine material change.
                var compare=new LinkedHashMap<>(f);compare.remove("raw_payload");
                if(old!=null && equalFields(old,compare)){jdbc.update("UPDATE accounting_bank_transactions SET last_imported_at=CURRENT_TIMESTAMP(6) WHERE id=?",old.get("id"));unchanged++;continue;}
                if(old!=null && (!equalValue(old.get("deposit_amount"),f.get("deposit_amount")) || !equalValue(old.get("withdraw_amount"),f.get("withdraw_amount"))) && (Boolean.TRUE.equals(old.get("reviewed_without_plan")) || old.get("linked_transaction_id")!=null || jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE bank_transaction_id=? AND status='CONFIRMED'",Integer.class,old.get("id"))>0))throw new IllegalArgumentException("지급 연결된 계좌 거래의 금액이 변경됐습니다. 연결 내역을 먼저 확인해주세요.");
                if(old==null){
                    var insert=new LinkedHashMap<>(f);
                    insert.put("bank_account_id",id);
                    insert("accounting_bank_transactions",insert);added++;
                    BigDecimal deposit=(BigDecimal)f.get("deposit_amount");
                    String memo=String.valueOf(f.get("description")).replaceAll("(?U)\\s+", "");
                    String type=String.valueOf(rows.get(index).get("TransType")).replaceAll("(?U)\\s+", "");
                    boolean interest=Set.of("예금이자","이자").contains(type) || memo.equals("예금이자")
                        || ("IBK".equals(bankCode) && memo.matches("[0-9]{4}년결산"));
                    if(deposit.signum()>0 && (interest || memo.equals("환급인천남동구"))) {
                        long transactionId=jdbc.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
                        cashPlans.confirmBankWithoutPlan(transactionId,
                            new CashPlanService.BankReviewInput(0,true,interest?"이자수입":"인천 남동구 환급금 자동분류",deposit,null),user);
                    } else if (transferRemark(f.get("description")))
                        newTransfers.put(jdbc.queryForObject("SELECT LAST_INSERT_ID()",Long.class),((BigDecimal)f.get("withdraw_amount")).signum()>0);
                }
                else{update("accounting_bank_transactions",f,old.get("id"));jdbc.update("UPDATE accounting_bank_transactions SET last_imported_at=CURRENT_TIMESTAMP(6) WHERE id=?",old.get("id"));audit(user,"UPDATE","ACCOUNTING_BANK",old.get("id"),withoutRaw(old),compare);updated++;}
            }
            newTransfers.forEach((transferId,withdrawal)->cashPlans.matchInternalTransfer(transferId,withdrawal,user));
            Map<String,Object> result=Map.of("total",rows.size(),"inserted",added,"updated",updated,"unchanged",unchanged);
            jdbc.update("UPDATE accounting_bank_accounts SET last_sync_at=CURRENT_TIMESTAMP(6),last_sync_error=NULL WHERE id=?",id);
            audit(user,"CREATE","ACCOUNTING_BANK_SYNC",id,null,result);return result;
        });
    }

    public Map<String,Object> saveBankMemo(long id,String memo,String previousMemo,long user) {
        requireSchema();
        if(memo==null || memo.length()>1000 || previousMemo==null)throw new IllegalArgumentException("메모는 1000자 이하로 입력해주세요.");
        return transaction.execute(tx->{
            var rows=jdbc.queryForList("SELECT user_memo FROM accounting_bank_transactions WHERE id=? FOR UPDATE",id);
            if(rows.isEmpty())throw new IllegalArgumentException("은행거래를 찾을 수 없습니다.");
            String current=(String)rows.get(0).get("user_memo"), next=memo.strip();
            if(!current.equals(next)){
                if(!current.equals(previousMemo))throw new IllegalArgumentException("메모가 변경되었습니다. 목록을 새로고침해주세요.");
                jdbc.update("UPDATE accounting_bank_transactions SET user_memo=? WHERE id=?",next,id);
                audit(user,"UPDATE","ACCOUNTING_BANK_MEMO",id,Map.of("memo",current),Map.of("memo",next));
            }
            return Map.of("memo",next);
        });
    }

    public Map<String,Object> transactions(boolean card,LocalDate from,LocalDate to,Long source,int page) {
        return transactions(card,from,to,source,page,"");
    }
    public Map<String,Object> transactions(boolean card,LocalDate from,LocalDate to,Long source,int page,String description) {
        return transactions(card,from,to,source,page,description,null,"",false,"");
    }
    public Map<String,Object> transactions(boolean card,LocalDate from,LocalDate to,Long source,int page,String description,List<Long> accounts,String direction,boolean ascending,String review) {
        return transactions(card,from,to,source,page,description,accounts,direction,ascending,review,null,null,null);
    }
    public Map<String,Object> transactions(boolean card,LocalDate from,LocalDate to,Long source,int page,String description,
            List<Long> accounts,String direction,boolean ascending,String review,List<String> statuses,BigDecimal minAmount,BigDecimal maxAmount) {
        return transactions(card,from,to,source,page,description,accounts,direction,ascending,review,statuses,minAmount,maxAmount,Map.of());
    }
    public Map<String,Object> transactions(boolean card,LocalDate from,LocalDate to,Long source,int page,String description,
            List<Long> accounts,String direction,boolean ascending,String review,List<String> statuses,BigDecimal minAmount,BigDecimal maxAmount,Map<String,String> bankFilters) {
        String search=description==null?"":description.trim();
        if(search.length()>200)throw new IllegalArgumentException("적요 검색어는 200자 이내로 입력해주세요.");
        requireSchema();BarobillClient.checkDates(from,to);if(page<1 || page>10000)throw new IllegalArgumentException("페이지 번호가 올바르지 않습니다.");
        String table=card?"accounting_card_transactions":"accounting_bank_transactions",date=card?"approval_date":"trans_at",fk=card?"card_id":"bank_account_id";
        String filter=" WHERE t."+date+">=? AND t."+date+"<?"+(card?" AND t.removed_at IS NULL":"")+(source==null?"":" AND t."+fk+"=?");List<Object> params=new ArrayList<>(List.of(from,to.plusDays(1)));if(source!=null)params.add(source);
        if(accounts!=null && !accounts.isEmpty()) {
            filter+=" AND t."+fk+" IN ("+String.join(",",Collections.nCopies(accounts.size(),"?"))+")";
            params.addAll(accounts);
        }
        if(card && statuses!=null && !statuses.isEmpty()) {
            if(statuses.size()>50 || statuses.stream().anyMatch(status->status.length()>50))
                throw new IllegalArgumentException("카드 상태를 확인해주세요.");
            filter+=" AND COALESCE(t.approval_status,'') IN ("+String.join(",",Collections.nCopies(statuses.size(),"?"))+")";
            params.addAll(statuses);
        }
        if(minAmount!=null && maxAmount!=null && minAmount.compareTo(maxAmount)>0)
            throw new IllegalArgumentException("최대 금액은 최소 금액 이상으로 입력해주세요.");
        if(minAmount!=null || maxAmount!=null) {
            String amount=card?"t.net_approval_amount":"(t.deposit_amount+t.withdraw_amount)";
            if(minAmount!=null){filter+=" AND "+amount+">=?";params.add(minAmount);}
            if(maxAmount!=null){filter+=" AND "+amount+"<=?";params.add(maxAmount);}
        }
        filter+=switch(direction) {
            case "" -> "";
            case "IN" -> " AND t.deposit_amount>0";
            case "OUT" -> " AND t.deposit_amount=0";
            case "NONE" -> " AND 1=0";
            default -> throw new IllegalArgumentException("입출금 구분을 확인해주세요.");
        };
        String confirmedAmount="(SELECT COALESCE(SUM(ABS(x.allocated_amount)),0) FROM accounting_payment_allocations x JOIN accounting_cash_plans p ON p.ledger_entry_id=x.ledger_entry_id WHERE x.bank_transaction_id=t.id AND x.status='CONFIRMED' AND p.execution_confirmed=TRUE)";
        if(!review.isEmpty()) {
            String checked="(t.classification='INTERNAL_TRANSFER' OR t.reviewed_without_plan=TRUE OR (t.deposit_amount+t.withdraw_amount>0 AND "+confirmedAmount+">=t.deposit_amount+t.withdraw_amount))";
            filter+=switch(review) {
                case "checked" -> " AND "+checked;
                case "pending" -> " AND NOT "+checked;
                case "oneOff" -> " AND t.reviewed_without_plan=TRUE AND t.reviewed_by IS NOT NULL"
                    + " AND COALESCE(t.classification,'')<>'INTERNAL_TRANSFER' AND NOT (t.withdraw_amount>0"
                    + " AND EXISTS (SELECT 1 FROM accounting_vendor_work_rules r WHERE "+VendorWorkService.memoMatchSql()+"))";
                default -> throw new IllegalArgumentException("확인 여부를 확인해주세요.");
            };
        }
        String order=ascending?" ASC":" DESC";
        if(!search.isEmpty()){
            String searchColumn=card?"t.merchant_name":"oneOff".equals(review)
                ? "CONCAT_WS(' ',t.description,t.counterparty_text,t.review_note)" : "CONCAT_WS(' ',t.description,t.counterparty_text,t.user_memo)";
            filter+=" AND LOCATE(LOWER(?),LOWER(COALESCE("+searchColumn+",'')))>0";
            params.add(search);
        }
        for(String column:List.of("deposit_amount","withdraw_amount","balance_after")){
            for(String bound:List.of("min","max")){
                String value=bankFilters.get(bound+column);
                if(value==null || value.isBlank()) continue;
                if(!column.equals("balance_after")) filter+=" AND t."+column+">0";
                filter+=" AND t."+column+(bound.equals("min")?">=?":"<=?");
                params.add(new BigDecimal(value));
            }
        }
        String linked=bankFilters.getOrDefault("linked","").trim();
        if(!linked.isEmpty()){
            filter+=" AND EXISTS (SELECT 1 FROM accounting_payment_allocations a JOIN accounting_ledger_entries e ON e.id=a.ledger_entry_id WHERE a.bank_transaction_id=t.id AND a.status='CONFIRMED' AND LOCATE(?,e.title)>0)";
            params.add(linked);
        }
        if(!bankFilters.getOrDefault("note","").isBlank()){
            filter+=" AND LOCATE(?,t.review_note)>0";
            params.add(bankFilters.get("note"));
        }
        int total=jdbc.queryForObject("SELECT COUNT(*) FROM "+table+" t"+filter,Integer.class,params.toArray());
        var summary=jdbc.queryForMap("SELECT "+(card?"COALESCE(SUM(net_approval_amount),0) netAmount,SUM(billed_amount) billedAmount":"COALESCE(SUM(deposit_amount),0) depositAmount,COALESCE(SUM(withdraw_amount),0) withdrawAmount")+" FROM "+table+" t"+filter,params.toArray());
        String fields=card?"t.id,t.card_id,t.approval_date,IF(t.source_sheet='BC_HISTORY_BILL','결제일','승인일') date_basis,t.source_time,t.approval_no,t.merchant_name,t.net_approval_amount,t.net_purchase_amount,t.billed_amount,t.approval_status,t.purchase_status,t.vat_amount,c.alias,c.issuer,c.card_num_masked":"t.id,t.bank_account_id,t.trans_at,t.deposit_amount,t.withdraw_amount,t.balance_after,t.description,t.user_memo,t.counterparty_text,t.classification,t.linked_transaction_id,t.trans_ref_key,c.alias,c.bank_code,c.bank_name,c.account_num_masked,c.currency";
        if(!card) fields+=",t.reviewed_without_plan,t.review_version,t.review_note,t.reviewed_at,(SELECT COALESCE(SUM(ABS(x.allocated_amount)),0) FROM accounting_payment_allocations x WHERE x.bank_transaction_id=t.id AND x.status='CONFIRMED') allocated_total,"+confirmedAmount+" confirmed_total";
        if(card && researchCardsReady()) fields+=", (SELECT e.id FROM research_expenses e WHERE e.card_transaction_id=t.id) research_expense_id, IF("+ResearchCards.ELIGIBLE+",1,0) research_eligible";
        boolean details=card && cardCashReady();
        if(details)fields+=",d.billing_month,d.payment_date,d.account_id cash_account_id,d.certainty,d.memo cash_memo,COALESCE(d.version,0) cash_version,a.alias payment_account";
        params.add((page-1)*50);
        var records=jdbc.queryForList("SELECT "+fields+" FROM "+table+" t JOIN "+(card?"accounting_cards":"accounting_bank_accounts")+" c ON c.id=t."+fk+(details?" LEFT JOIN accounting_card_cash_details d ON d.card_transaction_id=t.id LEFT JOIN accounting_bank_accounts a ON a.id=d.account_id":"")+filter+" ORDER BY t."+date+order+",t.id"+order+" LIMIT 50 OFFSET ?",params.toArray());
        return Map.of("rows",records.stream().map(this::snapshot).toList(),"total",total,"page",page,"pageSize",50,"summary",summary);
    }
    public long user(String login){return jdbc.queryForObject("SELECT id FROM users WHERE login_id=?",Long.class,login);}
    public record CardCashInput(LocalDate billingMonth,LocalDate paymentDate,Long accountId,String certainty,String memo,int version) {}
    public Map<String,Object> saveCardCashDetails(long id,CardCashInput input,long user) {
        requireSchema();
        if(!cardCashReady())throw new IllegalArgumentException("카드 청구정보 DB 업데이트가 필요합니다.");
        validateCardCash(input);
        return transaction.execute(tx->{
            var card=lockCard(id);
            if(card.get("removed_at")!=null)throw new IllegalArgumentException("제거된 카드내역은 수정할 수 없습니다.");
            if(input.accountId()!=null) {
                var accounts=jdbc.queryForList("SELECT bank_code,bank_name FROM accounting_bank_accounts WHERE id=? AND active=TRUE AND currency='KRW'",input.accountId());
                String issuer=jdbc.queryForObject("SELECT issuer FROM accounting_cards WHERE id=?",String.class,card.get("card_id"));
                if(accounts.isEmpty() || !CashPlanService.cardBankMatches(issuer,String.valueOf(accounts.get(0).get("bank_code")),String.valueOf(accounts.get(0).get("bank_name"))))throw new IllegalArgumentException("카드사에 맞는 원화 결제계좌를 선택해주세요.");
            }
            var rows=jdbc.queryForList("SELECT * FROM accounting_card_cash_details WHERE card_transaction_id=?",id);
            int version=rows.isEmpty()?0:((Number)rows.get(0).get("version")).intValue();
            if(input.version()!=version)throw new IllegalArgumentException("청구정보가 변경되었습니다. 새로고침한 뒤 다시 시도해주세요.");
            jdbc.update("INSERT INTO accounting_card_cash_details(card_transaction_id,billing_month,payment_date,account_id,certainty,memo,version) VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE billing_month=VALUES(billing_month),payment_date=VALUES(payment_date),account_id=VALUES(account_id),certainty=VALUES(certainty),memo=VALUES(memo),version=VALUES(version)",id,input.billingMonth(),input.paymentDate(),input.accountId(),input.certainty(),Objects.requireNonNullElse(input.memo(),""),version+1);
            var result=snapshot(jdbc.queryForMap("SELECT * FROM accounting_card_cash_details WHERE card_transaction_id=?",id));
            audit(user,"UPDATE","ACCOUNTING_CARD_CASH",id,rows.isEmpty()?null:snapshot(rows.get(0)),result);
            return result;
        });
    }
    boolean cardCashReady(){return jdbc.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version='024_card_cash_details'",Integer.class)==1;}
    static void validateCardCash(CardCashInput p) {
        if(!Set.of("ESTIMATED","CONFIRMED").contains(Objects.requireNonNullElse(p.certainty(),"")) || p.version()<0)throw new IllegalArgumentException("확정 여부를 확인해주세요.");
        for(LocalDate date:new LocalDate[]{p.billingMonth(),p.paymentDate()})if(date!=null && (date.getYear()<2000 || date.getYear()>2100))throw new IllegalArgumentException("날짜는 2000~2100년으로 입력해주세요.");
        if(p.billingMonth()!=null && p.billingMonth().getDayOfMonth()!=1)throw new IllegalArgumentException("청구월을 확인해주세요.");
        if(Objects.requireNonNullElse(p.memo(),"").length()>2000)throw new IllegalArgumentException("비고는 2000자 이내로 입력해주세요.");
        if("CONFIRMED".equals(p.certainty()) && (p.billingMonth()==null || p.paymentDate()==null || p.accountId()==null))throw new IllegalArgumentException("확정 시 청구월·결제일·결제계좌가 필요합니다.");
    }
    public List<Map<String,Object>> uploads(){requireSchema();return jdbc.queryForList("SELECT u.id,u.filename,u.issuer,u.legacy_baseline,u.row_count,u.inserted_count,u.updated_count,u.unchanged_count,u.status,u.created_at,u.rolled_back_at,p.name uploaded_by_name FROM accounting_card_uploads u JOIN users p ON p.id=u.uploaded_by ORDER BY u.id DESC LIMIT 100").stream().map(this::snapshot).toList();}
    public List<Map<String,Object>> removedCards(){requireSchema();return jdbc.queryForList("SELECT t.id,t.approval_date,t.merchant_name,t.net_approval_amount,t.removed_at,c.alias,c.issuer FROM accounting_card_transactions t JOIN accounting_cards c ON c.id=t.card_id WHERE t.removed_at IS NOT NULL ORDER BY t.removed_at DESC LIMIT 100").stream().map(this::snapshot).toList();}
    private boolean researchCardsReady(){
        return jdbc.queryForObject("SELECT COUNT(*) FROM schema_migrations WHERE version='071_research_card_link'",Integer.class)==1;
    }
    private void ensureUnlinked(long id){
        if(researchCardsReady() && !jdbc.queryForList("SELECT id FROM research_expenses WHERE card_transaction_id=? FOR UPDATE",Long.class,id).isEmpty())
            throw new IllegalArgumentException("연구비와 연결된 카드내역입니다. 연구비에서 연결을 먼저 해제하세요.");
        int links=jdbc.queryForObject("SELECT COUNT(*) FROM accounting_ledger_entries WHERE source_card_transaction_id=?",Integer.class,id)
            +jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations WHERE card_transaction_id=? AND status<>'VOID'",Integer.class,id);
        if(links>0)throw new IllegalArgumentException("장부·지급과 연결된 거래는 제거하거나 되돌릴 수 없습니다. 연결을 먼저 확인해주세요.");
    }
    private Map<String,Object> lockCard(long id){
        var card=jdbc.queryForMap("SELECT card_id FROM accounting_card_transactions WHERE id=?",id);
        jdbc.queryForMap("SELECT id FROM accounting_cards WHERE id=? FOR UPDATE",card.get("card_id"));
        return jdbc.queryForMap("SELECT * FROM accounting_card_transactions WHERE id=? FOR UPDATE",id);
    }
    public void removeCard(long id,boolean restore,long user){requireSchema();transaction.executeWithoutResult(tx->{var old=lockCard(id);if(restore && old.get("removed_at")==null)return;if(!restore && old.get("removed_at")!=null)return;ensureUnlinked(id);jdbc.update("UPDATE accounting_card_transactions SET removed_at="+(restore?"NULL":"CURRENT_TIMESTAMP(6)")+",removed_reason="+(restore?"NULL":"'MANUAL'")+",revision=revision+1 WHERE id=?",id);audit(user,restore?"UPDATE":"DELETE","ACCOUNTING_CARD",id,withoutRaw(old),Map.of("restored",restore));});}
    public Map<String,Object> rollbackUpload(long id,long user){
        requireSchema();return transaction.execute(tx->{
            var receipt=jdbc.queryForMap("SELECT * FROM accounting_card_uploads WHERE id=? FOR UPDATE",id);
            if("BC".equals(receipt.get("issuer")) && String.valueOf(receipt.get("filename")).toLowerCase(Locale.ROOT).endsWith(".pdf")) throw new IllegalArgumentException("BC 명세서와 결제예정은 함께 등록되어 업로드 이력에서 되돌릴 수 없습니다.");
            if(!"APPLIED".equals(receipt.get("status")))throw new IllegalArgumentException("이미 되돌린 업로드입니다.");
            var changes=jdbc.queryForList("SELECT ch.*,t.card_id FROM accounting_card_upload_changes ch JOIN accounting_card_transactions t ON t.id=ch.transaction_id WHERE ch.upload_id=? ORDER BY t.card_id,t.id",id);
            List<Map<String,Object>> locked=new ArrayList<>();
            for(var change:changes){long target=((Number)change.get("transaction_id")).longValue();var old=lockCard(target);ensureUnlinked(target);if(((Number)old.get("revision")).longValue()!=((Number)change.get("expected_revision")).longValue())throw new IllegalArgumentException("이후 변경되거나 제거·복원된 거래가 있어 전체 되돌리기를 중단했습니다. 해당 거래를 따로 확인해주세요.");locked.add(old);}
            for(int i=0;i<changes.size();i++){
                var change=changes.get(i);Object target=change.get("transaction_id");String before=(String)change.get("before_value");
                if(before==null){jdbc.update("UPDATE accounting_card_transactions SET removed_at=CURRENT_TIMESTAMP(6),removed_reason='UPLOAD_ROLLBACK',revision=revision+1 WHERE id=?",target);}
                else{
                    LinkedHashMap<String,Object> value;
                    try{value=mapper.readerFor(new com.fasterxml.jackson.core.type.TypeReference<LinkedHashMap<String,Object>>(){}).with(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readValue(before);}catch(Exception ex){throw new IllegalArgumentException("이전 업로드 값을 읽을 수 없습니다.");}
                    for(String col:List.of("id","card_id","net_approval_amount","net_purchase_amount","revision","first_imported_at","last_imported_at"))value.remove(col);
                    for(String col:List.of("approval_date","purchase_date"))if(value.get(col)!=null)value.put(col,LocalDate.parse(value.get(col).toString()));
                    if(value.get("source_time")!=null)value.put("source_time",LocalTime.parse(value.get("source_time").toString()));
                    if(value.get("removed_at")!=null)value.put("removed_at",LocalDateTime.parse(value.get("removed_at").toString().replace(' ','T')));
                    update("accounting_card_transactions",value,target);jdbc.update("UPDATE accounting_card_transactions SET revision=revision+1 WHERE id=?",target);
                }
                audit(user,"UPDATE","ACCOUNTING_CARD",target,withoutRaw(locked.get(i)),Map.of("rollbackUpload",id));
            }
            jdbc.update("UPDATE accounting_card_uploads SET status='ROLLED_BACK',rolled_back_at=CURRENT_TIMESTAMP(6) WHERE id=?",id);
            audit(user,"UPDATE","ACCOUNTING_UPLOAD",id,null,Map.of("rolledBack",changes.size()));return Map.of("count",changes.size());
        });
    }
    private long newId(String table,LinkedHashMap<String,Object> fields){
        var holder=new org.springframework.jdbc.support.GeneratedKeyHolder();
        jdbc.update(connection->{var statement=connection.prepareStatement("INSERT INTO "+table+"("+String.join(",",fields.keySet())+") VALUES("+String.join(",",Collections.nCopies(fields.size(),"?"))+")",java.sql.Statement.RETURN_GENERATED_KEYS);int index=1;for(Object v:fields.values())statement.setObject(index++,v);return statement;},holder);
        return Objects.requireNonNull(holder.getKey()).longValue();
    }
    private boolean equalFields(Map<String,Object> old,Map<String,Object> fields){return fields.entrySet().stream().allMatch(e->equalValue(old.get(e.getKey()),e.getValue()));}
    private boolean equalValue(Object a,Object b){
        if(a==null || b==null)return a==b;
        if(a instanceof Number && b instanceof Number)return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString()))==0;
        if(a instanceof java.sql.Date d)return d.toLocalDate().equals(b);
        if(a instanceof java.sql.Time t)return t.toLocalTime().equals(b);
        if(a instanceof java.sql.Timestamp t)return t.toLocalDateTime().equals(b);
        return a.toString().equals(b.toString());
    }
    private void insert(String table,LinkedHashMap<String,Object> fields){jdbc.update("INSERT INTO "+table+"("+String.join(",",fields.keySet())+") VALUES("+String.join(",",Collections.nCopies(fields.size(),"?"))+")",fields.values().toArray());}
    private void update(String table,Map<String,Object> fields,Object id){List<Object> args=new ArrayList<>(fields.values());args.add(id);jdbc.update("UPDATE "+table+" SET "+String.join(",",fields.keySet().stream().map(k->k+"=?").toList())+" WHERE id=?",args.toArray());}
    private String json(Object value){try{return mapper.writeValueAsString(value);}catch(Exception ex){throw new IllegalArgumentException("원본 자료를 변환할 수 없습니다.");}}
    private Map<String,Object> withoutRaw(Map<String,Object> old){var copy=new LinkedHashMap<>(old);copy.remove("raw_payload");return copy;}
    private Map<String,Object> snapshot(Map<String,Object> old){var copy=new LinkedHashMap<>(old);copy.replaceAll((k,v)->v instanceof java.sql.Date d?d.toLocalDate().toString():v instanceof java.sql.Time t?t.toLocalTime().toString():v instanceof java.sql.Timestamp t?t.toLocalDateTime().toString():v);return copy;}
    private void audit(long user,String action,String type,Object id,Object old,Object value){jdbc.update("INSERT INTO audit_logs(user_id,action,target_type,target_id,old_value,new_value) VALUES(?,?,?,?,?,?)",user,action,type,id,old==null?null:json(old),json(value));}
}
