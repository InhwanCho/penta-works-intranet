package com.pentaworks.intranet.accounting;

import java.io.ByteArrayInputStream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class TaxTransmissionTest {
    @Test void rejectUnconfirmedRequestsBeforeAnyWork() {
        var service=mock(TaxInvoiceService.class);
        var controller=new TaxInvoiceController(service,null,null,null);
        var request=new TaxInvoiceController.TransmissionRequest(0,true,false);
        assertThrows(IllegalArgumentException.class,()->controller.issue(1,request,null));
        assertThrows(IllegalArgumentException.class,()->controller.transmit(1,request,null));
        var schedule=new TaxInvoiceController.ScheduleRequest(0,null,"09:00",true);
        assertThrows(IllegalArgumentException.class,()->controller.schedule(1,schedule,null));
        assertThrows(IllegalArgumentException.class,()->controller.resendEmail(1,
            new TaxInvoiceController.EmailRequest(0,"test@example.com",false),null));
        verifyNoInteractions(service);
    }

    @Test void emailUsesBarobillStringArrayAndEscapesXml() throws Exception {
        var client=mock(BarobillClient.class);
        when(client.environment()).thenReturn("test");
        when(client.taxCredentials()).thenReturn("credentials");
        when(client.contactId()).thenReturn("user");
        var response=DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(new ByteArrayInputStream("<result>1</result>".getBytes())).getDocumentElement();
        when(client.callXml(any(),eq("SendEmailEx"),eq("credentials<UserID>user</UserID><MgtKey>key</MgtKey><ToEmails><string>a&amp;b@example.com</string></ToEmails><MailTitle/>"),any())).thenReturn(response);
        assertEquals(1,new TaxInvoiceClient(client).resendEmail("key","a&b@example.com"));
    }

    @Test void checksTheApplicableCompanyOptionAndRejectsUnexpectedValues() throws Exception {
        var client=mock(BarobillClient.class);
        when(client.environment()).thenReturn("test");
        when(client.taxCredentials()).thenReturn("credentials");
        var factory=DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        String xml="<result><TaxationOption>1</TaxationOption><TaxExemptionOption>2</TaxExemptionOption></result>";
        var options=factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes())).getDocumentElement();
        when(client.callXml(any(),eq("GetNTSSendOption"),eq("credentials"),any())).thenReturn(options);
        var remote=new TaxInvoiceClient(client);
        remote.requireNextDay(1);
        remote.requireNextDay(2);
        assertThrows(IllegalArgumentException.class,()->remote.requireNextDay(3));
    }
}
