package com.pentaworks.intranet.content;

import com.pentaworks.intranet.accounting.ResearchCards;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pentaworks.intranet.files.FileController;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;
import java.util.zip.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/research-notes")
public class ResearchWorkspace {
    private final JdbcTemplate db;
    private final ObjectMapper mapper;
    private final FileController files;

    public ResearchWorkspace(JdbcTemplate db,ObjectMapper mapper,FileController files) {
        this.db=db;
        this.mapper=mapper;
        this.files=files;
    }

    record Actor(long id,boolean finance,boolean admin) {}
    private Actor actor(Authentication auth) {
        return db.queryForObject("SELECT id,role FROM users WHERE login_id=? AND active=TRUE",
            (rs,i)->new Actor(rs.getLong(1),Set.of("ADMIN","ACCOUNTING").contains(rs.getString(2)),"ADMIN".equals(rs.getString(2))),auth.getName());
    }

    public record Document(@Positive long id,@NotBlank String kind) {}
    public record Project(Long id,Integer version,@NotBlank @Size(max=160) String name,
        @Size(max=4000) @NotNull String goal,@Size(max=255) @NotNull String members,
        LocalDate starts,LocalDate ends,@NotNull @Pattern(regexp="준비|진행 중|완료|보류") String status,
        @NotNull @Size(max=20) List<@NotNull @Valid Document> documents) {}
    public record Topic(@Positive long projectId,@NotBlank @Size(max=160) String name,@NotNull @Size(max=4000) String goal) {}
    public record Item(@NotBlank @Size(max=160) String name,@Positive @Max(1000000) int quantity,
        @PositiveOrZero @Max(999999999999L) long amount) {}
    public record Expense(Long id,Integer version,@Positive long topicId,@NotNull @PastOrPresent LocalDate purchased,
        @NotBlank @Size(max=160) String vendor,@NotBlank @Size(max=4000) String purpose,
        @NotEmpty @Size(max=50) List<@NotNull @Valid Item> items,boolean overseas,
        @NotNull @Pattern(regexp="검토 전|대상|제외") String deduction,
        @NotNull @Pattern(regexp="작성 중|청구 대기|청구 완료") String status,
        @NotNull @Size(max=20) List<@NotNull @Valid Document> documents,
        @Positive Long cardTransactionId, boolean unlinkCard) {}

    @GetMapping("/cards")
    public List<Map<String,Object>> cards(@RequestParam(required=false) YearMonth month,
                                          @RequestParam(required=false) Long id, Authentication auth) {
        if(!actor(auth).finance) throw new AccessDeniedException("카드내역 조회 권한이 없습니다.");
        if(id==null && month==null) throw new IllegalArgumentException("카드 조회월을 선택하세요.");
        var range=id!=null ? "t.id=?" : "t.approval_date>=? AND t.approval_date<?";
        Object[] args=id!=null ? new Object[]{id} : new Object[]{month.atDay(1),month.plusMonths(1).atDay(1)};
        return db.queryForList("""
            SELECT t.id,DATE_FORMAT(t.approval_date,'%%Y-%%m-%%d') purchased,t.merchant_name vendor,
                   %s amount,c.alias cardName,c.card_num_masked masked,e.id expenseId,
                   IF(t.source_sheet='BC_HISTORY_BILL','결제일','승인일') dateBasis
            FROM accounting_card_transactions t JOIN accounting_cards c ON c.id=t.card_id
            LEFT JOIN research_expenses e ON e.card_transaction_id=t.id
            WHERE %s AND %s ORDER BY t.approval_date DESC,t.id DESC
            """.formatted(ResearchCards.AMOUNT,range,ResearchCards.ELIGIBLE),args);
    }

    @GetMapping("/workspace")
    @Transactional(readOnly=true)
    public Map<String,Object> workspace(Authentication auth) {
        Actor a=actor(auth);
        return Map.of("projects",db.queryForList("""
            SELECT id,name,goal,members,DATE_FORMAT(starts,'%Y-%m-%d') starts,DATE_FORMAT(ends,'%Y-%m-%d') ends,
            status,version,owner_id ownerId FROM research_projects ORDER BY id DESC
            """),"topics",db.queryForList("""
            SELECT t.id,t.project_id projectId,t.name,t.goal,u.name owner FROM research_topics t
            LEFT JOIN users u ON u.id=t.owner_id ORDER BY t.id DESC
            """),"expenses",db.queryForList("""
            SELECT e.id,e.topic_id topicId,DATE_FORMAT(e.purchased,'%Y-%m-%d') purchased,e.vendor,e.items,e.amount,
            IF(?,e.card_transaction_id,NULL) cardTransactionId,
            e.purpose,e.overseas,e.deduction,e.status,e.version,e.author_id authorId,u.name author,
            v.name editedBy,DATE_FORMAT(e.edited_at,'%Y-%m-%d %H:%i') editedAt
            FROM research_expenses e JOIN users u ON u.id=e.author_id JOIN users v ON v.id=e.edited_by
            WHERE ? OR e.author_id=? ORDER BY e.purchased DESC,e.id DESC
            """,a.finance,a.finance,a.id),"documents",db.queryForList("""
            SELECT f.id,d.kind,d.project_id projectId,d.expense_id expenseId,f.original_name name FROM research_documents d
            JOIN files f ON f.id=d.file_id LEFT JOIN research_expenses e ON e.id=d.expense_id
            WHERE f.deleted_at IS NULL AND (d.project_id IS NOT NULL OR ? OR e.author_id=?) ORDER BY f.id
            """,a.finance,a.id));
    }

