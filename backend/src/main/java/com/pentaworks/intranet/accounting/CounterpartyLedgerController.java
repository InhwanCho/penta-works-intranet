package com.pentaworks.intranet.accounting;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.core.Authentication;
@RestController
@RequestMapping("/api/v1/accounting/counterparty-ledger")
public class CounterpartyLedgerController {
 private final TaxInvoiceSourceService sources;
 private final CounterpartyLedgerService service; private final AccountingService accounting;
 private final CashPlanService cash;
 public CounterpartyLedgerController(CounterpartyLedgerService service,AccountingService accounting,TaxInvoiceSourceService sources,CashPlanService cash){this.sources=sources;this.service=service;this.accounting=accounting;this.cash=cash;}
 @GetMapping("/status") public Object status(){return java.util.Map.of("ready",service.ready());}
 @GetMapping public Object list(@RequestParam int year,@RequestParam int quarter,@RequestParam(defaultValue="false") boolean plans){return plans?service.fromPlans(year,quarter):service.list(year,quarter);}
 @PostMapping public Object create(@RequestBody CounterpartyLedgerService.Input p,Authentication a){return service.save(null,p,accounting.user(a.getName()));}
 @PutMapping("/{id}") public Object update(@PathVariable long id,@RequestBody CounterpartyLedgerService.Input p,Authentication a){return service.save(id,p,accounting.user(a.getName()));}
 public record InvoiceLink(boolean plans,Long invoiceId,Long previousId) {}
 @PutMapping("/{id}/invoice") public void invoice(@PathVariable long id,@RequestBody InvoiceLink link,Authentication a){service.linkInvoice(id,link.plans(),link.invoiceId(),link.previousId(),accounting.user(a.getName()));}
 @PostMapping("/invoice-links") public Object linkRecommendedInvoices(@RequestBody CounterpartyLedgerService.InvoiceBatch batch,Authentication a){return service.linkRecommendedInvoices(batch,accounting.user(a.getName()));}
 @GetMapping("/purchase-invoices") public Object purchases(@RequestParam String month){return service.purchaseInvoices(java.time.YearMonth.parse(month));}
 @GetMapping("/purchase-invoices/{id}") public Object purchase(@PathVariable long id){return service.purchaseInvoice(id);}
 @GetMapping("/purchase-invoices/{id}/source") public Object purchaseSource(@PathVariable long id){return sources.purchase(service.purchaseInvoice(id));}
 public record PurchasePlanLink(Long planId,Long previousId,boolean repeat,boolean adjust) {}
 @GetMapping("/balances") public Object balances(){return service.balances();}
 public record Note(String party,String direction,String memo){}
 @PutMapping("/balances/note") public void note(@RequestBody Note n,Authentication a){service.note(n.party(),n.direction(),n.memo(),accounting.user(a.getName()));}
 @GetMapping("/purchase-invoices/{id}/cash-plan") public Object purchasePlans(@PathVariable long id,@RequestParam(defaultValue="") String search){return service.purchasePlans(id,search);}
 @PutMapping("/purchase-invoices/{id}/cash-plan") public void purchasePlan(@PathVariable long id,@RequestBody PurchasePlanLink link,Authentication a){service.configurePurchase(id,link.planId(),link.previousId(),link.repeat(),link.adjust(),accounting.user(a.getName()));}
 @PostMapping("/purchase-invoices/{id}/cash-plan") public void createPurchasePlan(@PathVariable long id,@RequestBody CashPlanService.PlanInput input,Authentication a){service.createPurchasePlan(id,input,accounting.user(a.getName()),cash);}
 public record PurchaseLink(Long bankId,Long previousId){}
 @GetMapping("/{id}/purchase-bank") public Object purchaseBanks(@PathVariable long id){return service.purchaseCandidates(id);}
 @PutMapping("/{id}/purchase-bank") public void purchaseBank(@PathVariable long id,@RequestBody PurchaseLink link,Authentication a){service.linkPurchase(id,link.bankId(),link.previousId(),accounting.user(a.getName()));}
 public record Version(int version){}
 @PostMapping("/{id}/cancel") public void cancel(@PathVariable long id,@RequestBody Version p,Authentication a){service.cancel(id,p.version(),accounting.user(a.getName()));}
}
