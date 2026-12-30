package com.pentaworks.intranet.accounting;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PartyDirectoryTest {
    @Test void legalFormAndWhitespaceDoNotChangeIdentity() {
        assertEquals(PartyDirectory.key("주식회사 A B"), PartyDirectory.key("㈜ ab"));
        assertEquals("건승라이프", PartyDirectory.key(" (주) 건승 라이프"));
        assertNotEquals(PartyDirectory.key("건승수원센텀"), PartyDirectory.key("건승"));
    }
    @Test void approvedDepositorOnlyMatchesExactIncomingText() {
        var directory=new PartyDirectory(org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class));
        var party=new PartyDirectory.Party(1,"병원","");
        directory.depositors.put("홍길동",party);
        assertSame(party,directory.bankParty("홍길동",10,0));
        assertNull(directory.bankParty("홍길동",0,10));
        assertNull(directory.bankParty("홍길동급여",10,0));
        assertNull(directory.bankParty("홍 길동",10,0));
    }
    @Test void excludedPartyIncludesBranchSpellings() {
        assertTrue(PartyDirectory.excluded(" S 신경외과"));
        assertTrue(PartyDirectory.excluded("에스신경 의원"));
        assertFalse(PartyDirectory.excluded("연세고든병원"));
    }
}
