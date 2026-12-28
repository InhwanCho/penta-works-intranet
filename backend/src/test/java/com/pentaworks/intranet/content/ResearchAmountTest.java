package com.pentaworks.intranet.content;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ResearchAmountTest {
    @Test void pendingOnlyInUnlinkedDraft() {
        var rows=List.of(new ResearchWorkspace.Item("팬",10,0),new ResearchWorkspace.Item("선",1,500));
        assertEquals(0,ResearchWorkspace.expenseTotal(rows,"작성 중","검토 전",null));
        assertThrows(IllegalArgumentException.class,()->ResearchWorkspace.expenseTotal(rows,"청구 완료","검토 전",null));
        assertThrows(IllegalArgumentException.class,()->ResearchWorkspace.expenseTotal(rows,"작성 중","대상",null));
        assertThrows(IllegalArgumentException.class,()->ResearchWorkspace.expenseTotal(rows,"작성 중","검토 전",1L));
        assertEquals(500,ResearchWorkspace.expenseTotal(rows.subList(1,2),"청구 대기","검토 전",1L));
    }
}
