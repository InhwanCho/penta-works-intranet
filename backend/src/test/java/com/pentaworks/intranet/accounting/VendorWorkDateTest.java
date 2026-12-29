package com.pentaworks.intranet.accounting;

import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class VendorWorkDateTest {
    private final VendorWorkService service = new VendorWorkService(null) {
        @Override public List<Rule> rules() {
            return List.of(new Rule(1,"무한로지스","무한로지스",true,0),
                           new Rule(2,"건승라이프","건승라이프",true,0),
                           new Rule(3,"엠티코리아","엠티코리아",true,0));
        }
    };

    @Test void workDates() {
        var paid = LocalDate.of(2026,12,28);
        for (String date : List.of("11／22","11 / 22","261122","20261122"))
            assertEquals(LocalDate.of(2026,11,22), service.suggest("무한로지스"+date,paid).workDate());
        assertEquals(LocalDate.of(2026,1,5), service.suggest("건승라이프1/5",paid).workDate());
        assertEquals(LocalDate.of(2025,12,31), service.suggest("엠티코리아12/31",paid.withDayOfYear(1)).workDate());
        assertEquals(paid, service.suggest("건승라이프12/28",paid).workDate());
        assertNull(service.suggest("건승라이프2/30",paid).workDate());
        assertNull(service.suggest("엠티코리아",paid).workDate());
        assertEquals("건승라이프 작업·배송비", service.suggest("건승수원센텀",paid).note());
        assertNull(service.suggest("건승수원센텀",paid).workDate());
        assertEquals(LocalDate.of(2026,11,22), service.suggest("건승수원센텀11／22",paid).workDate());
        assertEquals(LocalDate.of(2026,9,23), service.suggest("건승라이프20260923",paid).workDate());
        assertNull(service.suggest("건승",paid).workDate());
        assertNull(service.suggest("기타건승",paid));
        assertNull(service.suggest("무한로지스11/22기타",paid));
    }
}
