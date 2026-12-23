package com.pentaworks.intranet.content;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

public class ResearchNoteTest {
    private final JdbcTemplate db = WorkshopRepairTest.database();
    private final TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(db.getDataSource()));
    private final ResearchNoteController notes = new ResearchNoteController(db,new ObjectMapper());
    private final TestingAuthenticationToken writer = new TestingAuthenticationToken("writer","");
    private final TestingAuthenticationToken editor = new TestingAuthenticationToken("other","");

    // H2 has no MariaDB DATE_FORMAT, but uses the same date and timestamp values.
    public static String format(java.sql.Timestamp date,String pattern) {
        if(date==null)return null;
        return date.toString().substring(0,pattern.contains("%H")?16:10);
    }

    @BeforeEach void setup() {
        db.execute("CREATE ALIAS DATE_FORMAT FOR 'com.pentaworks.intranet.content.ResearchNoteTest.format'");
        db.execute("ALTER TABLE users ADD active BOOLEAN DEFAULT TRUE");
        db.execute("ALTER TABLE files ADD mime_type VARCHAR(120)");
        db.execute("INSERT INTO workshop_repairs(id,equipment_name,work_date) VALUES(7,'측정기','2026-02-02')");
        db.execute("""
            CREATE TABLE research_notes(id BIGINT AUTO_INCREMENT PRIMARY KEY,project VARCHAR(160),
            topic_id BIGINT,title VARCHAR(160),researchers VARCHAR(255),research_date DATE,location VARCHAR(255),purpose TEXT,activity TEXT,
            result TEXT,next_step TEXT,author_id BIGINT,repair_id BIGINT,version INT DEFAULT 1,
            sample_key VARCHAR(40),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,edited_by BIGINT,edited_at TIMESTAMP)
            """);
        db.execute("CREATE TABLE research_projects(id BIGINT,name VARCHAR(160))");
        db.execute("CREATE TABLE research_topics(id BIGINT,project_id BIGINT)");
        db.execute("INSERT INTO research_projects VALUES (1,'시험 과제')");
        db.execute("INSERT INTO research_topics VALUES (1,1)");
        db.execute("CREATE TABLE research_note_files(note_id BIGINT,file_id BIGINT)");
        db.execute("CREATE TABLE research_note_editors(note_id BIGINT,user_id BIGINT)");
        db.execute("CREATE TABLE research_note_history(note_id BIGINT,version INT,revision TEXT,PRIMARY KEY(note_id,version))");
    }

    private ResearchNoteController.Draft draft(int version,List<Long> editors,List<Long> files) {
        return new ResearchNoteController.Draft(1L,"시험","시험 과제","연구원",LocalDate.of(2026,2,3),"연구소",
            "오차 분석","측정 "+version,"관찰","추가 측정",7L,version,editors,files);
    }

    @Test void editorsCanChangeContentButCannotDelegateOrOverwriteLaterRevisions() {
        long id = notes.create(draft(1,List.of(3L),List.of()),writer).get("id");
        assertEquals("측정기",notes.list(7L).get(0).get("repairName"));
        assertTrue(notes.list(8L).isEmpty());
        assertThrows(AccessDeniedException.class,()->notes.update(id,draft(1,List.of(),List.of()),editor));
        notes.update(id,draft(1,null,List.of()),editor);
        var conflict = assertThrows(ResponseStatusException.class,()->notes.update(id,draft(1,null,List.of()),writer));
        assertEquals(409,conflict.getStatusCode().value());
        assertEquals("작성자",notes.list(null).get(0).get("author"));
        assertEquals("타인",notes.list(null).get(0).get("editedBy"));
        notes.update(id,draft(2,List.of(),List.of()),writer);
        assertThrows(AccessDeniedException.class,()->notes.update(id,draft(3,null,List.of()),editor));
        assertEquals(2,notes.history(id).size());
    }

    @Test void invalidAttachmentRollsBackAllChangesAndPreservesThePreviousVersion() {
        db.update("INSERT INTO files(id,uploaded_by,upload_status,original_name) VALUES(10,2,'TEMP','측정표.pdf')");
        long id = notes.create(draft(1,List.of(3L),List.of(10L)),writer).get("id");
        assertThrows(IllegalArgumentException.class,()->tx.execute(s->notes.update(id,draft(1,null,List.of(10L)),editor)));
        assertTrue(notes.history(id).isEmpty());
        assertEquals(1,notes.list(null).get(0).get("version"));
        notes.update(id,draft(1,null,List.of()),editor);
        assertTrue(notes.history(id).get(0).toString().contains("측정표.pdf"));
    }
}
