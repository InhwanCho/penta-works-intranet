package com.pentaworks.intranet.content;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/research-notes")
public class ResearchNoteController {
    private final JdbcTemplate jdbc;
    public ResearchNoteController(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record Draft(@NotBlank @Size(max=160) String project,
                        @NotBlank @Size(max=255) String researchers, @NotNull LocalDate researchDate,
                        @NotBlank @Size(max=255) String location,
                        @NotBlank @Size(max=12000) String activity, @NotBlank @Size(max=12000) String result,
                        @NotNull @Size(max=20) List<@NotNull @Positive Long> fileIds) {}

    @GetMapping
    @Transactional(readOnly=true)
    public List<Map<String,Object>> list() {
        var notes = jdbc.queryForList("""
            SELECT n.id,n.project,n.researchers,DATE_FORMAT(n.research_date,'%Y-%m-%d') researchDate,
                   n.location,n.activity,n.result,DATE_FORMAT(n.created_at,'%Y-%m-%d %H:%i') createdAt,
                   COALESCE(u.name,'샘플 데이터') author
            FROM research_notes n LEFT JOIN users u ON u.id=n.author_id
            ORDER BY n.research_date DESC,n.id DESC
            """);
        var byNote = new HashMap<Long,List<Map<String,Object>>>();
        for (var file : jdbc.queryForList("""
            SELECT r.note_id,f.id,f.original_name name,f.mime_type mimeType FROM research_note_files r
            JOIN files f ON f.id=r.file_id WHERE f.deleted_at IS NULL ORDER BY f.id
            """)) {
            long noteId = ((Number)file.remove("note_id")).longValue();
            byNote.computeIfAbsent(noteId, key -> new ArrayList<>()).add(file);
        }
        for (var note : notes)
            note.put("files", byNote.getOrDefault(((Number)note.get("id")).longValue(), List.of()));
        return notes;
    }

    @PostMapping
    @Transactional
    public Map<String,Long> create(@Valid @RequestBody Draft draft, Authentication auth) {
        Long author = jdbc.queryForObject("SELECT id FROM users WHERE login_id=?", Long.class, auth.getName());
        var keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            PreparedStatement insert = connection.prepareStatement("""
                INSERT INTO research_notes(project,researchers,research_date,location,activity,result,author_id)
                VALUES(?,?,?,?,?,?,?)
                """, Statement.RETURN_GENERATED_KEYS);
            insert.setString(1,draft.project().strip());
            insert.setString(2,draft.researchers().strip());
            insert.setDate(3,java.sql.Date.valueOf(draft.researchDate()));
            insert.setString(4,draft.location().strip());
            insert.setString(5,draft.activity().strip());
            insert.setString(6,draft.result().strip());
            insert.setLong(7,author);
            return insert;
        },keys);
        long noteId = Objects.requireNonNull(keys.getKey()).longValue();
        for (long fileId : draft.fileIds()) {
            int updated = jdbc.update("""
                UPDATE files SET upload_status='ATTACHED',expires_at=NULL
                WHERE id=? AND uploaded_by=? AND deleted_at IS NULL AND upload_status='TEMP'
                """, fileId,author);
            if (updated != 1) throw new IllegalArgumentException("첨부자료를 다시 선택해주세요.");
            jdbc.update("INSERT INTO research_note_files(note_id,file_id) VALUES(?,?)",noteId,fileId);
        }
        return Map.of("id", noteId);
    }
}
