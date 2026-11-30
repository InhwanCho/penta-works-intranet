package com.pentaworks.intranet.accounting;

import java.time.LocalDate;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/accounting/vendor-work")
public class VendorWorkController {
    private final VendorWorkService service;

    public VendorWorkController(VendorWorkService service) {
        this.service = service;
    }

    @GetMapping
    public Object entries(@RequestParam(required = false) Long ruleId, @RequestParam(defaultValue = "") String month,
                          @RequestParam(defaultValue = "") String state, @RequestParam(defaultValue = "1") int page,
                          @RequestParam(required = false) List<Long> ruleIds, @RequestParam(required = false) List<String> states,
                          @RequestParam(required = false) LocalDate workFrom, @RequestParam(required = false) LocalDate workTo,
                          @RequestParam(required = false) LocalDate paidFrom, @RequestParam(required = false) LocalDate paidTo,
                          @RequestParam(defaultValue = "") String order) {
        return service.entries(ruleId, month, state, page,
            new VendorWorkService.Filters(ruleIds, states, workFrom, workTo, paidFrom, paidTo, order));
    }

    @GetMapping("/rules")
    public Object rules() {
        return service.rules();
    }

    @PostMapping("/rules")
    public void create(@RequestBody VendorWorkService.RuleInput input) {
        service.save(null, input);
    }

    @PutMapping("/rules/{id}")
    public void update(@PathVariable long id, @RequestBody VendorWorkService.RuleInput input) {
        service.save(id, input);
    }
}
