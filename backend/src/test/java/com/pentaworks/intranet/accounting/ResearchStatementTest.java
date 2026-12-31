package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.pentaworks.intranet.accounting.ResearchStatement.*;

class ResearchStatementTest {
    final ObjectMapper mapper=new ObjectMapper();
    final Expense order=new Expense(1,"2026-12-28","타오바오",0,"[{\"amount\":0}]",true,"USD 75.67",null,null,null,false);
    Card card(String raw){
        return new Card(8,"2026-12-28","WORLD.TAOBAO.COM",112000,"HANA",null,null,raw,true);
    }
    @Test void foreignEvidenceAndAmbiguity(){
        var good=card("{\"미화금액\":\"75.67\"}");
        assertTrue(matches(order,good,mapper));
        assertFalse(matches(order,card("{\"미화금액\":\"75.68\"}"),mapper));
        assertFalse(matches(order,card("{}"),mapper));
        assertTrue(select(List.of(order,order),List.of(good),Set.of(8L),mapper).isEmpty());
        assertTrue(select(List.of(order),List.of(good),Set.of(),mapper).isEmpty());
        var known=new Expense(1,order.day(),order.vendor(),0,order.items(),true,"",null,null,new BigDecimal("75.67"),true);
        assertFalse(matches(known,card("{\"미화금액\":\"76\"}"),mapper));
        assertTrue(matches(known,card("{}"),mapper));
    }
}
