package com.pentaworks.intranet.accounting;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class HanaCardResolutionTest {
    @Test void missingCardsAreMaskedAndAmbiguousCardsStayBlocked(){
        var existing=List.of("1234********2987","1111********3938","2222********3938");
        assertEquals("************6170",HanaStatement.resolve(existing,"6170"));
        assertEquals(existing.get(0),HanaStatement.resolve(existing,"2987"));
        assertThrows(IllegalArgumentException.class,()->HanaStatement.resolve(existing,"3938"));
    }
}
