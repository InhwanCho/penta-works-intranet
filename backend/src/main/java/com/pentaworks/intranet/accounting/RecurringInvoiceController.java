package com.pentaworks.intranet.accounting;

import java.time.LocalDate;
import java.time.YearMonth;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/tax-invoices/recurring")
public class RecurringInvoiceController {
    private final RecurringInvoiceService service;
    private final AccountingService accounting;

    public RecurringInvoiceController(RecurringInvoiceService service, AccountingService accounting) {
        this.service=service;
        this.accounting=accounting;
    }

    @GetMapping public Object list() { return service.list(); }

    @GetMapping("/calendar") public Object calendar() { return service.calendar(); }

    @GetMapping("/sources")
    public Object sources(@RequestParam YearMonth month) { return service.candidates(month.atDay(1)); }

    @PostMapping
    public void register(@RequestBody RecurringInvoiceService.Plan plan, Authentication auth) {
        service.register(plan,accounting.user(auth.getName()),LocalDate.now(RecurringInvoiceService.KOREA));
    }

    @PostMapping("/reschedule")
    public void reschedule(@RequestBody RecurringInvoiceService.BatchSchedule batch, Authentication auth) {
        service.rescheduleAll(batch,accounting.user(auth.getName()),LocalDate.now(RecurringInvoiceService.KOREA));
    }

    @PostMapping("/{id}")
    public void change(@PathVariable long id,@RequestBody RecurringInvoiceService.Action action, Authentication auth) {
        service.change(id,action,accounting.user(auth.getName()),LocalDate.now(RecurringInvoiceService.KOREA));
    }
}
