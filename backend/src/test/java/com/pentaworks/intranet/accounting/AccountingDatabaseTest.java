package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="ACCOUNTING_TEST_DB_URL", matches="jdbc:mariadb://127\\.0\\.0\\.1:[0-9]+/mysql")
class AccountingDatabaseTest {
    private CardExcelParser.CardRow bill(int index,String vendor,long amount,int day){
        Map<String,Object> fields=new HashMap<>();
        fields.put("merchant_name",vendor);
        fields.put("approval_date",LocalDate.of(2026,12,day));
        fields.put("event_type","SNAPSHOT");
        fields.put("time_precision","DAY");
        fields.put("billed_amount",java.math.BigDecimal.valueOf(amount));
        fields.put("statement_principal",java.math.BigDecimal.valueOf(amount));
        fields.put("currency","KRW");
        return new CardExcelParser.CardRow("HANA","5531********1234",String.format("%064d",index),"이용상세내역",index,fields,Map.of());
    }
    @Test void researchStatementMatchesOnce(){
        var scripts=new ResourceDatabasePopulator();
        for(String s:List.of("059_research_notes","063_research_workspace","071_research_card_link","079_research_statement"))
            scripts.addScript(new FileSystemResource("../database/init/"+s+".sql"));
        scripts.execute(jdbc.getDataSource());
        jdbc.update("INSERT INTO research_projects(name,goal,members,status) VALUES('Test','','','진행 중')");
        jdbc.update("INSERT INTO research_topics(project_id,name,goal) VALUES(1,'RF','')");
        jdbc.update("""
            INSERT INTO research_expenses(topic_id,purchased,vendor,items,amount,purpose,overseas,deduction,status,author_id,edited_by) VALUES
            (1,'2026-12-28','타오바오 (shop)','[{"amount":0,"quantity":10}]',0,'USD 2.20 포함 USD 75.67',1,'검토 전','작성 중',1,1),
            (1,'2026-12-31','디바이스마트','[{"amount":9900},{"amount":7700},{"amount":2700}]',20300,'',0,'검토 전','작성 중',1,1),
            (1,'2026-12-29','중복상사','[{"amount":5000}]',5000,'',0,'검토 전','작성 중',1,1),
            (1,'2026-12-29','취소상사','[{"amount":5000}]',5000,'',0,'검토 전','작성 중',1,1)
            """);
        jdbc.update("INSERT INTO research_statement_rules(expense_id,issuer,merchant_pattern,expected_usd,allow_missing_fx) VALUES(1,NULL,NULL,75.67,1),(2,'HANA','네이버파이낸셜',NULL,0)");
        var cancelled=bill(5,"취소상사",5000,29);
        cancelled.fields().put("approval_status","승인취소");
        var batch=new CardExcelParser.Parsed("HANA","a".repeat(64),List.of(bill(1,"WORLD.TAOBAO.COM",113200,28),
            bill(2,"네이버파이낸셜㈜",20300,31),bill(3,"중복상사",5000,29),bill(4,"중복상사",5000,29),cancelled));
        assertEquals(2,service.importCards(batch,"hana.xls",1).get("researchLinked"));
        assertEquals(0,service.importCards(batch,"hana.xls",1).get("researchLinked"));
        assertEquals(List.of(113200,20300),jdbc.queryForList("SELECT amount FROM research_expenses WHERE card_transaction_id IS NOT NULL ORDER BY id",Integer.class));
        assertEquals(113200,jdbc.queryForObject("SELECT JSON_VALUE(items,'$[0].amount') FROM research_expenses WHERE id=1",Integer.class));
    }
    JdbcTemplate admin,jdbc;String db;AccountingService service;CardExcelParser parser=new CardExcelParser();
    @BeforeEach void setup(){String url=System.getenv("ACCOUNTING_TEST_DB_URL");admin=new JdbcTemplate(new DriverManagerDataSource(url,"root",""));db="accounting_api_test_"+UUID.randomUUID().toString().replace("-","");admin.execute("CREATE DATABASE "+db);
        var data=new DriverManagerDataSource(url.replace("/mysql","/"+db),"root","");jdbc=new JdbcTemplate(data);
        var scripts=new ResourceDatabasePopulator();for(String s:List.of("001_schema.sql","002_service_schema.sql","013_accounting.sql","014_accounting_import.sql","015_sessions_sync_history.sql","016_session_charset.sql","022_cash_planning.sql","024_card_cash_details.sql","025_counterparty_ledger.sql","026_bank_transaction_memo.sql","027_cash_plan_amount_pending.sql","028_cash_execution.sql","029_bank_review.sql","033_card_statement.sql","035_card_statement_match.sql","017_tax_invoices.sql","034_invoice_corrections.sql","036_invoice_archive.sql","037_ledger_invoice.sql","041_bank_review_invoice.sql","042_purchase_invoice_approval.sql","043_purchase_bank_link.sql","046_original_ledger.sql","047_invoice_sources.sql","048_kt_card_matches.sql","049_original_ledger_bank_link.sql","050_bank_receipt_party.sql","053_cash_contract_end.sql","054_cash_undated.sql","055_purchase_cash_plan.sql","056_card_aliases.sql","057_finance_followup.sql","058_purchase_collation.sql","076_ledger_exclusions.sql","077_financing.sql","078_equipment.sql"))scripts.addScript(new FileSystemResource("../database/init/"+s));scripts.execute(data);
        jdbc.update("INSERT INTO users(id,login_id,password_hash,name,role) VALUES(1,'test','test','테스트','ACCOUNTING')");
        String key=Base64.getEncoder().encodeToString(new byte[32]);service=new AccountingService(jdbc,new ObjectMapper().findAndRegisterModules(),new AccountCrypto(key,key),new DataSourceTransactionManager(data),new CashPlanService(jdbc,new ObjectMapper().findAndRegisterModules()));
    }
    @Test void undatedOneTimePlanMovesToItsAssignedMonth() {
        var cash=cash();
        String key=UUID.randomUUID().toString();
        var pending=new CashPlanService.PlanInput("일회성 대금","OUT",java.math.BigDecimal.TEN,null,null,
            "","","ESTIMATED","",1,false,null,null,0,key,false,false,false,true);
        cash.create(pending,1);
        var saved=cash.undatedPlans().get(0);
        assertNull(saved.get("planned_date"));
        long id=((Number)saved.get("id")).longValue();
        LocalDate day=LocalDate.of(2027,1,8);
        assertTrue(((List<?>)cash.workspace(day,day,true).get("plans")).isEmpty());
        var dated=new CashPlanService.PlanInput("일회성 대금","OUT",java.math.BigDecimal.TEN,day,null,
            "","","ESTIMATED","",1,false,null,null,0,key);
        cash.update(id,dated,1);
        assertTrue(cash.undatedPlans().isEmpty());
        assertEquals(1,((List<?>)cash.workspace(day,day,true).get("plans")).size());
    }
    @AfterEach void cleanup(){if(admin!=null && db!=null)admin.execute("DROP DATABASE "+db);}
    @Test
    @EnabledIfEnvironmentVariable(named="CARD_IMPORT_SAMPLES", matches=".+")
    void importsProvidedSamplesTwice() throws Exception {
        for (String file : System.getenv("CARD_IMPORT_SAMPLES").split(java.io.File.pathSeparator)) {
            Path path = Path.of(file);
            String name = path.getFileName().toString();
            var parsed = parser.parse(Files.readAllBytes(path), name, null);
            assertEquals(parsed.rows().size(), service.cardPreview(parsed).get("inserted"));
            assertEquals(parsed.rows().size(), service.importCards(parsed,name,1).get("inserted"));
            assertEquals(parsed.rows().size(), service.importCards(parsed,name,1).get("unchanged"));
        }
    }
    @Test
    @EnabledIfEnvironmentVariable(named="HANA_HTML_SAMPLE", matches=".+")
    void hanaStatementAndExcelShareRowsAndOnePlan() throws Exception {
        var excel=Path.of(System.getenv("HANA_XLS_SAMPLE"));
        var sheet=parser.parse(Files.readAllBytes(excel),excel.getFileName().toString(),"HANA");
        var cards=sheet.rows().stream().map(CardExcelParser.CardRow::cardNumber).distinct().toList();
        var html=HanaStatement.parse(Files.readAllBytes(Path.of(System.getenv("HANA_HTML_SAMPLE"))),TaxInvoiceDocumentTest.party().corpNum(),cards);
        assertEquals(88,html.rows().size());
        assertEquals("5637415.00",html.bill().amount().toPlainString());
        assertEquals(LocalDate.of(2026,11,23),html.bill().plannedDate());
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("HANA","하나은행","123456"+html.bill().accountSuffix(),"하나 테스트",false)),1);
        long account=service.statementAccount(html.bill());
        service.importCards(sheet,"statement.xls",1);
        assertEquals(88,service.cardPreview(html).get("unchanged"));
        assertEquals(88,service.importCards(html,"statement.html",1).get("unchanged"));
        var cash=cash();
        cash.create(new CashPlanService.PlanInput("하나카드 결제대금","OUT",null,html.bill().plannedDate(),account,"","","ESTIMATED","",1,false,"HANA",html.bill().plannedDate().withDayOfMonth(1),0,UUID.randomUUID().toString()),1);
        cash.applyStatement(html.bill(),account,1);
        service.confirmStatementRows(html,account);
        cash.applyStatement(html.bill(),account,1);
        service.confirmStatementRows(html,account);
        assertEquals(88,service.importCards(sheet,"statement.xls",1).get("unchanged"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_ledger_entries WHERE amount=5637415 AND planned_date='2026-11-23'",Integer.class));
        assertEquals(88,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_card_cash_details WHERE certainty='CONFIRMED'",Integer.class));
    }
    @Test
    @EnabledIfEnvironmentVariable(named="HANA_HTML_SAMPLE", matches=".+")
    void importingHtmlBeforeExcelPreservesApprovalAndBillingEvidence() throws Exception {
        var excel=Path.of(System.getenv("HANA_XLS_SAMPLE"));
        var sheet=parser.parse(Files.readAllBytes(excel),"statement.xls","HANA");
        var cards=sheet.rows().stream().map(CardExcelParser.CardRow::cardNumber).distinct().toList();
        var html=HanaStatement.parse(Files.readAllBytes(Path.of(System.getenv("HANA_HTML_SAMPLE"))),TaxInvoiceDocumentTest.party().corpNum(),cards);
        service.importCards(html,"hana.html",1);
        assertEquals(0,service.importCards(sheet,"hana.xls",1).get("inserted"));
        var first=html.rows().get(0);
        var approval=CardExcelParser.convert("HANA","승인",1,Map.of("카드번호",first.cardNumber(),"승인번호","00001234","승인금액","400","가맹점명",first.fields().get("merchant_name").toString(),"이용일",first.fields().get("approval_date").toString()),new HashMap<>());
        var orders=new CardExcelParser.Parsed("HANA","a".repeat(64),List.of(approval));
        assertEquals(0,service.importCards(orders,"approvals.xls",1).get("inserted"));
        assertEquals(88,service.importCards(html,"hana.html",1).get("unchanged"));
        assertEquals(1,service.importCards(orders,"approvals.xls",1).get("unchanged"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_card_transactions WHERE approval_no='00001234' AND billed_amount=400 AND approval_amount=400",Integer.class));
    }
    @Test
    @EnabledIfEnvironmentVariable(named="BC_PDF_DIRECTORY",matches=".+")
    void bcPdfBatchReconcilesTransactionsAndOnePaymentPlan() throws Exception {
        Path dir=Path.of(System.getenv("BC_PDF_DIRECTORY"));
        var a=BcStatement.read(Files.readAllBytes(dir.resolve("bc1.pdf")),TaxInvoiceDocumentTest.party().corpNum());
        var b=BcStatement.read(Files.readAllBytes(dir.resolve("bc2.pdf")),TaxInvoiceDocumentTest.party().corpNum());
        var batch=BcStatement.combine(List.of(a,b));
        assertEquals(186,batch.rows().size());
        assertEquals("5067059.00",batch.bill().amount().toPlainString());
        assertEquals(batch.fileHash(),BcStatement.combine(List.of(b,a)).fileHash());
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("IBK","기업은행",a.account().replace('*','1'),"기업 테스트",false)),1);
        long account=service.statementAccount(batch);
        var cash=cash();
        service.importCards(batch,"bc1.pdf",1);
        cash.applyStatement(batch.bill(),account,1,"BC");
        service.confirmStatementRows(batch,account);
        assertEquals(186,service.cardPreview(batch).get("unchanged"));
        assertEquals(186,service.importCards(batch,"bc1.pdf",1).get("unchanged"));
        cash.applyStatement(batch.bill(),account,1,"BC");
        assertThrows(IllegalArgumentException.class,()->service.cardPreview(BcStatement.combine(List.of(a))));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_ledger_entries WHERE amount=5067059 AND planned_date='2026-11-25'",Integer.class));
        assertEquals(186,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_card_cash_details",Integer.class));
    }

    CashPlanService cash() {
        // Exercise the same Spring transaction boundary used by the HTTP service.
        var factory=new org.springframework.aop.framework.ProxyFactory(new CashPlanService(jdbc,new ObjectMapper().findAndRegisterModules()));
        factory.setProxyTargetClass(true);
        factory.addAdvice(new org.springframework.transaction.interceptor.TransactionInterceptor(new DataSourceTransactionManager(jdbc.getDataSource()),new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource()));
        return (CashPlanService)factory.getProxy();
    }
    CashPlanService.PlanInput plan(String key,long account,int months,String issuer,java.math.BigDecimal amount,int version) {
        return new CashPlanService.PlanInput("테스트 지급","OUT",amount,LocalDate.of(2026,1,31),account,"테스트 업체","임차료","ESTIMATED","메모",months,false,issuer,issuer==null?null:LocalDate.of(2026,1,1),version,key);
    }
    long cashAccount() {
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("IBK","기업","1234567890","기업 테스트",false)),1);
        return jdbc.queryForObject("SELECT id FROM accounting_bank_accounts",Long.class);
    }
    @Test @SuppressWarnings("unchecked") void closestAmountsSeparateBmwPlansAndKeepTiesAmbiguous() {
        long account=cashAccount();var cash=cash();
        long a=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("1175038"),0),1));
        long b=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("1325542"),0),1));
        jdbc.update("UPDATE accounting_cash_plans SET match_keywords='BMW'");
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'bmw-a','2026-01-31',1175038,'BMW','{}'),(?,'bmw-b','2026-01-31',1325542,'BMW','{}')",account,account);
        for(long id:List.of(a,b)) {
            var rows=(List<Map<String,Object>>)cash.matches(id,LocalDate.of(2026,1,25),LocalDate.of(2026,2,7)).get("candidates");
            var recommended=rows.stream().filter(r->Boolean.TRUE.equals(r.get("recommended"))).toList();
            assertEquals(1,recommended.size());
            assertEquals(id==a?1175038:1325542,((Number)recommended.get(0).get("available")).intValue());
        }
        var ids=jdbc.queryForList("SELECT id FROM accounting_bank_transactions",Long.class);
        assertTrue(cash.bankHints(ids).stream().allMatch(h->((List<?>)h.get("recommended")).size()==1));
        jdbc.update("UPDATE accounting_ledger_entries SET amount=1175038 WHERE id=?",b);
        var hints=cash.bankHints(ids);
        assertTrue(hints.stream().anyMatch(h->((List<?>)h.get("recommended")).size()==2));
    }
    @Test void bankDescriptionSearchFiltersTotalsAndTreatsWildcardsLiterally() {
        long account=cashAccount();
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'search-a','2026-01-02',100,'BMW','{}'),(?,'search-b','2026-01-02',200,'보험 100%','{}'),(?,'search-c','2026-01-02',300,'BMW 수수료','{}')",account,account,account);
        var result=service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),account,1," bmw ");
        assertEquals(2,result.get("total"));
        assertEquals(400,((Number)((Map<?,?>)result.get("summary")).get("withdrawAmount")).intValue());
        assertEquals(1,service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1,"%").get("total"));
        assertEquals(0,service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1,"없는 적요").get("total"));
        assertEquals(3,service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1,"").get("total"));
    }
    @Test @SuppressWarnings("unchecked") void executionReviewHandlesToleranceSplitsRefundsAndReopening() {
        long account=cashAccount();var cash=cash();
        long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("110"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'execution','2026-02-01',105,'테스트 업체','{}')",account);
        long tx=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='execution'",Long.class);
        var matches=cash.matches(id,LocalDate.of(2026,1,24),LocalDate.of(2026,2,7));
        assertEquals(true,((List<Map<String,Object>>)matches.get("candidates")).get(0).get("recommended"));
        assertEquals(false,((Map<String,Object>)matches.get("plan")).get("execution_confirmed"));
        cash.confirmExecution(id,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("105"),UUID.randomUUID().toString()))),1);
        var complete=(Map<String,Object>)cash.matches(id,LocalDate.of(2026,1,1),LocalDate.of(2026,2,7)).get("plan");
        assertEquals(true,complete.get("execution_confirmed"));assertEquals(0,new java.math.BigDecimal(complete.get("remaining").toString()).signum());
        assertEquals(0,new java.math.BigDecimal("110").compareTo(new java.math.BigDecimal(complete.get("amount").toString())));
        assertThrows(IllegalArgumentException.class,()->cash.confirmExecution(id,new CashPlanService.ReviewInput(0,false,"",List.of()),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,deposit_amount,description,raw_payload) VALUES(?,'refund','2026-02-02',105,'테스트 업체 반환','{}')",account);
        long refund=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='refund'",Long.class);
        cash.confirmExecution(id,new CashPlanService.ReviewInput(((Number)complete.get("version")).intValue(),false,"반환",List.of(new CashPlanController.AllocationItem(refund,new java.math.BigDecimal("105"),UUID.randomUUID().toString()))),1);
        assertEquals(0,jdbc.queryForObject("SELECT SUM(allocated_amount) FROM accounting_payment_allocations WHERE ledger_entry_id=?",java.math.BigDecimal.class,id).signum());
        long originalAllocation=jdbc.queryForObject("SELECT id FROM accounting_payment_allocations WHERE bank_transaction_id=?",Long.class,tx);
        assertThrows(IllegalArgumentException.class,()->cash.unlink(id,originalAllocation,1));
        assertThrows(IllegalArgumentException.class,()->cash.cancel(id,4,1));
        var unlinked=(List<Map<String,Object>>)cash.review(LocalDate.of(2026,1,1),LocalDate.of(2026,2,28)).get("unlinked");
        assertTrue(unlinked.isEmpty());
    }
    @Test void executionCanExceedBudgetAndSplitBankTransactionWithoutDoubleUse() {
        long account=cashAccount();var cash=cash();
        long first=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("100"),0),1));
        long second=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("100"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'combined','2026-01-31',220,'{}')",account);
        long tx=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        cash.confirmExecution(first,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("120"),UUID.randomUUID().toString()))),1);
        assertThrows(IllegalArgumentException.class,()->cash.confirmExecution(second,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("101"),UUID.randomUUID().toString()))),1));
        cash.confirmExecution(second,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("100"),UUID.randomUUID().toString()))),1);
        assertEquals(0,new java.math.BigDecimal("220").compareTo(jdbc.queryForObject("SELECT SUM(allocated_amount) FROM accounting_payment_allocations",java.math.BigDecimal.class)));
    }
    @Test @SuppressWarnings("unchecked") void bankReviewShowsPlanStatusAndStandaloneConfirmationIsExclusive() {
        long account=cashAccount();var cash=cash();
        long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("1000"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'bank-review','2026-01-31',11000,'테스트 업체','{}')",account);
        long tx=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        var detail=cash.bankReview(tx,LocalDate.of(2026,1,1),LocalDate.of(2026,2,28));
        assertEquals(true,((List<Map<String,Object>>)detail.get("plans")).get(0).get("recommended"));
        var hints=cash.bankHints(List.of(tx));
        assertEquals(1,((List<?>)hints.get(0).get("recommended")).size());
        assertTrue(((List<?>)hints.get(0).get("linked")).isEmpty());
        var matchData=cash.matches(id,LocalDate.of(2026,1,1),LocalDate.of(2026,2,28));
        assertTrue(((List<?>)matchData.get("effectiveKeywords")).contains("테스트 업체"));
        assertThrows(IllegalArgumentException.class,()->cash.confirmBankWithoutPlan(tx,new CashPlanService.BankReviewInput(0,true,"",new java.math.BigDecimal("11000")),1));
        cash.confirmBankWithoutPlan(tx,new CashPlanService.BankReviewInput(0,true,"계획 없는 비용",new java.math.BigDecimal("11000")),1);
        var central=cash.review(LocalDate.of(2026,1,1),LocalDate.of(2026,2,28));
        assertEquals(1,((List<?>)central.get("reviewedTransactions")).size());
        assertTrue(((List<?>)cash.bankHints(List.of(tx)).get(0).get("recommended")).isEmpty());
        assertTrue(((List<?>)central.get("unlinked")).isEmpty());
        assertThrows(IllegalArgumentException.class,()->cash.confirmBankWithoutPlan(tx,new CashPlanService.BankReviewInput(0,false,"",new java.math.BigDecimal("11000")),1));
        assertTrue(((List<?>)cash.matches(id,LocalDate.of(2026,1,1),LocalDate.of(2026,2,28)).get("candidates")).isEmpty());
        assertThrows(IllegalArgumentException.class,()->cash.confirmExecution(id,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("11000"),UUID.randomUUID().toString()))),1));
        cash.confirmBankWithoutPlan(tx,new CashPlanService.BankReviewInput(1,false,"",new java.math.BigDecimal("11000")),1);
        cash.confirmExecution(id,new CashPlanService.ReviewInput(0,true,"",List.of(new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("11000"),UUID.randomUUID().toString()))),1);
        assertEquals(1,((List<?>)cash.bankHints(List.of(tx)).get(0).get("linked")).size());
        assertTrue(((List<?>)cash.bankHints(List.of(tx)).get(0).get("recommended")).isEmpty());
        var records=(List<Map<String,Object>>)service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,2,28),null,1).get("rows");
        assertEquals(0,new java.math.BigDecimal("11000").compareTo(new java.math.BigDecimal(records.get(0).get("confirmed_total").toString())));
        assertThrows(IllegalArgumentException.class,()->cash.confirmBankWithoutPlan(tx,new CashPlanService.BankReviewInput(2,true,"중복",new java.math.BigDecimal("11000")),1));
        cash.confirmExecution(id,new CashPlanService.ReviewInput(2,false,"재확인",List.of()),1);
        records=(List<Map<String,Object>>)service.transactions(false,LocalDate.of(2026,1,1),LocalDate.of(2026,2,28),null,1).get("rows");
        assertEquals(0,new java.math.BigDecimal(records.get(0).get("confirmed_total").toString()).signum());
    }

    @Test void executionOutOfToleranceRequiresReasonAndRollsBack() {
        long account=cashAccount();var cash=cash();
        long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("100"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'large','2026-01-31',20000,'{}')",account);
        long tx=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        var item=new CashPlanController.AllocationItem(tx,new java.math.BigDecimal("20000"),UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class,()->cash.confirmExecution(id,new CashPlanService.ReviewInput(0,true,"",List.of(item)),1));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations",Integer.class));
        cash.confirmExecution(id,new CashPlanService.ReviewInput(0,true,"추가 비용 포함",List.of(item)),1);
    }

    @Test void batchPlansRollBackOnInvalidRowAndRetryWithoutDuplicates() {
        long account=cashAccount();
        var cash=cash();
        var first=plan(UUID.randomUUID().toString(),account,1,null,java.math.BigDecimal.ONE,0);
        var second=plan(UUID.randomUUID().toString(),account,1,null,java.math.BigDecimal.TEN,0);
        var invalid=plan(UUID.randomUUID().toString(),account,1,null,java.math.BigDecimal.ZERO,0);
        assertThrows(IllegalArgumentException.class,()->cash.createBatch(List.of(first,invalid),1));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans",Integer.class));
        cash.createBatch(List.of(first,second),1);
        cash.createBatch(List.of(first,second),1);
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans",Integer.class));
    }

    @Test void dateOnlyCardPlanCanBePricedLater() {
        long account=cashAccount();
        var cash=cash();
        var pending=plan(UUID.randomUUID().toString(),account,3,"BC",null,0);
        assertEquals(3,cash.createBatch(List.of(pending),1).get("count"));
        assertEquals(3,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_ledger_entries WHERE amount=0",Integer.class));
        long id=jdbc.queryForObject("SELECT MIN(id) FROM accounting_ledger_entries",Long.class);
        cash.update(id,plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("50000"),0),1);
        assertEquals(new java.math.BigDecimal("50000.00"),jdbc.queryForObject("SELECT amount FROM accounting_ledger_entries WHERE id=?",java.math.BigDecimal.class,id));
    }

    @Test void batchAllocationAppliesSplitTransactionsAtomically() {
        long account=cashAccount();
        var cash=cash();
        var amount=new java.math.BigDecimal("5000000");
        long planId=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,amount,0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'split-a','2026-01-30',2000000,'{}'),(?,'split-b','2026-01-31',3000000,'{}')",account,account);
        var ids=jdbc.queryForList("SELECT id FROM accounting_bank_transactions ORDER BY id",Long.class);
        var first=new CashPlanController.AllocationItem(ids.get(0),new java.math.BigDecimal("2000000"),UUID.randomUUID().toString());
        var invalid=new CashPlanController.AllocationItem(ids.get(1),new java.math.BigDecimal("2999999"),UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class,()->cash.allocateBatch(planId,new CashPlanController.AllocationBatch(0,List.of(first,invalid)),1));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations",Integer.class));
        var second=new CashPlanController.AllocationItem(ids.get(1),new java.math.BigDecimal("3000000"),UUID.randomUUID().toString());
        var batch=new CashPlanController.AllocationBatch(0,List.of(second,first));
        cash.allocateBatch(planId,batch,1);
        cash.allocateBatch(planId,batch,1);
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations",Integer.class));
        assertEquals(0,amount.compareTo(jdbc.queryForObject("SELECT SUM(allocated_amount) FROM accounting_payment_allocations",java.math.BigDecimal.class)));
    }

    @Test void bankMemoPreservesBankDescriptionAndRejectsStaleEdits() {
        long account=cashAccount();
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,deposit_amount,description,raw_payload) VALUES(?,'memo-test','2026-01-02',150,'은행 적요','{}')",account);
        long id=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        service.saveBankMemo(id,"내부 메모","",1);
        assertThrows(IllegalArgumentException.class,()->service.saveBankMemo(id,"다른 메모","",1));
        assertEquals("내부 메모",jdbc.queryForObject("SELECT user_memo FROM accounting_bank_transactions WHERE id=?",String.class,id));
        assertEquals("은행 적요",jdbc.queryForObject("SELECT description FROM accounting_bank_transactions WHERE id=?",String.class,id));
        service.saveBankMemo(id,"","내부 메모",1);
        assertEquals("",jdbc.queryForObject("SELECT user_memo FROM accounting_bank_transactions WHERE id=?",String.class,id));
    }

    @SuppressWarnings("unchecked") long createdId(Map<String,Object> result) { return ((List<Number>)result.get("ids")).get(0).longValue(); }
    @Test @SuppressWarnings("unchecked") void ledgerInvoiceLinksExposeStatusWithoutChangingAmounts() {
        var ledger=new CounterpartyLedgerService(jdbc,new ObjectMapper().findAndRegisterModules());
        var sale=new CounterpartyLedgerService.Input(LocalDate.of(2026,3,1),"테스트","SALE","매출",new java.math.BigDecimal("1100"),new java.math.BigDecimal("100"),false,0);
        long id=new org.springframework.transaction.support.TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource())).execute(tx->((Number)((Map<String,Object>)ledger.save(null,sale,1)).get("id")).longValue());
        jdbc.update("INSERT INTO accounting_tax_invoices(request_key,mgt_key,write_date,customer_name,issuer_json,document_json,supply_amount,tax_amount,total_amount,status,environment,nts_state,created_by,updated_by) VALUES(UUID(),'demo','2026-03-01','테스트','{}','{}',1000,100,1100,'ISSUED','production','4',1,1)");
        long invoice=jdbc.queryForObject("SELECT id FROM accounting_tax_invoices",Long.class);
        var suggested=(List<CounterpartyLedgerService.Recommendation>)((Map<String,Object>)ledger.list(2026,1)).get("recommendations");
        assertEquals(invoice,suggested.get(0).invoice().id());
        ledger.linkInvoice(id,false,invoice,null,1);
        var rows=(List<Map<String,Object>>)((Map<String,Object>)ledger.list(2026,1)).get("rows");
        assertEquals(1,rows.size());
        assertEquals("4",rows.get(0).get("nts_state"));
        assertThrows(IllegalArgumentException.class,()->ledger.linkInvoice(id,false,null,null,1));
        ledger.linkInvoice(id,false,null,invoice,1);
        assertNotNull(ledger.fromPlans(2026,1));
    }
    @Test @SuppressWarnings("unchecked") void ledgerInvoiceBatchRequiresCurrentTransmittedRecommendations() {
        var ledger=new CounterpartyLedgerService(jdbc,new ObjectMapper().findAndRegisterModules());
        var transaction=new org.springframework.transaction.support.TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        for(int index=1;index<=2;index++) {
            String party="테스트 "+index;
            jdbc.update("INSERT INTO accounting_counterparty_ledger(id,entry_date,counterparty,kind,description,amount,vat,created_by,updated_by) VALUES(?,'2026-03-01',?,'SALE','매출',1100,100,1,1)",index,party);
            jdbc.update("""
                INSERT INTO accounting_tax_invoices(id,request_key,mgt_key,write_date,customer_name,issuer_json,document_json,supply_amount,tax_amount,total_amount,status,environment,nts_state,created_by,updated_by)
                VALUES(?,UUID(),?,'2026-03-04',?,'{}',JSON_OBJECT('customer',JSON_OBJECT('addr','서울시 강남구 테스트로 10')),1000,100,1100,'ISSUED','production',?,1,1)
                """,index,"batch-"+index,party,index==1?"4":"2");
        }
        var recommendations=(List<CounterpartyLedgerService.Recommendation>)((Map<String,Object>)ledger.list(2026,1)).get("recommendations");
        assertEquals(1,recommendations.size());
        assertEquals(1,recommendations.get(0).rowId());
        assertEquals("서울시 강남구 테스트로 10",recommendations.get(0).invoice().address());
        var batch=new CounterpartyLedgerService.InvoiceBatch(2026,1,false,List.of(
            new CounterpartyLedgerService.RecommendedLink(1,1),new CounterpartyLedgerService.RecommendedLink(2,2)));
        assertThrows(IllegalArgumentException.class,()->transaction.execute(tx->ledger.linkRecommendedInvoices(batch,1)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_counterparty_ledger WHERE invoice_id IS NOT NULL",Integer.class));
        jdbc.update("UPDATE accounting_tax_invoices SET nts_state='4' WHERE id=2");
        assertEquals(Map.of("linked",2),transaction.execute(tx->ledger.linkRecommendedInvoices(batch,1)));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_counterparty_ledger WHERE invoice_id=id",Integer.class));
        assertThrows(IllegalArgumentException.class,()->transaction.execute(tx->ledger.linkRecommendedInvoices(batch,1)));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM audit_logs WHERE target_type='COUNTERPARTY_LEDGER'",Integer.class));
    }
    @Test @SuppressWarnings("unchecked") void counterpartyLedgerPreservesOpeningAndVersions() {
        var factory=new org.springframework.aop.framework.ProxyFactory(new CounterpartyLedgerService(jdbc,new ObjectMapper().findAndRegisterModules()));
        factory.setProxyTargetClass(true);
        factory.addAdvice(new org.springframework.transaction.interceptor.TransactionInterceptor(new DataSourceTransactionManager(jdbc.getDataSource()),new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource()));
        var ledger=(CounterpartyLedgerService)factory.getProxy();
        var p=new CounterpartyLedgerService.Input(LocalDate.of(2026,3,1),"테스트","SALE","매출",new java.math.BigDecimal("1100"),new java.math.BigDecimal("100"),false,0);
        long id=((Number)((Map<String,Object>)ledger.save(null,p,1)).get("id")).longValue();
        var q=(Map<String,Object>)ledger.list(2026,2);
        assertTrue(((List<?>)q.get("rows")).isEmpty());
        assertEquals(new java.math.BigDecimal("1100"),((List<Map<String,Object>>)q.get("opening")).get(0).get("receivable"));
        ledger.save(id,p,1);
        assertThrows(IllegalArgumentException.class,()->ledger.save(id,p,1));
        ledger.cancel(id,1,1);
        assertTrue(((List<?>)((Map<String,Object>)ledger.list(2026,1)).get("rows")).isEmpty());
    }
    @Test @SuppressWarnings("unchecked") void dailyBalancesUseLastTransactionWithoutLookingIntoFutureOrReplacingUnknownWithZero() {
        long account=cashAccount();
        jdbc.update("UPDATE accounting_bank_accounts SET opening_balance=100,opening_balance_at='2026-01-01 00:00:00' WHERE id=?",account);
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,balance_after,deposit_amount,raw_payload) VALUES(?,'first','2026-01-02 10:00:00',250,150,'{}'),(?,'last','2026-01-02 15:00:00',300,50,'{}'),(?,'unknown','2026-01-04 10:00:00',NULL,100,'{}')",account,account,account);
        var rows=(List<Map<String,Object>>)cash().workspace(LocalDate.of(2025,12,31),LocalDate.of(2026,1,4)).get("balances");
        assertEquals(5,rows.size());
        assertNull(rows.get(0).get("balance"));
        assertEquals(new java.math.BigDecimal("100.00"),rows.get(1).get("balance"));
        assertEquals(new java.math.BigDecimal("300.00"),rows.get(2).get("balance"));
        assertEquals(new java.math.BigDecimal("300.00"),rows.get(3).get("balance"));
        assertNull(rows.get(4).get("balance"));
        var overview=cash().workspace(LocalDate.of(2026,1,2),LocalDate.of(2026,1,2),false,"overview",false);
        assertEquals(rows.get(2),((List<?>)overview.get("balances")).get(0));

        var service=cash();
        LocalDate today=LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        var input=new CashPlanService.PlanInput("다음 달 전망에 반영","OUT",java.math.BigDecimal.valueOf(900),
            today.plusDays(1),account,"","","ESTIMATED","",1,false,null,null,0,UUID.randomUUID().toString());
        service.create(input,1);
        var forecast=service.workspace(today.plusDays(3),today.plusDays(4),false,"overview",false);
        var carry=((List<Map<String,Object>>)forecast.get("forecastCarry")).get(0);
        assertEquals(account,((Number)carry.get("account_id")).longValue());
        assertEquals(-900,((Number)carry.get("net")).intValue());
        assertTrue(((List<?>)forecast.get("plans")).isEmpty());
    }
    @Test @SuppressWarnings("unchecked") void cardCashDetailsPersistAndRejectStaleEdits() {
        long account=cashAccount();
        jdbc.update("INSERT INTO accounting_cards(issuer,card_num_masked,alias) VALUES('BC','1234','테스트')");
        long card=jdbc.queryForObject("SELECT id FROM accounting_cards",Long.class);
        jdbc.update("INSERT INTO accounting_card_transactions(card_id,source_event_key,approval_no,approval_date,time_precision,event_type,approval_amount,merchant_name,source_filename,raw_payload,imported_by) VALUES(?,'test-key','123','2026-01-02','DAY','APPROVAL',500,'테스트','test.xlsx','{}',1)",card);
        long id=jdbc.queryForObject("SELECT id FROM accounting_card_transactions",Long.class);
        var input=new AccountingService.CardCashInput(LocalDate.of(2026,2,1),LocalDate.of(2026,2,15),account,"CONFIRMED","청구서 확인",0);
        assertEquals(1,service.saveCardCashDetails(id,input,1).get("version"));
        assertThrows(IllegalArgumentException.class,()->service.saveCardCashDetails(id,input,1));
        var rows=(List<Map<String,Object>>)service.transactions(true,LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1).get("rows");
        assertEquals("2026-02-15",rows.get(0).get("payment_date"));
        assertEquals("청구서 확인",rows.get(0).get("cash_memo"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans",Integer.class));
        service.removeCard(id,false,1);
        assertThrows(IllegalArgumentException.class,()->service.saveCardCashDetails(id,new AccountingService.CardCashInput(null,null,null,"ESTIMATED","",1),1));
    }
    @Test void cashRecurringPlansPreserveMonthDayAndRetriesAndOverdueAmounts() {
        var cash=cash();long account=cashAccount();var input=plan(UUID.randomUUID().toString(),account,3,null,new java.math.BigDecimal("500"),0);
        var first=cash.create(input,1);assertEquals(first,cash.create(input,1));
        assertEquals(List.of("2026-01-31","2026-02-28","2026-03-31"),jdbc.queryForList("SELECT DATE_FORMAT(planned_date,'%Y-%m-%d') FROM accounting_ledger_entries ORDER BY id",String.class));
        var workspace=cash.workspace(LocalDate.of(2026,4,1),LocalDate.of(2026,4,30));
        assertEquals(3,((List<?>)workspace.get("plans")).size());
        assertEquals(new java.math.BigDecimal("1500.00"),jdbc.queryForObject("SELECT SUM(amount) FROM accounting_ledger_entries",java.math.BigDecimal.class));
    }
    @Test void cashPartialSettlementChecksSharedLimitsAndCanBeUndone() {
        var cash=cash();long account=cashAccount();long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'cash-test','2026-01-31 10:00:00',300,'{}')",account);
        long bank=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        var allocation=new CashPlanController.Allocation(bank,new java.math.BigDecimal("200"),0,UUID.randomUUID().toString());
        cash.allocate(id,allocation,1);cash.allocate(id,allocation,1);
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations",Integer.class));
        assertThrows(IllegalArgumentException.class,()->cash.allocate(id,new CashPlanController.Allocation(bank,new java.math.BigDecimal("101"),1,UUID.randomUUID().toString()),1));
        assertThrows(IllegalArgumentException.class,()->cash.cancel(id,1,1));
        cash.update(id,plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("199"),1),1);
        assertThrows(IllegalArgumentException.class,()->cash.update(id,plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        long second=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        cash.allocate(second,new CashPlanController.Allocation(bank,new java.math.BigDecimal("100"),0,UUID.randomUUID().toString()),1);
        assertThrows(IllegalArgumentException.class,()->cash.allocate(second,new CashPlanController.Allocation(bank,java.math.BigDecimal.ONE,1,UUID.randomUUID().toString()),1));
        cash.unlink(id,jdbc.queryForObject("SELECT MIN(id) FROM accounting_payment_allocations",Long.class),1);
        cash.cancel(id,3,1);
        assertEquals("VOID",jdbc.queryForObject("SELECT status FROM accounting_ledger_entries WHERE id=?",String.class,id));
    }
    @Test void restoreCancelledPlanPreservesOriginalAndRejectsDuplicateCardMonth() {
        var cash=cash();long account=cashAccount();
        long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("100"),0),1));
        cash.cancel(id,0,1);
        assertThrows(IllegalArgumentException.class,()->cash.restore(id,0,1));
        cash.restore(id,1,1);
        var restored=jdbc.queryForMap("SELECT e.status,e.version,p.original_amount,p.execution_confirmed FROM accounting_cash_plans p JOIN accounting_ledger_entries e ON e.id=p.ledger_entry_id WHERE e.id=?",id);
        assertEquals("PLANNED",restored.get("status"));
        assertEquals(2,((Number)restored.get("version")).intValue());
        assertEquals(new java.math.BigDecimal("100.00"),restored.get("original_amount"));
        assertEquals(false,restored.get("execution_confirmed"));
        assertThrows(IllegalArgumentException.class,()->cash.restore(id,2,1));

        long bill=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("100"),0),1));
        cash.cancel(bill,0,1);
        cash.create(plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("200"),0),1);
        assertThrows(IllegalArgumentException.class,()->cash.restore(bill,1,1));
    }
    @Test void cardBillsAreUniqueAndFailedBatchRollsBack() {
        var cash=cash();long account=cashAccount();long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("100"),0),1));
        assertThrows(IllegalArgumentException.class,()->cash.create(plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("200"),0),1));
        var badBatch=new CashPlanService.PlanInput("청구","OUT",new java.math.BigDecimal("100"),LocalDate.of(2025,12,25),account,"","","CONFIRMED","",3,false,"BC",LocalDate.of(2025,12,1),0,UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class,()->cash.create(badBatch,1));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans",Integer.class));
        cash.update(id,plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("250"),0),1);
        assertEquals(new java.math.BigDecimal("100.00"),jdbc.queryForObject("SELECT original_amount FROM accounting_cash_plans",java.math.BigDecimal.class));
        cash.cancel(id,1,1);cash.create(plan(UUID.randomUUID().toString(),account,1,"BC",new java.math.BigDecimal("300"),0),1);
    }
    @Test void cashRejectsWrongDirectionAndInternalTransfers() {
        var cash=cash();long account=cashAccount();long id=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,deposit_amount,raw_payload) VALUES(?,'cash-test','2026-01-31 10:00:00',300,'{}')",account);
        long bank=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        assertThrows(IllegalArgumentException.class,()->cash.allocate(id,new CashPlanController.Allocation(bank,java.math.BigDecimal.ONE,0,UUID.randomUUID().toString()),1));
        jdbc.update("UPDATE accounting_bank_transactions SET deposit_amount=0,withdraw_amount=300,classification='INTERNAL_TRANSFER' WHERE id=?",bank);
        assertThrows(IllegalArgumentException.class,()->cash.allocate(id,new CashPlanController.Allocation(bank,java.math.BigDecimal.ONE,0,UUID.randomUUID().toString()),1));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_payment_allocations",Integer.class));
    }
    @Test void internalTransferRetainsFeeAndPreventsDoubleUse() {
        var cash=cash();long account=cashAccount();
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("HANA","하나","0987654321","하나 테스트",false)),1);
        long other=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE id<>?",Long.class,account);
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'out','2026-01-31 10:00:00',1000500,'{}')",account);
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,deposit_amount,raw_payload) VALUES(?,'in','2026-01-31 10:00:01',1000000,'{}')",other);
        long out=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='out'",Long.class),in=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='in'",Long.class);
        assertThrows(IllegalArgumentException.class,()->cash.transfer(new CashPlanController.Transfer(out,in,java.math.BigDecimal.ZERO),1));
        cash.transfer(new CashPlanController.Transfer(out,in,new java.math.BigDecimal("500")),1);
        cash.transfer(new CashPlanController.Transfer(out,in,new java.math.BigDecimal("500")),1);
        var days=(List<Map<String,Object>>)cash.workspace(LocalDate.of(2026,1,1),LocalDate.of(2026,1,31)).get("days");
        assertEquals(new java.math.BigDecimal("500.00"),days.stream().map(d->(java.math.BigDecimal)d.get("expense")).reduce(java.math.BigDecimal.ZERO,java.math.BigDecimal::add));
        assertEquals(0,days.stream().map(d->(java.math.BigDecimal)d.get("transfer")).reduce(java.math.BigDecimal.ZERO,java.math.BigDecimal::add).signum());
        cash.undoTransfer(in,1);
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE linked_transaction_id IS NULL AND classification='UNCLASSIFIED'",Integer.class));
        long plan=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("100"),0),1));
        cash.allocate(plan,new CashPlanController.Allocation(out,new java.math.BigDecimal("100"),0,UUID.randomUUID().toString()),1);
        assertThrows(IllegalArgumentException.class,()->cash.transfer(new CashPlanController.Transfer(out,in,new java.math.BigDecimal("500")),1));
    }
    @Test void depositInterestWithoutMemoIsOneOffButLoanInterestAndWithdrawalsAreNot() {
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("HANA","하나은행","1234567890","하나 테스트",false)),1);
        long account=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='HANA'",Long.class);
        var date=LocalDate.of(2026,12,19);
        var rows=new java.util.ArrayList<Map<String,String>>();
        for(String type:List.of("예금이자","예금 이자","이자","대출이자","일반입금","예금이자")){
            boolean out=rows.size()==5;
            rows.add(Map.of("BankAccountNum","1234567890","TransRefKey","interest"+rows.size(),"TransDT","20261219053400",
                "Withdraw",out?"2010":"0","Deposit",out?"0":"2010","TransType",type,"TransRemark1",""));
        }
        service.importBank(account,"1234567890",date,date,rows,1);
        service.importBank(account,"1234567890",date,date,rows,1);
        assertEquals(3,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE review_note='이자수입' AND reviewed_by=1 AND review_version=1",Integer.class));
        assertEquals(3,((List<?>)cash().review(date,date).get("unlinked")).size());
    }
    @Test void classifiesOnlyNamdongRefundDepositsAndPreservesManualUndo() {
        service.refreshAccounts(List.of(new BarobillClient.RemoteAccount("HANA","하나은행","1234567890","하나 테스트",false)),1);
        long account=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='HANA'",Long.class);
        var date=LocalDate.of(2026,12,11);
        var rows=new java.util.ArrayList<Map<String,String>>();
        for(String memo:List.of("환급인천남동구","환급 인천 남동구","거래처 환급","환급인천남동구 추가","환급인천남동구")){
            boolean out=rows.size()==4;
            rows.add(Map.of("BankAccountNum","1234567890","TransRefKey","refund"+rows.size(),"TransDT","20261211123100",
                "Withdraw",out?"39610":"0","Deposit",out?"0":"39610","TransRemark1",memo));
        }
        service.importBank(account,"1234567890",date,date,rows,1);
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE reviewed_without_plan=TRUE AND reviewed_by=1",Integer.class));
        assertEquals(3,((List<?>)cash().review(date,date).get("unlinked")).size());
        long id=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='refund0'",Long.class);
        cash().confirmBankWithoutPlan(id,new CashPlanService.BankReviewInput(1,false,"",new java.math.BigDecimal("39610"),null),1);
        service.importBank(account,"1234567890",date,date,rows,1);
        assertEquals(4,((List<?>)cash().review(date,date).get("unlinked")).size());
    }
    @Test void matchesBothTransferWordOrdersAndSpacesWithoutMatchingExtraWords() {
        service.refreshAccounts(List.of(
            new BarobillClient.RemoteAccount("HANA","하나은행","1234567890","하나 테스트",false),
            new BarobillClient.RemoteAccount("IBK","기업은행","0987654321","기업 테스트",false)),1);
        long hana=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='HANA'",Long.class);
        long ibk=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='IBK'",Long.class);
        var from=LocalDate.of(2026,12,1);
        var to=LocalDate.of(2026,12,31);
        String[] out={"하나은행자금이체","하나은행 자금 이체","자금이체 하나은행","하나은행자금이체 대금"};
        String[] in={"기업은행자금이체","자금 이체 기업은행","기업은행 자금이체","기업은행자금이체"};
        for(int j=0;j<out.length;j++){
            String date="202612"+(22+j);
            service.importBank(hana,"1234567890",from,to,List.of(Map.of("BankAccountNum","1234567890",
                "TransRefKey","in"+j,"TransDT",date+"120800","Withdraw","0","Deposit","5000000","TransRemark1",in[j])),1);
            service.importBank(ibk,"0987654321",from,to,List.of(Map.of("BankAccountNum","0987654321",
                "TransRefKey","out"+j,"TransDT",date+"120813","Withdraw","5000000","Deposit","0","TransRemark1",out[j])),1);
        }
        assertEquals(6,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE classification='INTERNAL_TRANSFER'",Integer.class));
        assertEquals(3,cash().transfers(from,to).size());
    }
    @Test void findsAndClassifiesCompanyNameTransfersWithFee() {
        service.refreshAccounts(List.of(
            new BarobillClient.RemoteAccount("HANA","하나은행","1234567890","하나 테스트",false),
            new BarobillClient.RemoteAccount("IBK","기업은행","0987654321","기업 테스트",false)),1);
        long hana=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='HANA'",Long.class);
        long ibk=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts WHERE bank_code='IBK'",Long.class);
        var from=LocalDate.of(2026,11,1);
        var to=LocalDate.of(2026,11,30);
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'old-out','2026-11-27 11:16:00',30000500,'자금이체기업은행','{}')",hana);
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,deposit_amount,description,raw_payload) VALUES(?,'old-in','2026-11-27 11:16:01',30000000,'(주)펜타웍스','{}')",ibk);
        var cash=cash();
        var candidate=cash.transfers(from,to).get(0);
        assertEquals(new java.math.BigDecimal("500.00"),candidate.get("fee"));
        assertEquals(0,((Number)candidate.get("confirmed")).intValue());
        cash.transfer(new CashPlanController.Transfer(((Number)candidate.get("withdrawal_id")).longValue(),((Number)candidate.get("deposit_id")).longValue(),new java.math.BigDecimal("500")),1);
        assertEquals(1,((Number)cash.transfers(from,to).get(0).get("confirmed")).intValue());
        assertEquals(List.of(),cash.review(from,to).get("unlinked"));

        service.importBank(hana,"1234567890",from,to,List.of(Map.of("BankAccountNum","1234567890",
            "TransRefKey","new-out","TransDT","20261128100000","Withdraw","2000500","Deposit","0","TransRemark1","자금이체기업은행")),1);
        service.importBank(ibk,"0987654321",from,to,List.of(Map.of("BankAccountNum","0987654321",
            "TransRefKey","new-in","TransDT","20261128100001","Withdraw","0","Deposit","2000000","TransRemark1","(주)펜타웍스")),1);
        assertEquals(4,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions WHERE classification='INTERNAL_TRANSFER'",Integer.class));
        assertEquals(2,cash.transfers(from,to).size());
        assertEquals(List.of(),cash.review(from,to).get("unlinked"));
    }
    @Test void simultaneousAllocationsCannotOverspendOneBankTransaction() throws Exception {
        var cash=cash();long account=cashAccount();
        long a=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        long b=createdId(cash.create(plan(UUID.randomUUID().toString(),account,1,null,new java.math.BigDecimal("500"),0),1));
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,raw_payload) VALUES(?,'concurrent','2026-01-31 10:00:00',300,'{}')",account);
        long bank=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions",Long.class);
        var start=new java.util.concurrent.CountDownLatch(1);var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var jobs=java.util.stream.LongStream.of(a,b).mapToObj(id->pool.submit(()->{start.await();try {cash.allocate(id,new CashPlanController.Allocation(bank,new java.math.BigDecimal("200"),0,UUID.randomUUID().toString()),1);return true;}catch(IllegalArgumentException e){return false;}})).toList();
            start.countDown();int success=0;for(var job:jobs)if(job.get(15,java.util.concurrent.TimeUnit.SECONDS))success++;
            assertEquals(1,success);
            assertEquals(new java.math.BigDecimal("200.00"),jdbc.queryForObject("SELECT SUM(allocated_amount) FROM accounting_payment_allocations WHERE status='CONFIRMED'",java.math.BigDecimal.class));
        } finally {pool.shutdownNow();}
    }
    @Test void cardUploadIsIdempotentAndHanaStatusUpdatesWithoutTouchingLedger() throws Exception {
        var normal=parser.parse(CardExcelParserTest.workbook(false,"21,000","0","정상",false),"h.xls","HANA");
        assertEquals(1,service.importCards(normal,"h.xls",1).get("inserted"));assertEquals(1,service.importCards(normal,"h.xls",1).get("unchanged"));
        long source=jdbc.queryForObject("SELECT id FROM accounting_card_transactions",Long.class);
        jdbc.update("INSERT INTO accounting_ledger_entries(entry_group_key,entry_type,direction,title,entry_date,amount,source_card_transaction_id,memo,created_by,updated_by) VALUES('test','EXPENSE','OUT','분류','2026-10-06',21000,?,'유지할 메모',1,1)",source);
        var cancel=parser.parse(CardExcelParserTest.workbook(false,"21,000","-21,000","승인취소",false),"h.xls","HANA");
        assertEquals(1,service.cardPreview(cancel).get("updated"));assertEquals(1,service.importCards(cancel,"h.xls",1).get("updated"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_card_transactions",Integer.class));assertEquals("유지할 메모",jdbc.queryForObject("SELECT memo FROM accounting_ledger_entries",String.class));
        assertEquals(0,jdbc.queryForObject("SELECT net_approval_amount FROM accounting_card_transactions",java.math.BigDecimal.class).signum());
    }
    @Test void bankImportPreservesClassificationsAndRollsBackBadResult() {
        var account=new BarobillClient.RemoteAccount("IBK","기업","1234567890","테스트",false);service.refreshAccounts(List.of(account),1);long id=jdbc.queryForObject("SELECT id FROM accounting_bank_accounts",Long.class);
        Map<String,String> row=Map.of("BankAccountNum","1234567890","TransRefKey","k1","TransDT","20261006123456","Deposit","100","Withdraw","0","Balance","100");
        var from=LocalDate.of(2026,10,1);var to=LocalDate.of(2026,10,8);
        assertEquals(1,service.importBank(id,"1234567890",from,to,List.of(row),1).get("inserted"));
        jdbc.update("UPDATE accounting_bank_transactions SET classification='FINANCING'");assertEquals(1,service.importBank(id,"1234567890",from,to,List.of(row),1).get("unchanged"));
        var changed=new HashMap<>(row);changed.put("Balance","200");assertEquals(1,service.importBank(id,"1234567890",from,to,List.of(changed),1).get("updated"));assertEquals("FINANCING",jdbc.queryForObject("SELECT classification FROM accounting_bank_transactions",String.class));
        var invalid=new HashMap<>(row);invalid.put("TransRefKey","k2");invalid.put("BankAccountNum","other");assertThrows(IllegalArgumentException.class,()->service.importBank(id,"1234567890",from,to,List.of(row,invalid),1));assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions",Integer.class));
        assertFalse(jdbc.queryForObject("SELECT raw_payload FROM accounting_bank_transactions",String.class).contains("1234567890"));
    }
    @Test void originalUserFilesReconcileAndRepeatWithoutDuplicates() throws Exception {
        String folder=System.getenv("ACCOUNTING_SAMPLE_DIR");Assumptions.assumeTrue(folder!=null);
        try(var files=Files.list(Path.of(folder))){for(Path file:files.filter(p->p.toString().endsWith(".xls")||p.toString().endsWith(".xlsx")).toList()){
            String issuer=file.toString().endsWith(".xlsx")?"BC":"HANA";var parsed=parser.parse(Files.readAllBytes(file),file.getFileName().toString(),issuer);
            assertEquals(issuer.equals("BC")?19:20,parsed.rows().size());service.importCards(parsed,file.getFileName().toString(),1);assertEquals(parsed.rows().size(),service.importCards(parsed,file.getFileName().toString(),1).get("unchanged"));}}
        assertEquals(39,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_card_transactions",Integer.class));assertEquals(new java.math.BigDecimal("1900233.00"),jdbc.queryForObject("SELECT SUM(net_approval_amount) FROM accounting_card_transactions",java.math.BigDecimal.class));
    }
    @Test void uploadUndoRestoresSnapshotsAndLeavesDuplicatesAlone() throws Exception {
        var normal=parser.parse(CardExcelParserTest.workbook(false,"21,000","0","정상",false),"h.xls","HANA");
        var first=service.importCards(normal,"h.xls",1);
        var duplicate=service.importCards(normal,"h.xls",1);
        assertEquals(0,service.rollbackUpload(((Number)duplicate.get("uploadId")).longValue(),1).get("count"));
        var cancel=parser.parse(CardExcelParserTest.workbook(false,"21,000","-21,000","승인취소",false),"h.xls","HANA");
        var update=service.importCards(cancel,"h.xls",1);
        service.rollbackUpload(((Number)update.get("uploadId")).longValue(),1);
        assertEquals(new java.math.BigDecimal("21000.00"),jdbc.queryForObject("SELECT net_approval_amount FROM accounting_card_transactions",java.math.BigDecimal.class));
        assertEquals("정상",jdbc.queryForObject("SELECT approval_status FROM accounting_card_transactions",String.class));
        assertThrows(IllegalArgumentException.class,()->service.rollbackUpload(((Number)first.get("uploadId")).longValue(),1));
    }
    @Test void removalIsRecoverableAndProtectedAndWrongUploadCanBeReplaced() throws Exception {
        var parsed=parser.parse(CardExcelParserTest.workbook(true,"150,000","0","신규",false),"bc.xlsx","BC");
        var first=service.importCards(parsed,"bc.xlsx",1);long upload=((Number)first.get("uploadId")).longValue();
        long id=jdbc.queryForObject("SELECT id FROM accounting_card_transactions",Long.class);
        service.rollbackUpload(upload,1);
        assertEquals(0,service.transactions(true,LocalDate.of(2026,10,1),LocalDate.of(2026,10,8),null,1).get("total"));
        assertEquals(1,service.importCards(parsed,"corrected.xlsx",1).get("updated"));
        assertEquals(1,service.transactions(true,LocalDate.of(2026,10,1),LocalDate.of(2026,10,8),null,1).get("total"));
        service.removeCard(id,false,1);assertEquals(1,service.removedCards().size());
        assertThrows(IllegalArgumentException.class,()->service.cardPreview(parsed));
        service.removeCard(id,true,1);assertTrue(service.removedCards().isEmpty());
        jdbc.update("INSERT INTO accounting_ledger_entries(entry_group_key,entry_type,direction,title,entry_date,amount,source_card_transaction_id,created_by,updated_by) VALUES('protected','EXPENSE','OUT','보호','2026-10-06',150000,?,1,1)",id);
        assertThrows(IllegalArgumentException.class,()->service.removeCard(id,false,1));
    }
    @SuppressWarnings({"rawtypes","unchecked"})
    @Test void jdbcSessionSurvivesRepositoryReplacementAndSecurityContextIsSerializable() {
        var data=jdbc.getDataSource();
        var manager=new DataSourceTransactionManager(data);
        var tx=new org.springframework.transaction.support.TransactionTemplate(manager);
        org.springframework.session.SessionRepository<org.springframework.session.Session> first=(org.springframework.session.SessionRepository)new org.springframework.session.jdbc.JdbcIndexedSessionRepository(jdbc,tx);
        var session=first.createSession();session.setMaxInactiveInterval(java.time.Duration.ofHours(12));session.setAttribute("accountHash","test");
        var context=org.springframework.security.core.context.SecurityContextHolder.createEmptyContext();
        var principal=org.springframework.security.core.userdetails.User.withUsername("test").password("test").roles("ADMIN").build();
        context.setAuthentication(new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(principal,null,principal.getAuthorities()));
        session.setAttribute("SPRING_SECURITY_CONTEXT",context);first.save(session);
        org.springframework.session.SessionRepository<org.springframework.session.Session> replacement=(org.springframework.session.SessionRepository)new org.springframework.session.jdbc.JdbcIndexedSessionRepository(jdbc,tx);
        var restored=replacement.findById(session.getId());assertNotNull(restored);assertEquals("test",restored.getAttribute("accountHash"));
        org.springframework.security.core.context.SecurityContext restoredContext=restored.getAttribute("SPRING_SECURITY_CONTEXT");assertEquals("test",restoredContext.getAuthentication().getName());
        assertNull(replacement.findById("이전세션"));
        assertNull(replacement.findById("\uFFFD-invalid-session"));
        new ResourceDatabasePopulator(new FileSystemResource("../database/init/016_session_charset.sql")).execute(jdbc.getDataSource());
        assertNotNull(replacement.findById(session.getId()));
        replacement.deleteById(session.getId());assertNull(first.findById(session.getId()));
    }
    @Test void bankSchedulerFetchesWithoutAUserSessionAndReportsLastSuccess() {
        jdbc.update("UPDATE users SET role='ADMIN' WHERE id=1");
        var client=org.mockito.Mockito.mock(BarobillClient.class);
        var account=new BarobillClient.RemoteAccount("IBK","기업","1234567890","운영계좌",false);
        org.mockito.Mockito.when(client.ready()).thenReturn(true);
        org.mockito.Mockito.when(client.accounts()).thenReturn(List.of(account));
        String key=Base64.getEncoder().encodeToString(new byte[32]);
        var scheduler=new BankAutoSync(service,client,new AccountCrypto(key,key),jdbc,org.mockito.Mockito.mock(org.springframework.scheduling.TaskScheduler.class),true);
        LocalDate today=LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        Map<String,String> row=Map.of("BankAccountNum","1234567890","TransRefKey","auto-1","TransDT",today.format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE)+"123400","Deposit","100","Withdraw","0","Balance","100");
        org.mockito.Mockito.when(client.transactions("1234567890",today.minusDays(90),today)).thenReturn(List.of(row));
        scheduler.sync();scheduler.sync();
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_bank_transactions",Integer.class));
        assertNotNull(service.accounts().get(0).get("last_sync_at"));
        var result=service.transactions(false,today,today,null,1);
        assertEquals(today+"T12:34",((List<Map<String,Object>>)result.get("rows")).get(0).get("trans_at"));
    }
    @Test void legacyFileRemovalIsRecoverableAndRollbackIsAtomicWhenLinked() throws Exception {
        var parsed=parser.parse(CardExcelParserTest.workbook(true,"150,000","0","신규",false),"old.xlsx","BC");
        var receipt=service.importCards(parsed,"old.xlsx",1);long id=jdbc.queryForObject("SELECT id FROM accounting_card_transactions",Long.class);
        jdbc.update("DELETE FROM accounting_card_upload_changes");jdbc.update("DELETE FROM accounting_card_uploads");jdbc.update("UPDATE accounting_card_transactions SET revision=0");
        new ResourceDatabasePopulator(new FileSystemResource("../database/init/015_sessions_sync_history.sql")).execute(jdbc.getDataSource());
        var baseline=service.uploads().get(0);assertEquals(1,((Number)baseline.get("row_count")).intValue());
        jdbc.update("INSERT INTO accounting_ledger_entries(entry_group_key,entry_type,direction,title,entry_date,amount,source_card_transaction_id,created_by,updated_by) VALUES('locked','EXPENSE','OUT','보호','2026-10-06',150000,?,1,1)",id);
        long upload=((Number)baseline.get("id")).longValue();assertThrows(IllegalArgumentException.class,()->service.rollbackUpload(upload,1));
        assertEquals("APPLIED",service.uploads().get(0).get("status"));assertTrue(service.removedCards().isEmpty());
        jdbc.update("DELETE FROM accounting_ledger_entries");service.rollbackUpload(upload,1);assertEquals(1,service.removedCards().size());service.removeCard(id,true,1);assertTrue(service.removedCards().isEmpty());
    }
    @Test void purchaseInvoiceDetailsIncludeLinkedBankAndExcludeOtherOrVoidedRows() {
        long account=cashAccount();
        jdbc.update("INSERT INTO accounting_bank_transactions(bank_account_id,trans_ref_key,trans_at,withdraw_amount,description,raw_payload) VALUES(?,'purchase-detail','2026-12-02 14:01:10',1323145,'한국울트라','{}')",account);
        long bank=jdbc.queryForObject("SELECT id FROM accounting_bank_transactions WHERE trans_ref_key='purchase-detail'",Long.class);
        jdbc.update("INSERT INTO accounting_counterparty_ledger(entry_date,counterparty,kind,description,amount,vat,purchase_approval,created_by,updated_by) VALUES('2026-11-10','한국울트라 주식회사','PURCHASE','전기요금',1323145,120286,'20261110-10261110-36191154',1,1)");
        long id=jdbc.queryForObject("SELECT id FROM accounting_counterparty_ledger WHERE purchase_approval IS NOT NULL",Long.class);
        var ledger=new CounterpartyLedgerService(jdbc,new ObjectMapper());
        assertNull(ledger.purchaseInvoice(id).get("bank_date"));
        assertTrue(ledger.purchaseInvoices(java.time.YearMonth.of(2026,11)).toString().contains("전기요금"));
        ledger.linkPurchase(id,bank,null,1);
        var detail=ledger.purchaseInvoice(id);
        assertEquals("2026-12-02 14:01",detail.get("bank_date"));
        assertEquals("한국울트라",detail.get("bank_description"));
        var list=(List<Map<String,Object>>)ledger.purchaseInvoices(java.time.YearMonth.of(2026,11));
        assertEquals("2026-12-02 14:01",list.get(0).get("bank_date"));
        assertEquals(1323145,((Number)list.get(0).get("bank_amount")).intValue());
        assertNotNull(list.get(0).get("bank_account_name"));
        assertEquals(1323145,((Number)detail.get("bank_amount")).intValue());
        assertEquals(120286,((Number)detail.get("vat")).intValue());
        ledger.linkPurchase(id,null,bank,1);
        assertNull(ledger.purchaseInvoice(id).get("bank_date"));
        jdbc.update("UPDATE accounting_counterparty_ledger SET kind='SALE' WHERE id=?",id);
        assertThrows(org.springframework.web.server.ResponseStatusException.class,()->ledger.purchaseInvoice(id));
        jdbc.update("UPDATE accounting_counterparty_ledger SET kind='PURCHASE',voided=TRUE WHERE id=?",id);
        assertThrows(org.springframework.web.server.ResponseStatusException.class,()->ledger.purchaseInvoice(id));
        assertThrows(org.springframework.web.server.ResponseStatusException.class,()->ledger.purchaseInvoice(Long.MAX_VALUE));
    }

    @Test void purchasePlanRecommendationAndLinkDoNotConfirmPayment() {
        var service = new CounterpartyLedgerService(jdbc,new ObjectMapper());
        jdbc.update("""
            INSERT INTO accounting_counterparty_ledger(entry_date,counterparty,kind,description,amount,vat,purchase_approval,created_by,updated_by)
            VALUES ('2026-01-10','테스트 업체 주식회사','PURCHASE','임차료',600,0,'purchase-plan-1',1,1),
                   ('2026-01-11','테스트 업체','PURCHASE','임차료',500,0,'purchase-plan-2',1,1)
            """);
        long invoice = jdbc.queryForObject("SELECT id FROM accounting_counterparty_ledger WHERE purchase_approval='purchase-plan-1'",Long.class);
        long another = jdbc.queryForObject("SELECT id FROM accounting_counterparty_ledger WHERE purchase_approval='purchase-plan-2'",Long.class);
        long plan = createdId(cash().create(plan(UUID.randomUUID().toString(),cashAccount(),1,null,java.math.BigDecimal.valueOf(500),0),1));
        var candidates = (Map<?,?>) service.purchasePlans(invoice,"");
        assertEquals(plan,((Number)((List<Map<String,Object>>)candidates.get("candidates")).get(0).get("id")).longValue());
        assertEquals(1,((List<?>)((Map<?,?>)service.purchasePlans(invoice,"테스트 지급")).get("candidates")).size());
        service.linkPurchasePlan(invoice,plan,null,1);
        assertNotNull(((Map<?,?>)service.purchasePlans(invoice,"")).get("linked"));
        assertNull(service.purchaseInvoice(invoice).get("purchase_bank_id"));
        assertEquals(500,jdbc.queryForObject("SELECT amount FROM accounting_ledger_entries WHERE id=?",Integer.class,plan));
        assertEquals(0,jdbc.queryForObject("SELECT execution_confirmed FROM accounting_cash_plans WHERE ledger_entry_id=?",Integer.class,plan));
        assertThrows(IllegalArgumentException.class,()->service.linkPurchasePlan(another,plan,null,1));
        assertThrows(IllegalArgumentException.class,()->service.linkPurchasePlan(invoice,null,null,1));
        service.linkPurchasePlan(invoice,null,plan,1);
        assertNull(((Map<?,?>)service.purchasePlans(invoice,"")).get("linked"));

        var input = new CashPlanService.PlanInput("테스트 업체 임차료","OUT",java.math.BigDecimal.valueOf(600),
            null,null,"테스트 업체","","ESTIMATED","",1,false,null,null,0,UUID.randomUUID().toString(),
            false,false,false,true);
        service.createPurchasePlan(invoice,input,1,cash());
        var created = (Map<?,?>)((Map<?,?>)service.purchasePlans(invoice,"")).get("linked");
        assertEquals("테스트 업체 임차료",created.get("title"));
        assertNull(created.get("planned_date"));
        assertThrows(IllegalArgumentException.class,()->service.createPurchasePlan(invoice,input,1,cash()));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_cash_plans",Integer.class));
    }

    @Test void originalDocumentsAreVerifiedBeforeCachingAndReusableWithoutProviderCalls() throws Exception {
        var client=org.mockito.Mockito.mock(TaxInvoiceClient.class);
        org.mockito.Mockito.when(client.ready()).thenReturn(true);org.mockito.Mockito.when(client.environment()).thenReturn("production");org.mockito.Mockito.when(client.corpNumber()).thenReturn("6758700483");
        org.mockito.Mockito.when(client.original("202611101026111036191154")).thenReturn(TaxInvoiceSourceTest.sample());
        var source=new TaxInvoiceSourceService(jdbc,new ObjectMapper(),client);
        assertThrows(BarobillClient.UpstreamException.class,()->source.load("20261110-10261110-36191154",true,"2026-11-10",new java.math.BigDecimal("1323146"),new java.math.BigDecimal("120286")));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_invoice_sources",Integer.class));
        source.load("20261110-10261110-36191154",true,"2026-11-10",new java.math.BigDecimal("1323145"),new java.math.BigDecimal("120286"));
        org.mockito.Mockito.clearInvocations(client);
        var cached=source.load("202611101026111036191154",true,"2026-11-10",new java.math.BigDecimal("1323145"),new java.math.BigDecimal("120286"));
        assertTrue(cached.toString().contains("2026-11-09"));
        org.mockito.Mockito.verify(client,org.mockito.Mockito.never()).original(org.mockito.ArgumentMatchers.anyString());
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM accounting_invoice_sources",Integer.class));
        assertThrows(BarobillClient.UpstreamException.class,()->source.load("202611101026111036191154",true,"2026-11-10",new java.math.BigDecimal("1323145"),new java.math.BigDecimal("0")));
    }

}
