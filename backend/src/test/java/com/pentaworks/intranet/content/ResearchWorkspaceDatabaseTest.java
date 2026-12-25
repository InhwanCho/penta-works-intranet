package com.pentaworks.intranet.content;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pentaworks.intranet.accounting.AccountingService;
import com.pentaworks.intranet.files.FileController;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="RESEARCH_TEST_DB_URL",matches="jdbc:mariadb://127\\.0\\.0\\.1:[0-9]+/mysql")
class ResearchWorkspaceDatabaseTest {
    @Test void migratesNotesAndExportsOnlyVisibleOriginals(@TempDir Path root) throws Exception {
        String url=System.getenv("RESEARCH_TEST_DB_URL");
        String name="research_test_"+UUID.randomUUID().toString().replace("-","");
        var admin=new JdbcTemplate(new DriverManagerDataSource(url,"root",""));
        admin.execute("CREATE DATABASE "+name);
        try {
            var source=new DriverManagerDataSource(url.replace("/mysql","/"+name),"root","");
            var db=new JdbcTemplate(source);
            var scripts=new ResourceDatabasePopulator();
            for(String migration:List.of("001_schema","002_service_schema","013_accounting","014_accounting_import","015_sessions_sync_history","033_card_statement","059_research_notes","061_research_collaboration"))
                scripts.addScript(new FileSystemResource("../database/init/"+migration+".sql"));
            scripts.execute(source);
            db.update("INSERT INTO users(login_id,password_hash,name,role) VALUES ('a','x','A','USER'),('b','x','B','USER'),('c','x','C','ACCOUNTING')");
            db.update("""
                INSERT INTO research_notes(project,researchers,research_date,location,activity,result,author_id)
                VALUES('기존 과제','A','2026-12-01','연구실','측정','확인',1)
                """);
            var migration=new ResourceDatabasePopulator(new FileSystemResource("../database/init/063_research_workspace.sql"));
            migration.execute(source);
            migration.execute(source);
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM research_notes WHERE topic_id IS NOT NULL",Integer.class));
            var links=new ResourceDatabasePopulator(new FileSystemResource("../database/init/071_research_card_link.sql"));
            links.execute(source);
            links.execute(source);
            var files=new FileController(db,root.toString());
            var workspace=new ResearchWorkspace(db,new ObjectMapper(),files);
            var writer=new TestingAuthenticationToken("a","");
            var other=new TestingAuthenticationToken("b","");
            var finance=new TestingAuthenticationToken("c","");
            byte[] original={1,2,3,4,5};
            long fileId=(Long)files.upload(new MockMultipartFile("file","영수증.pdf","application/pdf",original),writer).get("id");
            var draft=new ResearchWorkspace.Expense(null,null,1,LocalDate.of(2026,12,1),"구매처","측정",
                List.of(new ResearchWorkspace.Item("센서",4,12000),new ResearchWorkspace.Item("배선",1,8000)),
                false,"검토 전","청구 대기",List.of(new ResearchWorkspace.Document(fileId,"영수증")),null,false);
            var tx=new TransactionTemplate(new DataSourceTransactionManager(source));
            tx.execute(status->{
                try{return workspace.expense(draft,writer);}
                catch(Exception ex){throw new IllegalStateException(ex);}
            });
            assertEquals(20000,db.queryForObject("SELECT amount FROM research_expenses",Long.class));
            assertEquals(List.of(),workspace.workspace(other).get("expenses"));
            assertEquals(List.of(),workspace.workspace(other).get("documents"));
            assertThrows(AccessDeniedException.class,()->files.content(fileId,true,other));
            assertThrows(ResponseStatusException.class,()->workspace.evidence(null,null,null,null,other,new MockHttpServletResponse()));
            assertThrows(ResponseStatusException.class,()->workspace.evidence(null,null,YearMonth.of(2026,11),null,writer,new MockHttpServletResponse()));
            var response=new MockHttpServletResponse();
            workspace.evidence(1L,1L,YearMonth.of(2026,12),Set.of(1L),finance,response);
            try(var zip=new ZipInputStream(new ByteArrayInputStream(response.getContentAsByteArray()))){
                assertTrue(zip.getNextEntry().getName().endsWith("/영수증.pdf"));
                assertArrayEquals(original,zip.readAllBytes());
                assertNull(zip.getNextEntry());
            }
            db.update("INSERT INTO accounting_cards(issuer,card_num_masked,alias) VALUES('BC','1234','테스트')");
            db.update("""
                INSERT INTO accounting_card_transactions(card_id,source_event_key,approval_date,time_precision,event_type,billed_amount,merchant_name,source_filename,raw_payload,imported_by)
                VALUES(1,'test1','2026-12-01','DAY','SNAPSHOT',20000,'구매처','test.xlsx','{}',1),
                      (1,'test2','2026-12-01','DAY','CANCELLATION',20000,'취소','test.xlsx','{}',1)
                """);
            assertThrows(AccessDeniedException.class,()->workspace.cards(null,1L,writer));
            assertEquals(1,workspace.cards(YearMonth.of(2026,12),null,finance).size());
            var link=new ResearchWorkspace.Expense(1L,1,1,draft.purchased(),draft.vendor(),draft.purpose(),
                draft.items(),false,"검토 전","청구 대기",List.of(),1L,false);
            assertThrows(AccessDeniedException.class,()->workspace.expense(link,writer));
            workspace.expense(link,finance);
            assertEquals(1L,((Number)workspace.cards(null,1L,finance).get(0).get("expenseId")).longValue());
            var accounting=new AccountingService(db,new ObjectMapper(),null,new DataSourceTransactionManager(source),null);
            var ledger=accounting.transactions(true,LocalDate.of(2026,12,1),LocalDate.of(2026,12,31),null,1);
            assertTrue(((List<?>)ledger.get("rows")).stream().anyMatch(row->row instanceof java.util.Map<?,?> entry
                && entry.get("research_expense_id") instanceof Number n && n.longValue()==1L));
            assertThrows(IllegalArgumentException.class,()->accounting.removeCard(1L,false,3L));
            assertThrows(ResponseStatusException.class,()->workspace.expense(new ResearchWorkspace.Expense(null,null,1,
                draft.purchased(),draft.vendor(),draft.purpose(),draft.items(),false,"검토 전","청구 대기",List.of(),1L,false),finance));
            assertThrows(IllegalArgumentException.class,()->workspace.expense(new ResearchWorkspace.Expense(null,null,1,
                draft.purchased(),draft.vendor(),draft.purpose(),List.of(draft.items().get(0)),false,"검토 전","청구 대기",List.of(),1L,false),finance));
            workspace.expense(new ResearchWorkspace.Expense(1L,2,1,draft.purchased(),draft.vendor(),draft.purpose(),
                draft.items(),false,"검토 전","청구 대기",List.of(),null,true),finance);
            assertNull(workspace.cards(null,1L,finance).get(0).get("expenseId"));
        } finally {
            admin.execute("DROP DATABASE "+name);
        }
    }
}
