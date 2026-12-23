package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class RecurringInvoiceService {
    static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
    private final JdbcTemplate db;
    private final TaxInvoiceService invoices;
    private final TaxInvoiceClient remote;
    private final ObjectMapper mapper;
    private final TransactionTemplate tx;

    public RecurringInvoiceService(JdbcTemplate db, TaxInvoiceService invoices, TaxInvoiceClient remote,
                                   ObjectMapper mapper, PlatformTransactionManager manager) {
        this.db = db;
        this.invoices = invoices;
        this.remote = remote;
        this.mapper = mapper;
        this.tx = new TransactionTemplate(manager);
    }

    public record Selection(long sourceId, String contact, String email, List<String> names, String remark,
                            TaxInvoiceDocument.Party customer) {}
    public record Plan(LocalDate start, LocalDate end, int day, String time, List<Selection> selections,
                       boolean previousBusinessDay) {
        public Plan(LocalDate start, LocalDate end, int day, String time, List<Selection> selections) {
            this(start,end,day,time,selections,false);
        }
    }
    public record Action(int version, String action, LocalDate date, boolean monthly) {
        public Action(int version, String action) { this(version,action,null,false); }
    }

    private static LocalDate due(LocalDate month, int day) {
        return month.withDayOfMonth(Math.min(day,month.lengthOfMonth()));
    }

    private record Schedule(LocalDate date, String warning) {}

    private static Schedule schedule(LocalDate nominal, boolean adjust) {
        if (!adjust) return new Schedule(nominal,null);
        try {
            var date=KoreanBusinessCalendar.onOrBefore(nominal);
            if (YearMonth.from(date).equals(YearMonth.from(nominal))) return new Schedule(date,null);
            return new Schedule(nominal,"직전 영업일이 지난달이라 자동발행을 보류했습니다. 발행일을 확인하고 승인해주세요.");
        } catch (IllegalArgumentException unavailable) {
            return new Schedule(nominal,"공휴일 자료가 없어 자동발행을 보류했습니다. 발행일을 확인하고 승인해주세요.");
        }
    }

    Object calendar() {
        var dates=new HashMap<String,String>();
        for (int year:KoreanBusinessCalendar.years()) {
            var start=LocalDate.of(year,1,1);
            start.datesUntil(start.plusYears(1)).forEach(day -> {
                var result=schedule(day,true);
                dates.put(day.toString(),result.warning()==null ? result.date().toString() : "");
            });
        }
        return dates;
    }

    private static Schedule following(Map<String,Object> row) {
        var nominal=due(date(row,"next_date").plusMonths(1),((Number)row.get("issue_day")).intValue());
        var enabled=row.get("previous_business_day");
        return schedule(nominal,Boolean.TRUE.equals(enabled) || "1".equals(String.valueOf(enabled)));
    }

    static String render(String value, LocalDate date) {
        return TaxInvoiceDocument.clean(value).replace("{YYYY}",String.valueOf(date.getYear()))
            .replace("{MM}","%02d".formatted(date.getMonthValue())).replace("{M}",String.valueOf(date.getMonthValue()))
            .replace("{전월}",date.minusMonths(1).format(java.time.format.DateTimeFormatter.ofPattern("yyyy년 MM월")))
            .replace("{월초}",date.withDayOfMonth(1).toString()).replace("{월말}",due(date,31).toString());
    }

    static TaxInvoiceDocument materialize(TaxInvoiceDocument template, LocalDate date) {
        var items = template.items().stream().map(i -> new TaxInvoiceDocument.Item(
            date,render(i.name(),date),render(i.specification(),date),i.quantity(),i.unitPrice(),
            render(i.note(),date),i.grossUnitPrice(),i.supplyAmount())).toList();
        return new TaxInvoiceDocument(date,template.taxType(),template.purposeType(),template.customer(),
            render(template.remark(),date),items);
    }

    private String encode(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (Exception e) { throw new IllegalArgumentException("정기발행 정보를 저장할 수 없습니다.",e); }
    }
    private <T> T decode(Object value, Class<T> type) {
        try { return mapper.readValue(value.toString(),type); }
        catch (Exception e) { throw new IllegalArgumentException("정기발행 정보를 읽을 수 없습니다.",e); }
    }

    private static final String ELIGIBLE = """
        i.status='ISSUED' AND i.deleted_at IS NULL AND i.original_id IS NULL AND i.correction_code IS NULL
        AND i.total_amount>0 AND COALESCE(i.nts_state,'')<>'5' AND i.environment IN (?,'hometax')
        AND NOT EXISTS (SELECT 1 FROM accounting_tax_invoices c WHERE c.original_id=i.id
          AND c.status NOT IN ('CANCELLED','FAILED') AND c.deleted_at IS NULL)
        """;

    public Object candidates(LocalDate month) {
        return db.queryForList("""
            SELECT i.id,i.customer_name,i.total_amount,i.supply_amount,i.tax_amount,i.environment,
              DATE_FORMAT(i.issued_at,'%Y-%m-%d') issuedDate,i.document_json,
              EXISTS(SELECT 1 FROM accounting_invoice_series s WHERE s.live_source=i.id
                OR s.live_source IS NOT NULL AND s.id IN
                (SELECT series_id FROM accounting_invoice_cycles WHERE invoice_id=i.id)) registered
            FROM accounting_tax_invoices i WHERE
            """ + ELIGIBLE + " AND i.issued_at>=? AND i.issued_at<? ORDER BY i.issued_at DESC,i.id DESC",
            remote.environment(),month,month.plusMonths(1)).stream().map(row -> {
                var tree = decode(row.remove("document_json"),com.fasterxml.jackson.databind.node.ObjectNode.class);
                tree.remove(List.of("historicalAmounts","transmittedDate"));
                row.put("document",tree);
                return row;
            }).toList();
    }

    private void lockIssuer() {
        db.queryForObject("SELECT id FROM accounting_invoice_issuer WHERE id=1 FOR UPDATE",Long.class);
    }

    private TaxInvoiceDocument template(Selection pick) {
        var source = invoices.detail(pick.sourceId());
        var doc = (TaxInvoiceDocument)source.get("document");
        var c = pick.customer()==null ? doc.customer() : pick.customer();
        if (TaxInvoiceDocument.validBusinessNo(doc.customer().corpNum()) && !doc.customer().corpNum().equals(c.corpNum()))
            throw new IllegalArgumentException("원본 거래처의 사업자번호는 변경할 수 없습니다.");
        var customer = new TaxInvoiceDocument.Party(c.corpNum(),c.corpName(),c.ceoName(),c.addr(),c.bizType(),
            c.bizClass(),pick.contact(),pick.email(),c.tel(),c.taxRegId(),c.hp());
        if (pick.names()==null || pick.names().size()!=doc.items().size()) throw new IllegalArgumentException("품목을 확인해주세요.");
        var items = new ArrayList<TaxInvoiceDocument.Item>();
        for (int n=0;n<doc.items().size();n++) {
            var item = doc.items().get(n);
            boolean missing = item.quantity()==null || item.unitPrice()==null && item.grossUnitPrice()==null && item.supplyAmount()==null;
            if (missing && doc.items().size()!=1) throw new IllegalArgumentException("여러 품목의 수량·단가가 누락된 내역입니다.");
            items.add(new TaxInvoiceDocument.Item(doc.writeDate(),pick.names().get(n),item.specification(),
                missing ? BigDecimal.ONE : item.quantity(),missing ? (BigDecimal)source.get("supply_amount") : item.unitPrice(),
                item.note(),missing ? null : item.grossUnitPrice(),missing ? null : item.supplyAmount()));
        }
        var template = new TaxInvoiceDocument(doc.writeDate(),doc.taxType(),doc.purposeType(),customer,pick.remark(),items);
        var totals = materialize(template,doc.writeDate()).validate(true);
        if (totals.total().compareTo((BigDecimal)source.get("total_amount"))!=0 ||
            totals.supply().compareTo((BigDecimal)source.get("supply_amount"))!=0)
            throw new IllegalArgumentException("원본과 계산 금액이 다릅니다. 개별 발급을 이용해주세요.");
        return template;
    }

    public void register(Plan plan, long user, LocalDate today) {
        if (plan.start()==null || plan.start().getDayOfMonth()!=1 || plan.start().isBefore(today.withDayOfMonth(1))
            || plan.end()!=null && plan.end().isBefore(plan.start()) || plan.day()<1 || plan.day()>31
            || plan.time()==null || !plan.time().matches("([01][0-9]|2[0-3]):[0-5][0-9]")
            || plan.selections()==null || plan.selections().isEmpty() || plan.selections().size()>100)
            throw new IllegalArgumentException("시작월·종료월, 발행일과 시간, 선택 내역(1~100건)을 확인해주세요.");
        var first = schedule(due(plan.start(),plan.day()),plan.previousBusinessDay());
        tx.executeWithoutResult(t -> {
            lockIssuer();
            var issuer = (TaxInvoiceDocument.Party)invoices.settings().get("issuer");
            for (var pick : plan.selections()) {
                if (pick==null || db.queryForObject("SELECT COUNT(*) FROM accounting_tax_invoices i WHERE "+ELIGIBLE+
                    " AND i.id=? AND NOT EXISTS (SELECT 1 FROM accounting_invoice_cycles r JOIN accounting_invoice_series s ON s.id=r.series_id WHERE r.invoice_id=i.id AND s.state<>'ENDED')",
                    Integer.class,remote.environment(),pick.sourceId())!=1)
                    throw new IllegalArgumentException("발행 완료된 일반 매출 원본을 선택해주세요.");
                var template = template(pick);
                invoices.validateIssue(materialize(template,today),issuer);
                db.update("""
                    INSERT INTO accounting_invoice_series(source_id,template_json,issuer_json,environment,
                      issue_day,issue_time,next_date,end_month,updated_by,previous_business_day,message) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                    """,pick.sourceId(),encode(template),encode(issuer),remote.environment(),plan.day(),plan.time(),first.date(),plan.end(),user,
                    plan.previousBusinessDay(),first.warning());
                audit(user,db.queryForObject("SELECT LAST_INSERT_ID()",Long.class),"CREATE");
            }
        });
    }

    private void audit(long user,long id,String action) {
        db.update("INSERT INTO audit_logs(user_id,action,target_type,target_id) VALUES(?,?,'INVOICE_SERIES',?)",user,action,id);
    }

    private static LocalDate date(Map<String,Object> row,String key) {
        return LocalDate.parse(row.get(key).toString());
    }
    private TaxInvoiceDocument document(Map<String,Object> row) {
        return materialize(decode(row.get("template_json"),TaxInvoiceDocument.class),date(row,"next_date"));
    }

    public Object list() {
        var rows = db.queryForList("""
            SELECT s.*,i.total_amount,i.supply_amount,i.tax_amount,l.status last_status,
              EXISTS(SELECT 1 FROM accounting_invoice_cycles c WHERE c.series_id=s.id
                AND c.period_start=DATE_FORMAT(s.next_date,'%Y-%m-01')) attempted
            FROM accounting_invoice_series s JOIN accounting_tax_invoices i ON i.id=s.source_id
            LEFT JOIN accounting_tax_invoices l ON l.id=s.last_invoice_id
            ORDER BY s.state='ENDED',s.next_date,s.id
            """);
        for (var row:rows) {
            row.put("document",document(row));
            row.remove("template_json");
            row.put("issuer",decode(row.remove("issuer_json"),TaxInvoiceDocument.Party.class));
            row.put("next_date",date(row,"next_date").toString());
            if(row.get("end_month")!=null) row.put("end_month",date(row,"end_month").toString());
        }
        return rows;
    }

    private Map<String,Object> locked(long id,int version) {
        var rows=db.queryForList("SELECT * FROM accounting_invoice_series WHERE id=? AND version=? FOR UPDATE",id,version);
        if(rows.isEmpty()) throw new IllegalArgumentException("변경된 계약입니다. 새로고침해주세요.");
        return rows.get(0);
    }

    private boolean attempted(long id, LocalDate next) {
        return db.queryForObject("SELECT COUNT(*) FROM accounting_invoice_cycles WHERE series_id=? AND period_start=?",
            Integer.class,id,next.withDayOfMonth(1))>0;
    }

    public record Target(long id, Integer version) {}
    public record BatchSchedule(List<Target> targets, LocalDate date, boolean monthly) {}

    public void rescheduleAll(BatchSchedule batch,long user,LocalDate today) {
        if (batch.targets()==null || batch.targets().isEmpty() || batch.date()==null)
            throw new IllegalArgumentException("변경할 정기발행과 날짜를 선택해주세요.");
        // Lock in a consistent order. Each change joins this transaction, including its audit entry.
        var versions=new TreeMap<Long,Integer>();
        for (var target:batch.targets()) {
            if (target==null || target.version()==null || versions.put(target.id(),target.version())!=null)
                throw new IllegalArgumentException("선택한 정기발행을 다시 확인해주세요.");
        }
        tx.executeWithoutResult(status -> versions.forEach((id,version) ->
            change(id,new Action(version,"reschedule",batch.date(),batch.monthly()),user,today)));
    }

    public void change(long id,Action request,long user,LocalDate today) {
        tx.executeWithoutResult(t -> {
            var row=locked(id,request.version());
            String state=row.get("state").toString();
            if (Set.of("PROCESSING","ENDED").contains(state)) throw new IllegalArgumentException("처리 중이거나 종료된 계약입니다.");
            LocalDate next=date(row,"next_date");
            if ("reschedule".equals(request.action())) {
                LocalDate chosen=request.date();
                if (chosen==null || !YearMonth.from(next).equals(YearMonth.from(chosen)))
                    throw new IllegalArgumentException("해당 회차와 같은 월의 날짜를 선택해주세요.");
                LocalTime time=LocalTime.parse(row.get("issue_time").toString());
                if (chosen.isBefore(today) || (chosen.equals(today) && !time.isAfter(LocalTime.now(KOREA))))
                    throw new IllegalArgumentException("이미 지난 발행 시각입니다. 이후 날짜를 선택해주세요.");
                if (attempted(id,next))
                    throw new IllegalArgumentException("이미 발급을 시도한 회차입니다. 매출 내역을 확인해주세요.");
                int day=request.monthly()?chosen.getDayOfMonth():((Number)row.get("issue_day")).intValue();
                db.update("""
                    UPDATE accounting_invoice_series SET next_date=?,issue_day=?,message=IF(state='REVIEW',NULL,message),updated_by=?,version=version+1
                    WHERE id=?
                    """,chosen,day,user,id);
                audit(user,id,"UPDATE");
                return;
            }
            String message=null;
            String target=switch(request.action()) {
                case "approve" -> {
                    if(!state.equals("REVIEW") || !YearMonth.from(next).equals(YearMonth.from(today)))
                        throw new IllegalArgumentException("해당 발행월에 첫 달 내역을 확인해주세요.");
                    yield "APPROVED";
                }
                case "pause" -> {
                    if (!Set.of("ACTIVE","APPROVED","REVIEW").contains(state)) throw new IllegalArgumentException("일시정지할 수 없는 상태입니다.");
                    yield "PAUSED";
                }
                case "resume" -> {
                    if (attempted(id,next))
                        throw new IllegalArgumentException("이미 발급을 시도한 달입니다. 매출 내역에서 결과를 확인한 뒤 해당 회차를 건너뛰세요.");
                    if(!state.equals("PAUSED") && !state.equals("HOLD")) throw new IllegalArgumentException("재개할 수 없는 계약입니다.");
                    yield "REVIEW";
                }
                case "skip" -> {
                    var following=following(row);
                    next=following.date();
                    message=following.warning();
                    if (message!=null) yield "REVIEW";
                    yield state.equals("ACTIVE") ? "ACTIVE" : "REVIEW";
                }
                case "end" -> "ENDED";
                default -> throw new IllegalArgumentException("처리할 수 없는 요청입니다.");
            };
            if(row.get("end_month")!=null && next.withDayOfMonth(1).isAfter(date(row,"end_month"))) target="ENDED";
            db.update("UPDATE accounting_invoice_series SET state=?,next_date=?,message=?,updated_by=?,version=version+1 WHERE id=?",target,next,target.equals("ENDED")?null:message,user,id);
            audit(user,id,"UPDATE");
        });
    }

    @Scheduled(cron="15 * * * * *",zone="Asia/Seoul")
    public void dispatch() {
        dispatchAt(LocalDateTime.now(KOREA));
    }

    void dispatchAt(LocalDateTime now) {
        var dueRows=db.queryForList("""
            SELECT id,version,template_json FROM accounting_invoice_series
            WHERE state IN ('APPROVED','ACTIVE') AND (next_date<? OR (next_date=? AND issue_time<=?))
            ORDER BY next_date,issue_time,id LIMIT 100
            """,now.toLocalDate(),now.toLocalDate(),now.toLocalTime().toString().substring(0,5));
        for (var item:dueRows) {
            long id=((Number)item.get("id")).longValue();
            int version=((Number)item.get("version")).intValue();
            try {
                invoices.verifyDelivery(decode(item.get("template_json"),TaxInvoiceDocument.class).taxType());
                var claimed=tx.execute(t -> claim(id,version,now.toLocalDate()));
                long invoiceId=((Number)claimed.get("id")).longValue();
                var result=invoices.sendClaimedInvoice(invoiceId,claimed,false);
                finish(id,invoiceId,"ISSUED".equals(result.get("status")));
            } catch (RuntimeException e) {
                String message=e instanceof IllegalArgumentException ? e.getMessage() : "발급 결과를 확인해주세요. 자동 재시도를 중지했습니다.";
                db.update("""
                    UPDATE accounting_invoice_series SET state='HOLD',message=?,version=version+1
                    WHERE id=? AND version=? AND state IN ('ACTIVE','APPROVED')
                    """,message,id,version);
            }
        }
        // Recover the durable link if the process stopped after the provider call.
        for(var row:db.queryForList("""
            SELECT s.id,s.last_invoice_id,i.status FROM accounting_invoice_series s
            JOIN accounting_tax_invoices i ON i.id=s.last_invoice_id
            WHERE s.state='PROCESSING' AND i.status<>'SENDING'
            """)) {
            finish(((Number)row.get("id")).longValue(),((Number)row.get("last_invoice_id")).longValue(),"ISSUED".equals(row.get("status")));
        }
    }

    private Map<String,Object> claim(long id,int version,LocalDate today) {
        lockIssuer();
        var row=locked(id,version);
        LocalDate next=date(row,"next_date");
        if (!YearMonth.from(next).equals(YearMonth.from(today)) || next.isAfter(today))
            throw new IllegalArgumentException("지난달 미처리 건입니다. 발행 내역을 확인해주세요.");
        if (!remote.environment().equals(row.get("environment"))) throw new IllegalArgumentException("연동 환경이 변경되었습니다.");
        var issuer=decode(row.get("issuer_json"),TaxInvoiceDocument.Party.class);
        if(!issuer.equals(invoices.settings().get("issuer"))) throw new IllegalArgumentException("공급자 정보가 변경되었습니다. 계약을 다시 등록해주세요.");
        long previous=((Number)(row.get("last_invoice_id")==null?row.get("source_id"):row.get("last_invoice_id"))).longValue();
        if (db.queryForObject("SELECT COUNT(*) FROM accounting_tax_invoices i WHERE "+ELIGIBLE+" AND i.id=?",
                Integer.class,remote.environment(),previous)!=1)
            throw new IllegalArgumentException("직전 발행 건의 취소·수정 또는 전송 상태를 확인해주세요.");
        var doc=document(row);
        invoices.validateIssue(doc,issuer);
        var total=doc.validate(true).total();
        var month=next.withDayOfMonth(1);
        if(db.queryForObject("""
            SELECT COUNT(*) FROM accounting_tax_invoices WHERE customer_business_no=? AND total_amount=?
            AND deleted_at IS NULL AND status IN ('SCHEDULED','SENDING','ISSUED','UNKNOWN')
            AND ((write_date>=? AND write_date<?) OR (scheduled_date>=? AND scheduled_date<?))
            """,Integer.class,doc.customer().corpNum(),total,month,month.plusMonths(1),month,month.plusMonths(1))>0)
            throw new IllegalArgumentException("같은 달·사업자·금액의 발행 또는 예약 건이 있습니다.");
        long user=((Number)row.get("updated_by")).longValue();
        var saved=invoices.save(null,UUID.randomUUID().toString(),0,doc,issuer,user);
        long invoiceId=((Number)saved.get("id")).longValue();
        db.update("INSERT INTO accounting_invoice_cycles(series_id,period_start,invoice_id) VALUES(?,?,?)",id,month,invoiceId);
        db.update("UPDATE accounting_tax_invoices SET status='SENDING',environment=?,version=version+1 WHERE id=?",remote.environment(),invoiceId);
        db.update("UPDATE accounting_invoice_series SET state='PROCESSING',last_invoice_id=?,version=version+1 WHERE id=?",invoiceId,id);
        audit(user,id,"UPDATE");
        return saved;
    }

    private void finish(long id,long invoiceId,boolean success) {
        var rows=db.queryForList("SELECT * FROM accounting_invoice_series WHERE id=? AND state='PROCESSING' AND last_invoice_id=?",id,invoiceId);
        if (rows.isEmpty()) return;
        var row=rows.get(0);
        var next=success ? following(row) : new Schedule(date(row,"next_date"),"발급 내역에서 결과를 확인해주세요.");
        boolean ended=success && row.get("end_month")!=null && next.date().withDayOfMonth(1).isAfter(date(row,"end_month"));
        String state=!success ? "HOLD" : ended ? "ENDED" : next.warning()!=null ? "REVIEW" : "ACTIVE";
        db.update("""
            UPDATE accounting_invoice_series SET state=?,first_issued=IF(?,1,first_issued),message=?,next_date=?,
              version=version+1 WHERE id=? AND state='PROCESSING' AND last_invoice_id=?
            """,state,success,ended?null:next.warning(),next.date(),id,invoiceId);
    }
}
