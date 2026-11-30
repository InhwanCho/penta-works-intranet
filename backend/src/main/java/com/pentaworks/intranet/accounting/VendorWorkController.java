package com.pentaworks.intranet.accounting;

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
                          @RequestParam(defaultValue = "") String state, @RequestParam(defaultValue = "1") int page) {
        return service.entries(ruleId, month, state, page);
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
