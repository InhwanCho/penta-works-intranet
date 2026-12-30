package com.pentaworks.intranet.accounting;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class FinancingControllerTest {
    @Test void amountsMustReconcile(){
        FinancingController.validate("ADVANCE","대표",50000000,0,50000000,true);
        FinancingController.validate("LOAN","은행",700,300,1000,false);
        assertThrows(IllegalArgumentException.class,()->FinancingController.validate("ADVANCE","대표",700,300,1000,true));
        assertThrows(IllegalArgumentException.class,()->FinancingController.validate("LOAN","은행",700,301,1000,false));
        assertThrows(IllegalArgumentException.class,()->FinancingController.validate("LOAN","은행",-1,1001,1000,false));
    }
}
