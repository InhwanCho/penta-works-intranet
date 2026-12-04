package com.pentaworks.intranet.accounting;
import java.io.StringReader;
import java.math.BigDecimal;
import java.util.*;
import javax.xml.parsers.DocumentBuilderFactory;
import org.xml.sax.InputSource;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class TaxInvoiceSourceTest {
    static org.w3c.dom.Element xml(String value) throws Exception {
        var f=DocumentBuilderFactory.newInstance();f.setNamespaceAware(true);
        return f.newDocumentBuilder().parse(new InputSource(new StringReader(value))).getDocumentElement();
    }
    static String invoiceXml(){return """
        <GetTaxInvoiceNKResult xmlns="http://ws.baroservice.com/">
          <InvoicerParty><CorpNum>123-45-67890</CorpNum><CorpName>원본 공급자</CorpName><CEOName>대표</CEOName><Addr>원본 주소</Addr><BizType>제조업</BizType><BizClass>장비</BizClass><ContactName>담당자</ContactName><Email>supplier@example.com</Email><TEL>02-123-4567</TEL><HP>010-1111-2222</HP><TaxRegID>0001</TaxRegID></InvoicerParty>
          <InvoiceeParty><CorpNum>6758700483</CorpNum><CorpName>펜타웍스</CorpName></InvoiceeParty>
          <WriteDate>20261110</WriteDate><TaxType>1</TaxType><PurposeType>2</PurposeType>
          <AmountTotal>1202859</AmountTotal><TaxTotal>120286</TaxTotal><TotalAmount>1323145</TotalAmount>
          <Remark1>원본 비고</Remark1><Remark2>추가 비고</Remark2>
          <TaxInvoiceTradeLineItems>
            <TaxInvoiceTradeLineItem><PurchaseExpiry>20261109</PurchaseExpiry><Name>전기요금</Name><Information>규격A</Information><ChargeableUnit></ChargeableUnit><UnitPrice></UnitPrice><Amount>1202800</Amount><Tax>120280</Tax><Description>첫 품목</Description></TaxInvoiceTradeLineItem>
            <TaxInvoiceTradeLineItem><PurchaseExpiry>20261110</PurchaseExpiry><Name>추가 요금</Name><ChargeableUnit>2.5</ChargeableUnit><UnitPrice>23.6</UnitPrice><Amount>59</Amount><Tax>6</Tax></TaxInvoiceTradeLineItem>
          </TaxInvoiceTradeLineItems>
        </GetTaxInvoiceNKResult>
        """;}
    static Map<String,Object> sample() throws Exception {return TaxInvoiceClient.originalDocument(xml(invoiceXml()));}
    @Test @SuppressWarnings("unchecked") void preservesAllPartiesLinesDatesAndExactTaxWithoutInventingMissingValues() throws Exception {
        var result=sample();var doc=(Map<String,Object>)result.get("document");var supplier=(Map<String,Object>)result.get("issuer");
        assertEquals("1234567890",supplier.get("corpNum"));assertEquals("원본 주소",supplier.get("addr"));
        assertEquals("02-123-4567",supplier.get("tel"));assertEquals("0001",supplier.get("taxRegId"));
        assertEquals("원본 비고 / 추가 비고",doc.get("remark"));
        var lines=(List<Map<String,Object>>)doc.get("items");assertEquals(2,lines.size());
        assertEquals("2026-11-09",lines.get(0).get("date"));assertEquals("",lines.get(0).get("quantity"));
        assertEquals("2.5",lines.get(1).get("quantity"));assertEquals("23.6",lines.get(1).get("unitPrice"));
        assertEquals(new BigDecimal("120286"),result.get("tax_amount"));
        TaxInvoiceSourceService.verify(result,true,"6758700483","2026-11-10",new BigDecimal("1323145"),new BigDecimal("120286"));
        TaxInvoiceSourceService.verify(result,false,"1234567890","2026-11-10",new BigDecimal("1323145"),new BigDecimal("120286"));
        assertThrows(BarobillClient.UpstreamException.class,()->TaxInvoiceSourceService.verify(result,false,"6758700483","2026-11-10",new BigDecimal("1323145"),new BigDecimal("120286")));
        assertThrows(BarobillClient.UpstreamException.class,()->TaxInvoiceSourceService.verify(result,true,"6758700483","2026-11-11",new BigDecimal("1323145"),new BigDecimal("120286")));
        assertThrows(BarobillClient.UpstreamException.class,()->TaxInvoiceSourceService.verify(result,true,"6758700483","2026-11-10",new BigDecimal("1323146"),new BigDecimal("120286")));
    }
    @Test void rejectsProviderErrorsAndMismatchedLineTotals() throws Exception {
        assertThrows(BarobillClient.UpstreamException.class,()->TaxInvoiceClient.originalDocument(xml("<Result>-50002</Result>")));
        assertThrows(BarobillClient.UpstreamException.class,()->TaxInvoiceClient.originalDocument(xml(invoiceXml().replace("<Tax>6</Tax>","<Tax>7</Tax>"))));
    }
    @Test @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="INVOICE_ORIGINAL_FIXTURES",matches=".+")
    void parsesReadOnlyOriginalResponsesForBothPurchasesAndSales() throws Exception {
        int count=0;
        try(var files=java.nio.file.Files.list(java.nio.file.Path.of(System.getenv("INVOICE_ORIGINAL_FIXTURES")))){
            for(var file:files.filter(p->p.toString().endsWith(".xml")).toList()){
                var result=TaxInvoiceClient.originalDocument(xml(java.nio.file.Files.readString(file)));
                assertNotNull(result.get("document"));assertNotNull(result.get("issuer"));count++;
            }
        }
        assertTrue(count>=2);
    }

}
