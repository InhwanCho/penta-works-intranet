package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import java.time.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named="ACCOUNTING_TEST_DB_URL", matches="jdbc:mariadb://127\\.0\\.0\\.1:[0-9]+/mysql")
class TaxInvoiceDatabaseTest {
    JdbcTemplate admin,jdbc;String db;TaxInvoiceService service;TaxInvoiceClient remote;
    @BeforeEach void setup(){String url=System.getenv("ACCOUNTING_TEST_DB_URL");admin=new JdbcTemplate(new DriverManagerDataSource(url,"root",""));db="tax_api_test_"+UUID.randomUUID().toString().replace("-","");admin.execute("CREATE DATABASE "+db);
        var data=new DriverManagerDataSource(url.replace("/mysql","/"+db),"root","");jdbc=new JdbcTemplate(data);
        var scripts=new ResourceDatabasePopulator();for(String s:List.of("001_schema.sql","002_service_schema.sql","013_accounting.sql","017_tax_invoices.sql","023_invoice_customers.sql","031_invoice_issue_time.sql","032_invoice_schedule.sql","034_invoice_corrections.sql","036_invoice_archive.sql","014_accounting_import.sql","022_cash_planning.sql","025_counterparty_ledger.sql","037_ledger_invoice.sql","051_invoice_schedule_time.sql","052_invoice_email_history.sql","060_recurring_invoices.sql","062_recurring_business_day.sql"))scripts.addScript(new FileSystemResource("../database/init/"+s));scripts.execute(data);
        jdbc.update("INSERT INTO users(id,login_id,password_hash,name,role) VALUES(1,'test','test','테스트','ACCOUNTING')");
        remote=mock(TaxInvoiceClient.class);when(remote.ready()).thenReturn(true);when(remote.environment()).thenReturn("test");when(remote.corpNumber()).thenReturn("6758700483");
        service=new TaxInvoiceService(jdbc,new ObjectMapper().findAndRegisterModules(),remote,new DataSourceTransactionManager(data));service.saveIssuer(TaxInvoiceDocumentTest.party(),0,1);
    }
    @AfterEach void cleanup(){if(admin!=null&&db!=null)admin.execute("DROP DATABASE "+db);}
    @Test void resendUsesExistingDocumentAndPreservesOriginalAndTransmission() {
        var original=save();
        long id=((Number)original.get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',environment='test',nts_state='4' WHERE id=?",id);
        when(remote.state(anyString())).thenReturn(Map.of("BarobillState","3014"));
        when(remote.resendEmail(anyString(),anyString())).thenReturn(1,-123).thenThrow(new RuntimeException("timeout"));
        assertThrows(IllegalArgumentException.class,()->service.resendEmail(id,0,"a@b.com,c@d.com",1));
        assertEquals("ACCEPTED",service.resendEmail(id,0,"correct@example.com",1).get("result"));
        assertThrows(RuntimeException.class,()->service.resendEmail(id,0,"correct@example.com",1));
        verify(remote).resendEmail(original.get("mgt_key").toString(),"correct@example.com");
        assertEquals("FAILED",service.resendEmail(id,1,"other@example.com",1).get("result"));
        assertEquals("UNKNOWN",service.resendEmail(id,2,"other@example.com",1).get("result"));
        assertEquals(3,((List<?>)service.emailHistory(id).get("rows")).size());
        assertEquals(original.get("document"),service.detail(id).get("document"));
        assertEquals("4",service.detail(id).get("nts_state"));
        verify(remote,never()).issue(anyString(),any(),any());
        verify(remote,never()).sendToNts(anyString());
    }
    @Test void immediateIssuesOnceAndDoesNotClaimFinalDelivery() {
        long id=((Number)save().get("id")).longValue();
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        when(remote.sendToNts(anyString())).thenReturn(1);
        var result=service.issueNow(id,0,1,true);
        assertEquals("ISSUED",result.get("status"));
        assertEquals("2",result.get("nts_state"));
        assertThrows(RuntimeException.class,()->service.issueNow(id,0,1,true));
        verify(remote).issue(anyString(),any(),any());
        verify(remote).sendToNts(result.get("mgt_key").toString());
    }
    @Test void uncertainTransmissionKeepsIssuedDocumentAndRequiresFreshState() {
        long id=((Number)save().get("id")).longValue();
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        when(remote.sendToNts(anyString())).thenThrow(new RuntimeException("timeout")).thenReturn(1);
        var result=service.issueNow(id,0,1,true);
        assertEquals("ISSUED",result.get("status"));
        assertNotNull(result.get("error_message"));
        when(remote.state(anyString())).thenReturn(Map.of("BarobillState","3014","NTSSendState","1","NTSSendKey","","IssueDT","20261201130000"));
        var fresh=service.sync(id,1);
        int version=((Number)fresh.get("version")).intValue();
        assertEquals("2",service.transmit(id,version,1).get("nts_state"));
        assertThrows(RuntimeException.class,()->service.transmit(id,version,1));
        verify(remote).issue(anyString(),any(),any());
        verify(remote,times(2)).sendToNts(anyString());
    }
    @Test void scheduledIssueChecksCompanyOptionAgainAndNeverRequestsImmediateDelivery() {
        long id=((Number)save().get("id")).longValue();
        var tomorrow=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).plusDays(1);
        assertThrows(IllegalArgumentException.class,()->service.schedule(id,0,tomorrow,"25:30",1));
        assertEquals("09:45",service.schedule(id,0,tomorrow,"09:45",1).get("scheduled_time"));
        jdbc.update("UPDATE accounting_tax_invoices SET scheduled_date=CURRENT_DATE-INTERVAL 1 DAY WHERE id=?",id);
        doThrow(new IllegalArgumentException("setting changed")).when(remote).requireNextDay(anyInt());
        service.dispatchScheduled();
        verify(remote,never()).issue(anyString(),any(),any());
        verify(remote,never()).sendToNts(anyString());
        assertEquals("FAILED",service.detail(id).get("status"));
    }
    @Test void onlyClosedInvoicesCanBeRemovedAtTheirCurrentVersion() {
        var row=save(); long id=((Number)row.get("id")).longValue();
        int version=((Number)row.get("version")).intValue();
        assertThrows(RuntimeException.class,()->service.deleteClosed(id,version,1));
        jdbc.update("UPDATE accounting_tax_invoices SET status='FAILED' WHERE id=?",id);
        assertThrows(RuntimeException.class,()->service.deleteClosed(id,version+1,1));
        service.deleteClosed(id,version,1);
        assertThrows(org.springframework.web.server.ResponseStatusException.class,()->service.detail(id));
        assertEquals("FAILED",jdbc.queryForObject("SELECT status FROM accounting_tax_invoices WHERE id=? AND deleted_at IS NOT NULL",String.class,id));
    }
    @Test void schedulerRefreshesPendingIssuedInvoicesAndSkipsCompletedOnes() {
        long id=((Number)save().get("id")).longValue();
        String key="202611241234567890123456";
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',environment='test',issued_at=CURRENT_TIMESTAMP WHERE id=?",id);
        when(remote.state(anyString())).thenReturn(Map.of("BarobillState","3014","NTSSendState","4","NTSSendKey",key,"IssueDT","20261124130000"));
        service.refreshPendingTransmissions(true);
        assertEquals("4",service.detail(id).get("nts_state"));
        assertEquals(key,service.detail(id).get("nts_key"));
        service.refreshPendingTransmissions(true);
        verify(remote,times(1)).state(anyString());
    }