    @PostMapping("/projects")
    @Transactional
    public Map<String,Long> project(@Valid @RequestBody Project p,Authentication auth) {
        var a=actor(auth);
        if(p.starts!=null && p.ends!=null && p.ends.isBefore(p.starts))throw new IllegalArgumentException("기간을 확인하세요.");
        Long id=p.id;
        if(id==null){
            db.update("INSERT INTO research_projects(name,goal,members,starts,ends,status,owner_id,edited_by) VALUES(?,?,?,?,?,?,?,?)",
                p.name.strip(),p.goal,p.members,p.starts,p.ends,p.status,a.id,a.id);
            id=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        } else if(db.update("""
            UPDATE research_projects SET goal=?,members=?,starts=?,ends=?,status=?,version=version+1,edited_by=?,edited_at=NOW()
            WHERE id=? AND version=? AND (owner_id=? OR ?)
            """,p.goal,p.members,p.starts,p.ends,p.status,a.id,id,p.version,a.id,a.admin)!=1)throw conflict();
        attach(a,id,null,p.documents);
        return Map.of("id",id);
    }

    @PostMapping("/topics")
    @Transactional
    public Map<String,Long> topic(@Valid @RequestBody Topic t,Authentication auth) {
        db.update("INSERT INTO research_topics(project_id,name,goal,owner_id) VALUES(?,?,?,?)",t.projectId,t.name.strip(),t.goal,actor(auth).id);
        return Map.of("id",db.queryForObject("SELECT LAST_INSERT_ID()",Long.class));
    }

    static long expenseTotal(List<Item> items,String status,String deduction,Long cardId) {
        if(items.stream().anyMatch(i -> i.amount()==0)){
            if(cardId!=null || !"작성 중".equals(status) || !"검토 전".equals(deduction))
                throw new IllegalArgumentException("금액 미정 내역은 카드 연결 없이 작성 중·검토 전으로만 저장할 수 있습니다.");
            return 0;
        }
        return items.stream().mapToLong(Item::amount).sum();
    }

