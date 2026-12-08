package com.pentaworks.intranet.accounting;

import java.time.LocalDate;
import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/tax-invoices")
public class TaxInvoiceController {
    private final TaxInvoiceSourceService sources;
    private final TaxInvoiceService service;
    private final AccountingService accounting;
    private final CounterpartyLedgerService ledger;
    public TaxInvoiceController(TaxInvoiceService service,AccountingService accounting,CounterpartyLedgerService ledger,TaxInvoiceSourceService sources){
        this.sources=sources;
        this.service=service;this.accounting=accounting;this.ledger=ledger;
    }
    @GetMapping("/settings") public Object settings(){return service.settings();}
    public record IssuerRequest(TaxInvoiceDocument.Party issuer,int version){}
    @PutMapping("/settings") public Object settings(@RequestBody IssuerRequest req,Authentication auth){if(req.issuer()==null)throw new IllegalArgumentException("공급자 정보를 입력해주세요.");return service.saveIssuer(req.issuer(),req.version(),accounting.user(auth.getName()));}
    public record VersionRequest(int version){}
    @PostMapping("/settings/import") public Object importIssuer(@RequestBody VersionRequest req,Authentication auth){return service.importIssuer(req.version(),accounting.user(auth.getName()));}
    @GetMapping("/customers")
    public Object customers(@RequestParam(defaultValue="") String keyword,
                            @RequestParam(defaultValue="1") int page) {
        return service.customers(keyword,page);
    }
    public record CustomerRequest(TaxInvoiceDocument.Party party,Integer version){}
    @PostMapping("/customers") public Object saveCustomer(@RequestBody CustomerRequest req,Authentication auth){return service.saveCustomer(req.party(),req.version(),accounting.user(auth.getName()));}
    @GetMapping("/products") public Object products(@RequestParam(defaultValue="") String keyword){if(keyword.length()>100)throw new IllegalArgumentException("검색어는 100자 이내로 입력해주세요.");return service.products(keyword);}
    @GetMapping public Object list(@RequestParam LocalDate from,@RequestParam LocalDate to,@RequestParam(defaultValue="") String keyword,@RequestParam(defaultValue="") String status,@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="") String condition,@RequestParam(defaultValue="") String states,@RequestParam(defaultValue="false") boolean ascending,@RequestParam(defaultValue="false") boolean bySupply,@RequestParam(required=false) LocalDate supplyFrom,@RequestParam(required=false) LocalDate supplyTo){return service.list(from,to,keyword,status,page,condition,states,ascending,bySupply,supplyFrom,supplyTo);}
    @org.springframework.transaction.annotation.Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    @PostMapping("/historical-sales") public Object importHistoricalSales(
            @RequestParam("file") org.springframework.web.multipart.MultipartFile file,@RequestParam(defaultValue="false") boolean linkPlans,Authentication auth) throws java.io.IOException {
        if(file.isEmpty() || file.getSize()>5_000_000) throw new IllegalArgumentException("5MB 이하의 홈택스 매출 XLS 파일을 선택해주세요.");
        long user=accounting.user(auth.getName());
        try(var input=file.getInputStream()) {
            var imported=service.importHistoricalSales(input,user);
            int linked=linkPlans?ledger.linkHistoricalPlans(imported.documents(),user):0;
            return Map.of("added",imported.added(),"existing",imported.existing(),"linked",linked);
        }
    }
    @GetMapping("/{id}") public Object detail(@PathVariable long id){return service.detail(id);}
    @GetMapping("/{id}/source") public Object source(@PathVariable long id){
        var row=service.detail(id);
        if(!"hometax".equals(row.get("environment")))throw new IllegalArgumentException("홈택스에서 가져온 계산서만 원본 조회할 수 있습니다.");
        return sources.sale(row);
    }
    public record SaveRequest(String requestKey,int version,TaxInvoiceDocument document,TaxInvoiceDocument.Party issuer){}
    @PostMapping public Object create(@RequestBody SaveRequest req,Authentication auth){return save(null,req,auth);}
    @PutMapping("/{id}") public Object update(@PathVariable long id,@RequestBody SaveRequest req,Authentication auth){return save(id,req,auth);}
    private Object save(Long id,SaveRequest req,Authentication auth){if(req.document()==null)throw new IllegalArgumentException("세금계산서 내용을 입력해주세요.");return service.save(id,req.requestKey(),req.version(),req.document(),req.issuer(),accounting.user(auth.getName()));}
    public record ScheduleRequest(int version, LocalDate date, String time, boolean immediate) {}
    @PutMapping("/{id}/schedule")
    public Object schedule(@PathVariable long id,@RequestBody ScheduleRequest req,Authentication auth) {
        if(req.immediate()) throw new IllegalArgumentException("예약은 바로빌 발급만 가능합니다.");
        return service.schedule(id,req.version(),req.date(),req.time(),accounting.user(auth.getName()));
    }
    @PostMapping("/{id}/cancel-schedule")
    public Object cancelSchedule(@PathVariable long id,@RequestBody VersionRequest req,Authentication auth) {
        return service.cancelSchedule(id,req.version(),accounting.user(auth.getName()));
    }
    @DeleteMapping("/{id}") public void deleteClosed(@PathVariable long id,@RequestParam int version,Authentication auth){service.deleteClosed(id,version,accounting.user(auth.getName()));}
    @DeleteMapping("/{id}/reservation") public void deleteReservation(@PathVariable long id,@RequestParam int version,Authentication auth){service.deleteReservation(id,version,accounting.user(auth.getName()));}
    @PostMapping("/{id}/cancel") public Object cancel(@PathVariable long id,@RequestBody VersionRequest req,Authentication auth){return service.cancelIssued(id,req.version(),accounting.user(auth.getName()));}
    @PostMapping("/{id}/corrections/preview") public Object preview(@PathVariable long id,@RequestBody InvoiceCorrection req){return service.previewCorrection(id,req);}
    @PostMapping("/{id}/corrections") public Object correct(@PathVariable long id,@RequestBody InvoiceCorrection req,Authentication auth){return service.correct(id,req,accounting.user(auth.getName()));}
    @PostMapping("/{id}/corrections/{group}/resume") public Object resume(@PathVariable long id,@PathVariable String group,Authentication auth){return service.finishGroup(id,group,accounting.user(auth.getName()));}
    @GetMapping("/{id}/emails/provider")
    public Object providerEmails(@PathVariable long id) { return service.providerEmailHistory(id); }
    @GetMapping("/{id}/emails")
    public Object emails(@PathVariable long id) { return service.emailHistory(id); }
    public record EmailRequest(int version,
        @jakarta.validation.constraints.NotBlank @jakarta.validation.constraints.Email
        @jakarta.validation.constraints.Size(max=100) String email,boolean confirmed) {}
    @PostMapping("/{id}/emails")
    public Object resendEmail(@PathVariable long id,@jakarta.validation.Valid @RequestBody EmailRequest req,Authentication auth) {
        if(!req.confirmed()) throw new IllegalArgumentException("재발송할 이메일 주소를 확인해주세요.");
        return service.resendEmail(id,req.version(),req.email(),accounting.user(auth.getName()));
    }
    @GetMapping("/delivery-check")
    public Object checkDelivery(@RequestParam int taxType) {
        service.verifyDelivery(taxType);
        return Map.of("nextDay",true);
    }
    public record TransmissionRequest(int version,boolean immediate,boolean confirmed) {}
    @PostMapping("/{id}/issue")
    public Object issue(@PathVariable long id,@RequestBody TransmissionRequest req,Authentication auth){
        if(req.immediate() && !req.confirmed()) throw new IllegalArgumentException("국세청 즉시 전송을 확인해주세요.");
        return service.issueNow(id,req.version(),accounting.user(auth.getName()),req.immediate());
    }
    @PostMapping("/{id}/send-nts")
    public Object transmit(@PathVariable long id,@RequestBody TransmissionRequest req,Authentication auth){
        if(!req.confirmed()) throw new IllegalArgumentException("국세청 즉시 전송을 확인해주세요.");
        return service.transmit(id,req.version(),accounting.user(auth.getName()));
    }
    @PostMapping("/{id}/sync") public Object sync(@PathVariable long id,Authentication auth){return service.sync(id,accounting.user(auth.getName()));}
}