    @Test void twoPartCorrectionResumesOnlyUnissuedPart() {
        var row=save(); long id=((Number)row.get("id")).longValue();
        String nts="202601201234567890123456";
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',environment='test',nts_state='4',nts_key=? WHERE id=?",nts,id);
        when(remote.state(anyString())).thenReturn(Map.of("NTSSendState","4","NTSSendKey",nts));
        when(remote.registerCorrection(anyString(),any(),any(),eq(nts),eq(1),anyInt())).thenReturn(1);
        when(remote.issueRegistered(anyString())).thenReturn(1,-123,1);
        var req=new InvoiceCorrection(0,1,null,false,null,null,(TaxInvoiceDocument)row.get("document"),UUID.randomUUID().toString());
        service.correct(id,req,1);
        assertEquals(List.of("ISSUED","FAILED"),jdbc.queryForList("SELECT status FROM accounting_tax_invoices WHERE original_id=? ORDER BY correction_part",String.class,id));
        when(remote.state(argThat(key->key!=null && !key.equals(row.get("mgt_key"))))).thenReturn(Map.of("BarobillState","1000","IssueDT",""));
        service.finishGroup(id,req.requestKey(),1);
        service.finishGroup(id,req.requestKey(),1);
        verify(remote,times(2)).registerCorrection(anyString(),any(),any(),eq(nts),eq(1),anyInt());
        verify(remote,times(3)).issueRegistered(anyString());
        assertThrows(RuntimeException.class,()->service.correct(id,req,1));
    }
    @Test void repeatedPartialReturnsCannotConsumeTheSameQuantityTwice() {
        var doc=TaxInvoiceDocumentTest.doc(1,"1","100");
        doc=new TaxInvoiceDocument(doc.writeDate(),1,2,doc.customer(),"",List.of(doc.items().get(0),doc.items().get(0)));
        var row=service.save(null,UUID.randomUUID().toString(),0,doc,1);
        long id=((Number)row.get("id")).longValue();
        String nts="202601201234567890123456";
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',environment='test',nts_state='4',nts_key=? WHERE id=?",nts,id);
        when(remote.state(anyString())).thenReturn(Map.of("NTSSendState","4","NTSSendKey",nts));
        when(remote.registerCorrection(anyString(),any(),any(),eq(nts),eq(3),eq(-1))).thenReturn(1);
        when(remote.issueRegistered(anyString())).thenReturn(1);
        var qty=List.of(java.math.BigDecimal.ONE,java.math.BigDecimal.ZERO);
        service.correct(id,new InvoiceCorrection(0,3,doc.writeDate(),false,null,qty,null,UUID.randomUUID().toString()),1);
        var again=new InvoiceCorrection(1,3,doc.writeDate(),false,null,qty,null,UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class,()->service.correct(id,again,1));
        verify(remote,times(1)).issueRegistered(anyString());
    }
    @Test void deletedReservationCannotDispatchAndCancelChecksLiveState() {
        var row=save();long id=((Number)row.get("id")).longValue();
        service.schedule(id,0,java.time.LocalDate.now().plusDays(2),1);
        service.deleteReservation(id,1,1);
        assertThrows(RuntimeException.class,()->service.detail(id));
        var second=save();long issued=((Number)second.get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',environment='test' WHERE id=?",issued);
        when(remote.state(anyString())).thenReturn(Map.of("NTSSendState","3","BarobillState","3014"),Map.of("NTSSendState","1","BarobillState","3014"));
        assertThrows(RuntimeException.class,()->service.cancelIssued(issued,0,1));
        when(remote.cancel(anyString())).thenReturn(1);
        assertEquals("CANCELLED",service.cancelIssued(issued,0,1).get("status"));
    }
    @Test void scheduledInvoiceCanBeEditedMovedCancelledAndDispatchedOnlyOnce() {
        var row = save();
        long id = ((Number)row.get("id")).longValue();
        var tomorrow = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).plusDays(1);
        assertThrows(IllegalArgumentException.class,()->service.schedule(id,0,tomorrow.minusDays(1),1));
        assertEquals("SCHEDULED", service.schedule(id,0,tomorrow,1).get("status"));
        assertThrows(IllegalArgumentException.class,()->service.schedule(id,1,tomorrow.minusDays(1),1));
        var doc = (TaxInvoiceDocument)row.get("document");
        var changed = new TaxInvoiceDocument(doc.writeDate(),doc.taxType(),doc.purposeType(),doc.customer(),"변경",doc.items());
        assertEquals("SCHEDULED",service.save(id,UUID.randomUUID().toString(),1,changed,1).get("status"));
        service.schedule(id,2,tomorrow.plusDays(1),1);
        service.dispatchScheduled();
        verify(remote,never()).issue(anyString(),any(),any());
        assertEquals("DRAFT",service.cancelSchedule(id,3,1).get("status"));
        assertThrows(RuntimeException.class,()->service.schedule(id,3,tomorrow,1));
        service.schedule(id,4,tomorrow,1);
        jdbc.update("UPDATE accounting_tax_invoices SET scheduled_date=DATE_SUB(CURRENT_DATE,INTERVAL 1 DAY) WHERE id=?",id);
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        service.dispatchScheduled();
        service.dispatchScheduled();
        assertEquals("ISSUED",service.detail(id).get("status"));
        verify(remote,times(1)).issue(anyString(),eq(changed),any());
        verify(remote,never()).sendToNts(anyString());
        assertThrows(RuntimeException.class,()->service.cancelSchedule(id,5,1));
    }
    @Test void customersCanBeSavedSearchedAndUpdatedWithoutChangingInvoiceHistory() {
        var original=TaxInvoiceDocumentTest.party();
        service.saveCustomer(original,null,1);
        var result=service.customers("675-87-00483",1).rows();
        assertEquals(1,result.size());assertEquals("saved",result.get(0).get("source"));
        assertThrows(RuntimeException.class,()->service.saveCustomer(original,null,1));
        var edited=new TaxInvoiceDocument.Party(original.corpNum(),original.corpName(),original.ceoName(),original.addr(),original.bizType(),original.bizClass(),"새 담당자","recipient@example.com",original.tel(),original.taxRegId());
        service.saveCustomer(edited,0,1);
        assertEquals(edited,service.customers("6758700483",1).rows().get(0).get("party"));
        assertThrows(RuntimeException.class,()->service.saveCustomer(original,0,1));
        save();
        assertEquals("history",service.customers("테스트 거래처",1).rows().get(0).get("source"));
        service.saveCustomer(TaxInvoiceDocumentTest.doc(1,"3","100.1").customer(),null,1);
        var recipients=service.customers("테스트 거래처",1);
        assertEquals(1,recipients.total());
        assertEquals("saved",recipients.rows().get(0).get("source"));
    }
    @Test void customerPaginationIncludesRegistrationsBeyondTheFormerLimit() {
        var original = TaxInvoiceDocumentTest.party();
        for (int i=1;i<=45;i++) {
            var branch = new TaxInvoiceDocument.Party(original.corpNum(),String.format("수신자 %02d",i),
                "","","","","","","",String.format("%04d",i));
            service.saveCustomer(branch,null,1);
        }
        var first = service.customers("",1);
        var last = service.customers("675-87-00483",5);
        assertEquals(45,first.total());
        assertEquals(10,first.rows().size());
        assertEquals(45,last.total());
        assertEquals(5,last.rows().size());
        assertEquals("수신자 45",last.rows().get(4).get("name"));
    }
    Map<String,Object> save(){return service.save(null,UUID.randomUUID().toString(),0,TaxInvoiceDocumentTest.doc(1,"3","100.1"),1);}
    @Test void saveRetryIsIdempotentAndStaleEditsCannotOverwrite(){String key=UUID.randomUUID().toString();var doc=TaxInvoiceDocumentTest.doc(1,"3","100.1");var a=service.save(null,key,0,doc,1);var b=service.save(null,key,0,doc,1);assertEquals(a.get("id"),b.get("id"));assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_tax_invoices",Integer.class));long id=((Number)a.get("id")).longValue();service.save(id,key,0,doc,1);assertThrows(RuntimeException.class,()->service.save(id,key,0,doc,1));assertEquals("DRAFT",service.detail(id).get("status"));}
    @Test void issueIsSingleClaimAndUsesStoredIssuer(){var row=save();long id=((Number)row.get("id")).longValue();when(remote.issue(anyString(),any(),any())).thenReturn(1);var old=TaxInvoiceDocumentTest.party();var changed=new TaxInvoiceDocument.Party(old.corpNum(),old.corpName(),old.ceoName(),old.addr(),old.bizType(),old.bizClass(),"새 담당자","new@example.com",old.tel(),old.taxRegId());service.saveIssuer(changed,1,1);var issued=service.issue(id,0,1);assertEquals("ISSUED",issued.get("status"));assertEquals("test",issued.get("environment"));assertEquals(row.get("issuer"),issued.get("issuer"));assertThrows(RuntimeException.class,()->service.issue(id,0,1));assertThrows(RuntimeException.class,()->service.save(id,UUID.randomUUID().toString(),2,TaxInvoiceDocumentTest.doc(1,"2","100"),1));verify(remote,times(1)).issue(anyString(),any(),any());}
    @Test void uncertainResultCannotBeRetriedAndCanBeReconciled(){var row=save();long id=((Number)row.get("id")).longValue();when(remote.issue(anyString(),any(),any())).thenThrow(new BarobillClient.UpstreamException("timeout"));assertEquals("UNKNOWN",service.issue(id,0,1).get("status"));assertThrows(RuntimeException.class,()->service.issue(id,2,1));when(remote.state(anyString())).thenReturn(Map.of("BarobillState","3000","NTSSendState","2","NTSSendKey","test-nts","NTSSendResult","","IssueDT","20260120120000"));var synced=service.sync(id,1);assertEquals("ISSUED",synced.get("status"));assertEquals("test-nts",synced.get("nts_key"));verify(remote,times(1)).issue(anyString(),any(),any());}
    @Test void failureAndDuplicateResponsesDoNotEnableAnotherIssue(){
        var row=save();long id=((Number)row.get("id")).longValue();when(remote.issue(anyString(),any(),any())).thenReturn(-11024);assertEquals("UNKNOWN",service.issue(id,0,1).get("status"));assertThrows(RuntimeException.class,()->service.issue(id,2,1));
        var other=save();long otherId=((Number)other.get("id")).longValue();when(remote.issue(anyString(),any(),any())).thenReturn(-11009);assertEquals("FAILED",service.issue(otherId,0,1).get("status"));assertThrows(RuntimeException.class,()->service.issue(otherId,2,1));
    }
    @Test void editedIssuerIsSavedForOneDocumentAndUsedForIssue(){
        var doc=TaxInvoiceDocumentTest.doc(1,"3","100.1");var original=(TaxInvoiceDocument.Party)service.settings().get("issuer");
        var edited=new TaxInvoiceDocument.Party(original.corpNum(),original.corpName(),original.ceoName(),original.addr(),original.bizType(),original.bizClass(),"별도 담당자","invoice@example.com",original.tel(),original.taxRegId(),"01012345678");
        String key=UUID.randomUUID().toString();var saved=service.save(null,key,0,doc,edited,1);long id=((Number)saved.get("id")).longValue();
        assertEquals(edited,saved.get("issuer"));assertEquals(original,service.settings().get("issuer"));
        assertEquals(id,((Number)service.save(null,key,0,doc,edited,1).get("id")).longValue());
        assertThrows(RuntimeException.class,()->service.save(null,key,0,doc,original,1));
        var changedDefault=new TaxInvoiceDocument.Party(original.corpNum(),original.corpName(),original.ceoName(),original.addr(),original.bizType(),original.bizClass(),"다른 기본 담당자","default@example.com",original.tel(),original.taxRegId());
        service.saveIssuer(changedDefault,1,1);
        var resaved=service.save(id,key,0,doc,1);assertEquals(edited,resaved.get("issuer"));
        when(remote.issue(anyString(),any(),any())).thenReturn(1);service.issue(id,1,1);
        verify(remote).issue(anyString(),eq(doc),eq(edited));
        assertThrows(RuntimeException.class,()->service.save(id,key,3,doc,original,1));
        assertEquals(edited,service.detail(id).get("issuer"));assertEquals(changedDefault,service.settings().get("issuer"));
    }
    @Test void documentIssuerCannotSwitchTheLinkedBusiness(){
        var p=TaxInvoiceDocumentTest.party();var other=new TaxInvoiceDocument.Party("1234567891","다른 회사",p.ceoName(),p.addr(),p.bizType(),p.bizClass(),p.contactName(),p.email(),p.tel(),p.taxRegId());
        assertThrows(IllegalArgumentException.class,()->service.save(null,UUID.randomUUID().toString(),0,TaxInvoiceDocumentTest.doc(1,"1","100"),other,1));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_tax_invoices",Integer.class));
    }
    @Test void requestedIssuerDefaultsSurviveImportAndMigrationRerun(){
        var source=new DriverManagerDataSource(System.getenv("ACCOUNTING_TEST_DB_URL").replace("/mysql","/"+db),"root","");
        var migration=new ResourceDatabasePopulator(new FileSystemResource("../database/init/018_invoice_issuer_contact.sql"));migration.execute(source);
        var settings=service.settings();var issuer=(TaxInvoiceDocument.Party)settings.get("issuer");
        assertEquals("조재영",issuer.contactName());assertEquals("jycho@pentaworks.net",issuer.email());assertEquals("01038998786",issuer.tel());assertEquals("01038998786",issuer.hp());
        when(remote.registeredIssuer(any())).thenReturn(TaxInvoiceDocumentTest.party());
        service.importIssuer(((Number)settings.get("version")).intValue(),1);
        assertEquals(issuer.contactName(),((TaxInvoiceDocument.Party)service.settings().get("issuer")).contactName());
        assertEquals(issuer.email(),((TaxInvoiceDocument.Party)service.settings().get("issuer")).email());
        int version=((Number)service.settings().get("version")).intValue();migration.execute(source);
        assertEquals(version,((Number)service.settings().get("version")).intValue());
    }
    @Test void originalUiSearchFieldsAndProductPickerUseSavedData(){
        var row=save();var doc=TaxInvoiceDocumentTest.doc(1,"3","100.1");
        assertEquals(1L,service.list(doc.writeDate(),doc.writeDate(),"PW","",1,"mgtNum").get("total"));
        assertEquals(0L,service.list(doc.writeDate(),doc.writeDate(),"PW","",1,"corpName").get("total"));
        assertEquals(1L,service.list(doc.writeDate(),doc.writeDate(),"1234567891","",1,"corpNum").get("total"));
        assertEquals("유지보수",service.products("유지").get(0).name());
        assertTrue(service.products("없는품목").isEmpty());
        assertThrows(IllegalArgumentException.class,()->service.list(doc.writeDate(),doc.writeDate(),"PW","",1,"invalid"));
        var old=doc.customer();var party=new TaxInvoiceDocument.Party(old.corpNum(),old.corpName(),old.ceoName(),old.addr(),old.bizType(),old.bizClass(),old.contactName(),old.email(),old.tel(),old.taxRegId(),"010-1234-5678");
        var updated=service.save(((Number)row.get("id")).longValue(),UUID.randomUUID().toString(),0,new TaxInvoiceDocument(doc.writeDate(),doc.taxType(),doc.purposeType(),party,doc.remark(),doc.items()),1);
        assertEquals("010-1234-5678",((TaxInvoiceDocument)updated.get("document")).customer().hp());
    }
    @Test void listFiltersAreAppliedAndSchemaIsRerunnable(){save();var d=TaxInvoiceDocumentTest.doc(1,"3","100.1");assertEquals(1L,service.list(d.writeDate(),d.writeDate(),"테스트","DRAFT",1).get("total"));assertEquals("테스트 거래처",service.customers("테스트",1).rows().get(0).get("name"));assertNotNull(service.customers("테스트",1).rows().get(0).get("party"));assertEquals(0L,service.list(d.writeDate(),d.writeDate(),"다른 거래처","",1).get("total"));var data=new DriverManagerDataSource(System.getenv("ACCOUNTING_TEST_DB_URL").replace("/mysql","/"+db),"root","");new ResourceDatabasePopulator(new FileSystemResource("../database/init/017_tax_invoices.sql")).execute(data);assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_tax_invoices",Integer.class));}

    @Test void recurringBusinessDayAndMonthBoundary() {
        var series=new RecurringInvoiceService(jdbc,service,remote,new ObjectMapper().findAndRegisterModules(),new DataSourceTransactionManager(jdbc.getDataSource()));
        long source=((Number)save().get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',issued_at='2026-01-20',environment='test' WHERE id=?",source);
        assertEquals(1,((List<?>)series.candidates(LocalDate.parse("2026-01-01"))).size());
        var pick=new RecurringInvoiceService.Selection(source,"담당자","test@example.com",List.of("{M}월 관리"),"{월말}",null);
        var start=LocalDate.parse("2026-02-01");
        series.register(new RecurringInvoiceService.Plan(start,null,18,"09:00",List.of(pick),true),1,start);
        String query="SELECT next_date FROM accounting_invoice_series";
        assertEquals("2026-02-13",jdbc.queryForObject(query,String.class));
        series.change(1,new RecurringInvoiceService.Action(0,"reschedule",start.plusDays(2),true),1,start);
        series.change(1,new RecurringInvoiceService.Action(1,"approve"),1,start);
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        series.dispatchAt(LocalDateTime.parse("2026-02-03T09:00"));
        assertEquals("2026-03-03",jdbc.queryForObject(query,String.class));
        series.change(1,new RecurringInvoiceService.Action(4,"reschedule",LocalDate.parse("2026-03-01"),true),1,start);
        series.change(1,new RecurringInvoiceService.Action(5,"skip"),1,start);
        assertEquals("2026-04-01",jdbc.queryForObject(query,String.class));
        series.dispatchAt(LocalDateTime.parse("2026-04-01T09:00"));
        assertEquals("2026-05-01",jdbc.queryForObject(query,String.class));
        assertEquals("REVIEW",jdbc.queryForObject("SELECT state FROM accounting_invoice_series",String.class));
        series.dispatchAt(LocalDateTime.parse("2026-05-01T09:00"));
        verify(remote,times(2)).issue(anyString(),any(),any());
    }

    @Test void recurringNeedsApprovalAndAdvancesOnlyOncePerMonth() {
        var series=new RecurringInvoiceService(jdbc,service,remote,new ObjectMapper().findAndRegisterModules(),new DataSourceTransactionManager(jdbc.getDataSource()));
        long source=((Number)save().get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',issued_at='2026-01-20',environment='test' WHERE id=?",source);
        assertEquals(1,((List<?>)series.candidates(LocalDate.parse("2026-01-01"))).size());
        var pick=new RecurringInvoiceService.Selection(source,"담당자","test@example.com",List.of("{M}월 관리"),"{월말}",null);
        var plan=new RecurringInvoiceService.Plan(LocalDate.parse("2026-02-01"),LocalDate.parse("2026-03-01"),31,"09:00",List.of(pick));
        series.register(plan,1,plan.start());
        assertEquals(1,((List<?>)series.list()).size());
        var first=LocalDateTime.parse("2026-02-28T09:00");
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        series.dispatchAt(first);
        series.change(1,new RecurringInvoiceService.Action(0,"approve"),1,plan.start());
        series.dispatchAt(first.minusMinutes(1));
        verify(remote,never()).issue(anyString(),any(),any());
        series.dispatchAt(first);
        series.dispatchAt(first);
        assertEquals("ACTIVE",jdbc.queryForObject("SELECT state FROM accounting_invoice_series",String.class));
        verify(remote).issue(anyString(),argThat(d->d.items().get(0).name().equals("2월 관리") && d.remark().equals("2026-02-28")),any());
        series.dispatchAt(LocalDateTime.parse("2026-03-31T09:00"));
        series.dispatchAt(LocalDateTime.parse("2026-04-30T09:00"));
        verify(remote,times(2)).issue(anyString(),any(),any());
        assertEquals("ENDED",jdbc.queryForObject("SELECT state FROM accounting_invoice_series",String.class));
    }

    @Test void recurringRescheduleKeepsOrReplacesMonthlyDay() {
        var series=new RecurringInvoiceService(jdbc,service,remote,new ObjectMapper().findAndRegisterModules(),new DataSourceTransactionManager(jdbc.getDataSource()));
        long source=((Number)save().get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',issued_at='2026-01-20',environment='test' WHERE id=?",source);
        var pick=new RecurringInvoiceService.Selection(source,"담당자","test@example.com",List.of("{M}월 관리"),"",null);
        var start=LocalDate.parse("2026-02-01");
        series.register(new RecurringInvoiceService.Plan(start,null,31,"09:00",List.of(pick)),1,start);
        var once=new RecurringInvoiceService.Action(0,"reschedule",start.withDayOfMonth(25),false);
        assertThrows(IllegalArgumentException.class,()->series.change(1,once,1,start.plusMonths(1)));
        assertThrows(IllegalArgumentException.class,()->series.change(1,new RecurringInvoiceService.Action(0,"reschedule",start.plusMonths(1),true),1,start));
        series.change(1,once,1,start);
        assertThrows(IllegalArgumentException.class,()->series.change(1,once,1,start));
        when(remote.issue(anyString(),any(),any())).thenReturn(1);
        var first=once.date().atTime(9,0);
        series.dispatchAt(first);
        verify(remote,never()).issue(anyString(),any(),any());
        series.change(1,new RecurringInvoiceService.Action(1,"approve"),1,start);
        series.dispatchAt(first);
        verify(remote).issue(anyString(),argThat(d->d.writeDate().equals(once.date())),any());
        assertEquals("2026-03-31",jdbc.queryForObject("SELECT next_date FROM accounting_invoice_series",String.class));
        var march=LocalDate.parse("2026-03-27");
        series.change(1,new RecurringInvoiceService.Action(4,"reschedule",march,true),1,start);
        series.dispatchAt(march.atTime(9,0));
        assertEquals("2026-04-27",jdbc.queryForObject("SELECT next_date FROM accounting_invoice_series",String.class));
        var next=new RecurringInvoiceService.Action(7,"reschedule",march.plusMonths(1).plusDays(1),false);
        for(String state:List.of("PROCESSING","ENDED")){
            jdbc.update("UPDATE accounting_invoice_series SET state=?",state);
            assertThrows(IllegalArgumentException.class,()->series.change(1,next,1,start));
        }
        jdbc.update("UPDATE accounting_invoice_series SET state='HOLD'");
        jdbc.update("INSERT INTO accounting_invoice_cycles VALUES(1,'2026-04-01',?)",source);
        assertThrows(IllegalArgumentException.class,()->series.change(1,next,1,start));
    }

    @Test void bulkRescheduleIsAtomicAndPreservesEachRuleByDefault() {
        var series=new RecurringInvoiceService(jdbc,service,remote,new ObjectMapper().findAndRegisterModules(),new DataSourceTransactionManager(jdbc.getDataSource()));
        var month=LocalDate.parse("2026-02-01");
        for(int day:List.of(31,27)){
            long source=((Number)save().get("id")).longValue();
            jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',issued_at='2026-01-20',environment='test' WHERE id=?",source);
            var pick=new RecurringInvoiceService.Selection(source,"담당자","test@example.com",List.of("{M}월 관리"),"",null);
            series.register(new RecurringInvoiceService.Plan(month,null,day,"09:00",List.of(pick)),1,month);
        }
        var targets=List.of(new RecurringInvoiceService.Target(2,0),new RecurringInvoiceService.Target(1,0));
        var once=new RecurringInvoiceService.BatchSchedule(targets,month.withDayOfMonth(25),false);
        jdbc.update("UPDATE accounting_invoice_series SET state='PROCESSING' WHERE id=2");
        assertThrows(IllegalArgumentException.class,()->series.rescheduleAll(once,1,month));
        assertEquals(0,jdbc.queryForObject("SELECT SUM(version) FROM accounting_invoice_series",Integer.class));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM audit_logs WHERE target_type='INVOICE_SERIES' AND action='UPDATE'",Integer.class));
        jdbc.update("UPDATE accounting_invoice_series SET state='PAUSED' WHERE id=2");
        series.rescheduleAll(once,1,month);
        assertEquals(List.of(31,27),jdbc.queryForList("SELECT issue_day FROM accounting_invoice_series ORDER BY id",Integer.class));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_invoice_series WHERE next_date='2026-02-25'",Integer.class));
        assertThrows(IllegalArgumentException.class,()->series.rescheduleAll(once,1,month));
        var updated=List.of(new RecurringInvoiceService.Target(1,1),new RecurringInvoiceService.Target(2,1));
        series.rescheduleAll(new RecurringInvoiceService.BatchSchedule(updated,month.withDayOfMonth(24),true),1,month);
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_invoice_series WHERE issue_day=24 AND next_date='2026-02-24'",Integer.class));
        assertEquals(List.of("REVIEW","PAUSED"),jdbc.queryForList("SELECT state FROM accounting_invoice_series ORDER BY id",String.class));
        verify(remote,never()).issue(anyString(),any(),any());
    }

    @Test void recurringHoldsOnExistingManualInvoice() {
        var series=new RecurringInvoiceService(jdbc,service,remote,new ObjectMapper().findAndRegisterModules(),new DataSourceTransactionManager(jdbc.getDataSource()));
        long source=((Number)save().get("id")).longValue();
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',issued_at='2026-01-20',environment='test' WHERE id=?",source);
        var pick=new RecurringInvoiceService.Selection(source,"담당자","test@example.com",List.of("관리"),"",null);
        var plan=new RecurringInvoiceService.Plan(LocalDate.parse("2026-02-01"),null,1,"09:00",List.of(pick));
        series.register(plan,1,plan.start());
        assertThrows(RuntimeException.class,()->series.register(plan,1,plan.start()));
        series.change(1,new RecurringInvoiceService.Action(0,"approve"),1,plan.start());
        jdbc.update("UPDATE accounting_tax_invoices SET status='ISSUED',write_date='2026-02-01' WHERE id=?",save().get("id"));
        series.dispatchAt(plan.start().atTime(10,0));
        assertEquals("HOLD",jdbc.queryForObject("SELECT state FROM accounting_invoice_series",String.class));
        assertTrue(jdbc.queryForObject("SELECT message FROM accounting_invoice_series",String.class).contains("같은 달"));
        verify(remote,never()).issue(anyString(),any(),any());
    }
}