    @PostMapping("/expenses")
    @Transactional
    public Map<String,Long> expense(@Valid @RequestBody Expense e,Authentication auth) throws JsonProcessingException {
        var a=actor(auth);
        Long id=e.id;
        long total=expenseTotal(e.items,e.status,e.deduction,e.cardTransactionId);
        String items=mapper.writeValueAsString(e.items);
        if(!a.finance && (!e.deduction.equals("검토 전") || e.status.equals("청구 완료")))
            throw new AccessDeniedException("회계 담당자만 처리할 수 있습니다.");
        if(!a.finance && (e.unlinkCard || e.cardTransactionId!=null))
            throw new AccessDeniedException("회계 담당자만 카드내역을 연결할 수 있습니다.");
        if(e.cardTransactionId!=null){
            if(e.unlinkCard) throw new IllegalArgumentException("카드 연결 상태를 확인하세요.");
            var amounts=db.queryForList("SELECT "+ResearchCards.AMOUNT+" FROM accounting_card_transactions t WHERE t.id=? AND "+ResearchCards.ELIGIBLE+" FOR UPDATE",
                Long.class,e.cardTransactionId);
            if(amounts.isEmpty() || amounts.get(0)!=total)
                throw new IllegalArgumentException("연결 가능한 카드내역과 품목 합계가 일치하는지 확인하세요.");
            var linked=db.queryForList("SELECT id FROM research_expenses WHERE card_transaction_id=? FOR UPDATE",Long.class,e.cardTransactionId);
            if(!linked.isEmpty() && !linked.get(0).equals(id))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"이미 다른 연구비에 연결된 카드내역입니다.");
        } else if(id!=null && !e.unlinkCard) {
            var old=db.queryForList("SELECT amount FROM research_expenses WHERE id=? AND card_transaction_id IS NOT NULL AND (author_id=? OR ?) FOR UPDATE",Long.class,id,a.id,a.finance);
            if(!old.isEmpty() && old.get(0)!=total)
                throw new IllegalArgumentException("카드 연결 금액 변경은 회계 담당자가 연결을 해제한 뒤 가능합니다.");
        }
        if(id==null){
            db.update("""
                INSERT INTO research_expenses(topic_id,purchased,vendor,items,amount,purpose,overseas,deduction,status,author_id,edited_by)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """,e.topicId,e.purchased,e.vendor,items,total,e.purpose,e.overseas,e.deduction,e.status,a.id,a.id);
            id=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        }else if(db.update("""
            UPDATE research_expenses SET topic_id=?,purchased=?,vendor=?,items=?,amount=?,purpose=?,overseas=?,
            deduction=?,status=?,edited_by=?,edited_at=NOW(),version=version+1
            WHERE id=? AND version=? AND (? OR (author_id=? AND status<>'청구 완료' AND deduction='검토 전'))
            """,e.topicId,e.purchased,e.vendor,items,total,e.purpose,e.overseas,e.deduction,e.status,a.id,id,e.version,a.finance,a.id)!=1)throw conflict();
        if(e.unlinkCard || e.cardTransactionId!=null)
            db.update("UPDATE research_expenses SET card_transaction_id=? WHERE id=?",e.cardTransactionId,id);
        attach(a,null,id,e.documents);
        return Map.of("id",id);
    }

    private ResponseStatusException conflict(){
        return new ResponseStatusException(HttpStatus.CONFLICT,"변경된 내역이 있거나 편집 권한이 없습니다. 새로고침 후 확인하세요.");
    }

    private void attach(Actor a,Long project,Long expense,List<Document> docs) {
        for(var d:docs) {
            var kinds=project==null?Set.of("영수증","거래명세서","인보이스","주문내역서","기타"):Set.of("계획서","결과보고서","기타");
            if(!kinds.contains(d.kind) || db.update("""
                UPDATE files SET upload_status='ATTACHED',expires_at=NULL
                WHERE id=? AND uploaded_by=? AND deleted_at IS NULL AND upload_status='TEMP'
                """,d.id,a.id)!=1)throw new IllegalArgumentException("첨부 자료를 확인하세요.");
            db.update("INSERT INTO research_documents(file_id,project_id,expense_id,kind) VALUES(?,?,?,?)",d.id,project,expense,d.kind);
        }
    }

    @GetMapping("/evidence.zip")
    public void evidence(@RequestParam(required=false) Long topicId,@RequestParam(required=false) Long projectId,
                         @RequestParam(required=false) YearMonth month,@RequestParam(required=false) Set<Long> ids,
                         Authentication auth,HttpServletResponse response) throws IOException {
        var a=actor(auth);
        var rows=db.queryForList("""
            SELECT f.id,f.original_name,d.kind,e.id expense_id,e.topic_id,e.purchased
            FROM research_documents d JOIN research_expenses e ON e.id=d.expense_id
            JOIN research_topics t ON t.id=e.topic_id JOIN files f ON f.id=d.file_id
            WHERE f.deleted_at IS NULL AND (? OR e.author_id=?)
              AND (? IS NULL OR t.id=?) AND (? IS NULL OR t.project_id=?)
              AND (? IS NULL OR DATE_FORMAT(e.purchased,'%Y-%m')=?)
            ORDER BY e.id,f.id
            """,a.finance,a.id,topicId,topicId,projectId,projectId,month==null?null:month.toString(),month==null?null:month.toString());
        if(ids!=null)rows.removeIf(row->!ids.contains(((Number)row.get("expense_id")).longValue()));
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"내보낼 자료가 없습니다.");
        var entries=new LinkedHashMap<String,org.springframework.core.io.Resource>();
        for(var row:rows){
            long fid=((Number)row.get("id")).longValue();
            String name=row.get("original_name").toString().replaceAll("[\\\\\\\\/:*?\"<>|\\p{Cntrl}]","_");
            if(name.equals(".") || name.equals("..") || name.isBlank())name="file-"+fid;
            String key="주제-"+row.get("topic_id")+"/"+row.get("purchased")+"-"+row.get("expense_id")+"/"+row.get("kind")+"-"+fid+"/"+name;
            entries.put(key,files.content(fid,true,auth).getBody());
        }
        response.setHeader("Content-Disposition","attachment; filename=research-evidence.zip");
        response.setHeader("Cache-Control","no-store");
        response.setContentType("application/zip");
        try(var zip=new ZipOutputStream(response.getOutputStream())){
            zip.setLevel(0);
            for(var entry:entries.entrySet()){
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                try(var input=entry.getValue().getInputStream()){input.transferTo(zip);}
                zip.closeEntry();
            }
        }
    }
}
