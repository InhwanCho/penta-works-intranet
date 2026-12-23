package com.pentaworks.intranet.content;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/research-notes")
public class ResearchNoteController {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    public ResearchNoteController(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    public record Draft(@Positive Long topicId, @Size(max=160) String title, @NotBlank @Size(max=160) String project,
                        @NotBlank @Size(max=255) String researchers, @NotNull @PastOrPresent LocalDate researchDate,
                        @NotBlank @Size(max=255) String location,
                        @Size(max=12000) String purpose, @NotBlank @Size(max=12000) String activity,
                        @NotBlank @Size(max=12000) String result, @Size(max=12000) String nextStep,
                        @Positive Long repairId, @Positive Integer version,
                        @Size(max=100) List<@NotNull @Positive Long> editorIds,
                        @NotNull @Size(max=20) List<@NotNull @Positive Long> fileIds) {}

    private static final String SELECT = """
        SELECT n.id,n.topic_id topicId,n.title,n.project,n.researchers,DATE_FORMAT(n.research_date,'%Y-%m-%d') researchDate,
               n.location,n.purpose,n.activity,n.result,n.next_step nextStep,n.version,n.repair_id repairId,
               w.equipment_name repairName,DATE_FORMAT(w.work_date,'%Y-%m-%d') repairDate,
               n.author_id authorId,COALESCE(u.name,'샘플 데이터') author,n.sample_key IS NOT NULL AS sample,
               DATE_FORMAT(n.created_at,'%Y-%m-%d %H:%i') createdAt,
               e.name editedBy,DATE_FORMAT(n.edited_at,'%Y-%m-%d %H:%i') editedAt
        FROM research_notes n LEFT JOIN users u ON u.id=n.author_id
        LEFT JOIN users e ON e.id=n.edited_by
        LEFT JOIN workshop_repairs w ON w.id=n.repair_id AND w.deleted_at IS NULL
        """;

    @GetMapping
    @Transactional(readOnly=true)
    public List<Map<String,Object>> list(@RequestParam(required=false) Long repairId) {
        var notes = repairId == null
            ? jdbc.queryForList(SELECT+" ORDER BY n.research_date DESC,n.id DESC")
            : jdbc.queryForList(SELECT+" WHERE w.id=? ORDER BY n.research_date DESC,n.id DESC",repairId);
        var indexed = new HashMap<Long,Map<String,Object>>();
        for (var n:notes) indexed.put(((Number)n.get("id")).longValue(),n);
        if(!notes.isEmpty()) {
            addRelated(indexed,"files","""
                SELECT r.note_id,f.id,f.original_name name,f.mime_type mimeType FROM research_note_files r
                JOIN files f ON f.id=r.file_id WHERE f.deleted_at IS NULL
                """,repairId);
            addRelated(indexed,"editors","""
                SELECT r.note_id,u.id,u.name FROM research_note_editors r
                JOIN users u ON u.id=r.user_id WHERE u.active=TRUE
                """,repairId);
        }
        return notes;
    }

    private void addRelated(Map<Long,Map<String,Object>> notes,String key,String sql,Long repairId) {
        var rows = repairId == null ? jdbc.queryForList(sql+" ORDER BY 2")
            : jdbc.queryForList(sql+" AND r.note_id IN (SELECT id FROM research_notes WHERE repair_id=?) ORDER BY 2",repairId);
        var grouped = new HashMap<Long,List<Map<String,Object>>>();
        for (var row:rows) grouped.computeIfAbsent(((Number)row.remove("note_id")).longValue(), k->new ArrayList<>()).add(row);
        notes.forEach((id,n)->n.put(key,grouped.getOrDefault(id,List.of())));
    }

    @GetMapping("/{id}/history")
    public List<Object> history(@PathVariable long id) {
        return jdbc.query("SELECT revision FROM research_note_history WHERE note_id=? ORDER BY version DESC",
            (rs,i)-> {
                try { return mapper.readValue(rs.getString(1),Object.class); }
                catch(JsonProcessingException ex) { throw new IllegalStateException(ex); }
            },id);
    }

    @PostMapping
    @Transactional
    public Map<String,Long> create(@Valid @RequestBody Draft draft, Authentication auth) {
        long author = currentUser(auth);
        validateRepair(draft.repairId());
        validateTopic(draft);
        var keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var insert = connection.prepareStatement("""
                INSERT INTO research_notes(project,researchers,research_date,location,activity,result,author_id,purpose,next_step,repair_id,topic_id,title)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """, new String[]{"id"});
            insert.setString(1,draft.project().strip());
            insert.setString(2,draft.researchers().strip());
            insert.setDate(3,java.sql.Date.valueOf(draft.researchDate()));
            insert.setString(4,draft.location().strip());
            insert.setString(5,draft.activity().strip());
            insert.setString(6,draft.result().strip());
            insert.setLong(7,author);
            insert.setString(8,draft.purpose());
            insert.setString(9,draft.nextStep());
            insert.setObject(10,draft.repairId());
            insert.setObject(11,draft.topicId());
            insert.setString(12,draft.title());
            return insert;
        },keys);
        long id = Objects.requireNonNull(keys.getKey()).longValue();
        if (draft.editorIds()!=null) replaceEditors(id,draft.editorIds());
        attach(id,author,draft.fileIds());
        return Map.of("id",id);
    }

    @PutMapping("/{id}")
    @Transactional
    public Map<String,Long> update(@PathVariable long id,@Valid @RequestBody Draft draft,Authentication auth) {
        // Serialize mutations on the note, including editor revocations.
        int version = jdbc.queryForObject("SELECT version FROM research_notes WHERE id=? FOR UPDATE",Integer.class,id);
        long actor = currentUser(auth);
        boolean manager = Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT COUNT(*)>0 FROM users u JOIN research_notes n ON n.id=?
            WHERE u.id=? AND (u.role='ADMIN' OR n.author_id=u.id)
            """,Boolean.class,id,actor));
        if(!manager && (draft.editorIds()!=null || jdbc.queryForObject(
                "SELECT COUNT(*) FROM research_note_editors WHERE note_id=? AND user_id=?",Integer.class,id,actor)==0))
            throw new AccessDeniedException("작성자와 지정된 공동 편집자만 수정할 수 있습니다.");
        if(!Objects.equals(draft.version(),version))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"다른 분이 먼저 수정했습니다. 최신 기록을 확인해 주세요.");
        var before = jdbc.queryForMap(SELECT+" WHERE n.id=?",id);
        validateTopic(draft);
        if(before.get("topicId") instanceof Number tid && !Objects.equals(tid.longValue(),draft.topicId()))
            throw new IllegalArgumentException("연구 주제를 확인하세요.");
        Long previousRepair = before.get("repairId") instanceof Number value ? value.longValue() : null;
        if(!Objects.equals(previousRepair,draft.repairId())) validateRepair(draft.repairId());
        before.put("files",jdbc.queryForList("""
                SELECT f.id,f.original_name name,f.mime_type mimeType FROM research_note_files r
                JOIN files f ON f.id=r.file_id WHERE note_id=? ORDER BY f.id
                """,id));
        before.put("editors",jdbc.queryForList("""
                SELECT u.id,u.name FROM research_note_editors r JOIN users u ON u.id=r.user_id WHERE note_id=? ORDER BY u.id
                """,id));
        try {
            jdbc.update("INSERT INTO research_note_history(note_id,version,revision) VALUES(?,?,?)",
                id,version,mapper.writeValueAsString(before));
        } catch(JsonProcessingException ex) { throw new IllegalStateException(ex); }
        jdbc.update("""
            UPDATE research_notes SET project=?,researchers=?,research_date=?,location=?,purpose=?,activity=?,result=?,
                next_step=?,repair_id=?,topic_id=?,title=?,version=version+1,edited_by=?,edited_at=CURRENT_TIMESTAMP WHERE id=?
            """, draft.project().strip(),draft.researchers().strip(),draft.researchDate(),draft.location().strip(),
            draft.purpose(),draft.activity().strip(),draft.result().strip(),draft.nextStep(),draft.repairId(),draft.topicId(),draft.title(),actor,id);
        if(manager && draft.editorIds()!=null) replaceEditors(id,draft.editorIds());
        attach(id,actor,draft.fileIds());
        return Map.of("id",id);
    }

    private void validateTopic(Draft d) {
        if(d.topicId()==null || d.title()==null || d.title().isBlank() || jdbc.queryForObject("""
            SELECT COUNT(*) FROM research_topics t JOIN research_projects p ON p.id=t.project_id
            WHERE t.id=? AND p.name=?
            """,Integer.class,d.topicId(),d.project().strip())!=1)
            throw new IllegalArgumentException("연구 주제와 제목을 확인하세요.");
    }

    private long currentUser(Authentication auth) {
        return jdbc.queryForObject("SELECT id FROM users WHERE login_id=? AND active=TRUE",Long.class,auth.getName());
    }
    private void validateRepair(Long repairId) {
        if(repairId!=null && jdbc.queryForObject("SELECT COUNT(*) FROM workshop_repairs WHERE id=? AND deleted_at IS NULL",
                Integer.class,repairId)==0) throw new IllegalArgumentException("수리 기록을 다시 선택해 주세요.");
    }
    private void replaceEditors(long id,List<Long> ids) {
        jdbc.update("DELETE FROM research_note_editors WHERE note_id=?",id);
        for(long uid:new LinkedHashSet<>(ids)) {
            if(jdbc.update("""
                INSERT INTO research_note_editors(note_id,user_id) SELECT ?,id FROM users WHERE id=? AND active=TRUE
                """,id,uid)!=1) throw new IllegalArgumentException("공동 편집자를 다시 선택해 주세요.");
        }
    }
    private void attach(long noteId,long actor,List<Long> fileIds) {
        if(fileIds.isEmpty())return;
        if(jdbc.queryForObject("SELECT COUNT(*) FROM research_note_files WHERE note_id=?",Integer.class,noteId)
                +fileIds.size()>20) throw new IllegalArgumentException("첨부자료는 총 20개까지 등록할 수 있습니다.");
        for(long fileId:fileIds) {
            int updated=jdbc.update("""
                UPDATE files SET upload_status='ATTACHED',expires_at=NULL
                WHERE id=? AND uploaded_by=? AND deleted_at IS NULL AND upload_status='TEMP'
                """,fileId,actor);
            if(updated!=1)throw new IllegalArgumentException("첨부자료를 다시 선택해주세요.");
            jdbc.update("INSERT INTO research_note_files(note_id,file_id) VALUES(?,?)",noteId,fileId);
        }
    }
}
