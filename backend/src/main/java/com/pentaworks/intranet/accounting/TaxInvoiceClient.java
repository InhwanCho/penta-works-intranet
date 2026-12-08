package com.pentaworks.intranet.accounting;

import java.net.URI;
import java.time.Duration;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.stereotype.Component;
import org.w3c.dom.Element;

@Component
public class TaxInvoiceClient {
    private final BarobillClient client;
    public TaxInvoiceClient(BarobillClient client){this.client=client;}
    public boolean ready(){return client.ready();}
    public String environment(){return client.environment();}
    public String corpNumber(){return client.corpNumber();}
    private URI endpoint(){return URI.create(client.environment().equals("test")?"https://testws.baroservice.com/TI.asmx":"https://ws.baroservice.com/TI.asmx");}
    public int issue(String key,TaxInvoiceDocument document,TaxInvoiceDocument.Party issuer){
        if(!issuer.corpNum().equals(corpNumber()))throw new IllegalArgumentException("공급자 사업자번호가 바로빌 연동 사업자와 다릅니다.");
        String payload=client.taxCredentials()+"<Invoice>"+invoiceXml(key,document,issuer,client.contactId())+"</Invoice><SendSMS>false</SendSMS><ForceIssue>false</ForceIssue><MailTitle></MailTitle>";
        Element result=client.callXml(endpoint(),"RegistAndIssueTaxInvoice",payload,Duration.ofSeconds(20));
        try{return Integer.parseInt(result.getTextContent().trim());}catch(NumberFormatException e){throw new BarobillClient.UpstreamException("발급 응답을 확인하지 못했습니다. 상태 조회가 필요합니다.");}
    }
    private int command(String method,String payload) {
        return Integer.parseInt(client.callXml(endpoint(),method,client.taxCredentials()+payload,Duration.ofSeconds(20)).getTextContent().trim());
    }
    public void requireNextDay(int taxType) {
        Element result=client.callXml(endpoint(),"GetNTSSendOption",client.taxCredentials(),Duration.ofSeconds(10));
        String option=BarobillClient.text(result,taxType==3?"TaxExemptionOption":"TaxationOption");
        if(!"1".equals(option)) throw new IllegalArgumentException("바로빌 익일 자동 전송 설정을 확인할 수 없어 발급을 중단했습니다. 회사의 국세청 전송 설정을 확인해주세요.");
    }
    public List<Map<String,String>> emailLog(String key) {
        Element result=client.callXml(endpoint(),"GetTaxInvoiceLog",client.taxCredentials()+tag("MgtKey",key),Duration.ofSeconds(15));
        var rows=new ArrayList<Map<String,String>>();
        for(var log:BarobillClient.children(result,"InvoiceLog")){
            String seq=BarobillClient.text(log,"Seq");
            if(seq.startsWith("-")) throw new BarobillClient.UpstreamException("바로빌 이력 조회 오류 ("+seq+")");
            String type=BarobillClient.text(log,"LogType");
            if(type.contains("메일")) rows.add(Map.of("seq",seq,"type",type,"date",BarobillClient.text(log,"LogDateTime"),"memo",BarobillClient.text(log,"Memo")));
        }
        rows.sort(Comparator.comparing((Map<String,String> row)->row.get("date")).reversed());
        return rows;
    }
    public int resendEmail(String key,String email) {
        return command("SendEmailEx",tag("UserID",client.contactId())+tag("MgtKey",key)
            +"<ToEmails>"+tag("string",email)+"</ToEmails><MailTitle/>");
    }
    public int sendToNts(String key) {
        return command("SendToNTS",tag("MgtKey",key));
    }
    public int cancel(String key) {
        return command("ProcTaxInvoice",tag("MgtKey",key)+tag("ProcType","ISSUE_CANCEL")+tag("Memo","공급자 발급취소"));
    }
    public int registerCorrection(String key,TaxInvoiceDocument doc,TaxInvoiceDocument.Party issuer,String original,int code,int sign) {
        return command("RegistModifyTaxInvoice","<Invoice>"+invoiceXml(key,doc,issuer,client.contactId(),code,sign)+"</Invoice>"+tag("OriginalNTSSendKey",original));
    }
    public int issueRegistered(String key) {
        return command("IssueTaxInvoiceEx",tag("MgtKey",key)+"<SendSMS>false</SendSMS><SMSMessage/><ForceIssue>false</ForceIssue><MailTitle/><BusinessLicenseYN>false</BusinessLicenseYN><BankBookYN>false</BankBookYN>");
    }
    public Map<String,Object> original(String approval){
        Element result=client.callXml(endpoint(),"GetTaxInvoiceNK",client.taxCredentials()+tag("NTSConfirmNum",approval),Duration.ofSeconds(20));
        return originalDocument(result);
    }
    static Map<String,Object> originalDocument(Element root){
        var supplier=BarobillClient.child(root,"InvoicerParty");
        var customer=BarobillClient.child(root,"InvoiceeParty");
        if(supplier==null || customer==null){
            String code=root.getTextContent().trim();
            throw new BarobillClient.UpstreamException("세금계산서 원본을 조회하지 못했습니다."+(code.matches("-[0-9]+")?" (바로빌 코드 "+code+")":""));
        }
        var lines=BarobillClient.child(root,"TaxInvoiceTradeLineItems");
        var items=new ArrayList<Map<String,Object>>();
        var amounts=new ArrayList<Map<String,Object>>();
        var supply=sourceMoney(root,"AmountTotal");var tax=sourceMoney(root,"TaxTotal");var total=sourceMoney(root,"TotalAmount");
        java.math.BigDecimal lineSupply=java.math.BigDecimal.ZERO,lineTax=java.math.BigDecimal.ZERO;
        if(lines!=null)for(var line:BarobillClient.children(lines,"TaxInvoiceTradeLineItem")){
            var item=new LinkedHashMap<String,Object>();
            item.put("date",sourceDate(BarobillClient.text(line,"PurchaseExpiry")));
            item.put("name",BarobillClient.text(line,"Name"));item.put("specification",BarobillClient.text(line,"Information"));
            item.put("quantity",BarobillClient.text(line,"ChargeableUnit"));item.put("unitPrice",BarobillClient.text(line,"UnitPrice"));
            item.put("note",BarobillClient.text(line,"Description"));items.add(item);
            var a=sourceMoney(line,"Amount");var t=sourceMoney(line,"Tax");
            lineSupply=lineSupply.add(a);lineTax=lineTax.add(t);amounts.add(Map.of("supply",a,"tax",t));
        }
        if(items.isEmpty() || lineSupply.compareTo(supply)!=0 || lineTax.compareTo(tax)!=0 || supply.add(tax).compareTo(total)!=0)
            throw new BarobillClient.UpstreamException("세금계산서 원본의 품목 합계가 총액과 일치하지 않습니다.");
        var doc=new LinkedHashMap<String,Object>();
        doc.put("writeDate",sourceDate(BarobillClient.text(root,"WriteDate")));
        doc.put("taxType",Integer.parseInt(BarobillClient.text(root,"TaxType")));doc.put("purposeType",Integer.parseInt(BarobillClient.text(root,"PurposeType")));
        doc.put("customer",sourceParty(customer));doc.put("items",items);
        doc.put("remark",String.join(" / ",List.of(BarobillClient.text(root,"Remark1"),BarobillClient.text(root,"Remark2"),BarobillClient.text(root,"Remark3")).stream().filter(v->!v.isBlank()).toList()));
        return Map.of("issuer",sourceParty(supplier),"document",doc,"historicalAmounts",amounts,
            "supply_amount",supply,"tax_amount",tax,"total_amount",total);
    }
    private static String sourceDate(String value){
        return value.isBlank()?"":java.time.LocalDate.parse(value,DateTimeFormatter.BASIC_ISO_DATE).toString();
    }
    private static java.math.BigDecimal sourceMoney(Element element,String name){
        String value=BarobillClient.text(element,name);
        return value.isBlank()?java.math.BigDecimal.ZERO:new java.math.BigDecimal(value.replace(",",""));
    }
    private static Map<String,Object> sourceParty(Element element){
        var party=new LinkedHashMap<String,Object>();
        String[][] fields={{"corpNum","CorpNum"},{"corpName","CorpName"},{"ceoName","CEOName"},{"addr","Addr"},
            {"bizType","BizType"},{"bizClass","BizClass"},{"contactName","ContactName"},{"email","Email"},{"tel","TEL"},{"hp","HP"},{"taxRegId","TaxRegID"}};
        for(var field:fields){String value=BarobillClient.text(element,field[1]);party.put(field[0],field[0].equals("corpNum")?value.replace("-",""):value);}
        return party;
    }
    public Map<String,String> state(String key){
        Element result=client.callXml(endpoint(),"GetTaxInvoiceStateEX",client.taxCredentials()+tag("MgtKey",key),Duration.ofSeconds(20));
        Map<String,String> state=new LinkedHashMap<>();
        for(String name:List.of("BarobillState","NTSSendState","NTSSendKey","NTSSendResult","IssueDT","IsOpened"))state.put(name,BarobillClient.text(result,name));
        if(!state.get("BarobillState").matches("[0-9]+"))throw new BarobillClient.UpstreamException("바로빌에서 상태를 확인하지 못했습니다. 관리번호로 확인해주세요.");
        return state;
    }
    public TaxInvoiceDocument.Party registeredIssuer(TaxInvoiceDocument.Party fallback){
        // Use issuer details from the most recent transmitted sales invoice; do not guess company details.
        var today=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        String params=client.taxCredentials()+tag("UserID",client.contactId())+"<TaxType>1</TaxType><DateType>1</DateType>"+tag("StartDate",today.minusDays(89).format(DateTimeFormatter.BASIC_ISO_DATE))+tag("EndDate",today.format(DateTimeFormatter.BASIC_ISO_DATE))+"<CountPerPage>100</CountPerPage><CurrentPage>1</CurrentPage>";
        var result=client.callXml(endpoint(),"GetPeriodTaxInvoiceSalesListEx",params,Duration.ofSeconds(20));
        if(!"1".equals(BarobillClient.text(result,"CurrentPage")))throw new IllegalArgumentException("바로빌 회사정보 조회에 실패했습니다.");
        var list=BarobillClient.child(result,"SimpleTaxInvoiceEx2List");
        if(list==null)return registeredContact(fallback);
        var latest=BarobillClient.children(list,"SimpleTaxInvoiceEx2").stream().filter(e->corpNumber().equals(BarobillClient.text(e,"InvoicerCorpNum"))).max(Comparator.comparing(e->BarobillClient.text(e,"IssueDT"))).orElse(null);
        if(latest==null)return registeredContact(fallback);
        var party=new TaxInvoiceDocument.Party(corpNumber(),BarobillClient.text(latest,"InvoicerCorpName"),BarobillClient.text(latest,"InvoicerCEOName"),BarobillClient.text(latest,"InvoicerAddr"),BarobillClient.text(latest,"InvoicerBizType"),BarobillClient.text(latest,"InvoicerBizClass"),BarobillClient.text(latest,"InvoicerContactName"),BarobillClient.text(latest,"InvoicerEmail"),"",BarobillClient.text(latest,"InvoicerTaxRegID"));
        if(!party.corpName().contains("펜타웍스")||!party.addr().contains("남동구"))throw new IllegalArgumentException("바로빌 정보가 남동구 소재 펜타웍스와 일치하지 않습니다. 공급자 정보를 확인해주세요.");
        return registeredContact(party);
    }
    private TaxInvoiceDocument.Party registeredContact(TaxInvoiceDocument.Party party){
        if(!party.corpNum().equals(corpNumber())||!party.corpName().contains("펜타웍스")||!party.addr().contains("남동구"))throw new IllegalArgumentException("공급자 기본정보와 바로빌 연동 사업자가 일치하지 않습니다.");
        Element result=client.callXml(endpoint(),"GetCorpMemberContacts",client.taxCredentials()+tag("CheckCorpNum",corpNumber()),Duration.ofSeconds(20));
        var contact=BarobillClient.children(result,"Contact").stream().filter(e->client.contactId().equals(BarobillClient.text(e,"ID"))).findFirst().orElseThrow(()->new IllegalArgumentException("바로빌 연동 계정의 담당자 정보를 찾지 못했습니다."));
        return new TaxInvoiceDocument.Party(party.corpNum(),party.corpName(),party.ceoName(),party.addr(),party.bizType(),party.bizClass(),BarobillClient.text(contact,"ContactName"),BarobillClient.text(contact,"Email"),BarobillClient.text(contact,"TEL"),party.taxRegId(),BarobillClient.text(contact,"HP"));
    }
    static String invoiceXml(String key,TaxInvoiceDocument d,TaxInvoiceDocument.Party issuer,String contactId){
        return invoiceXml(key,d,issuer,contactId,0,1);
    }
    static String invoiceXml(String key,TaxInvoiceDocument d,TaxInvoiceDocument.Party issuer,String contactId,int code,int sign){
        var multiplier=java.math.BigDecimal.valueOf(sign);
        var totals=d.validate(true);StringBuilder xml=new StringBuilder();
        xml.append("<InvoicerParty>").append(tag("ContactID",contactId)).append(tag("CorpNum",issuer.corpNum())).append(tag("MgtNum",key)).append(partyXml(issuer)).append("</InvoicerParty>");
        xml.append("<InvoiceeParty>").append(tag("CorpNum",d.customer().corpNum())).append(partyXml(d.customer())).append("</InvoiceeParty>");
        xml.append("<IssueDirection>1</IssueDirection>").append(tag("TaxInvoiceType",d.taxType()==3?2:1)).append(tag("TaxType",d.taxType())).append("<TaxCalcType>1</TaxCalcType>").append(tag("PurposeType",d.purposeType())).append(code==0?"":tag("ModifyCode",code)).append(tag("WriteDate",d.writeDate().format(DateTimeFormatter.BASIC_ISO_DATE))).append(tag("AmountTotal",totals.supply().multiply(multiplier).toPlainString())).append(tag("TaxTotal",totals.tax().multiply(multiplier).toPlainString())).append(tag("TotalAmount",totals.total().multiply(multiplier).toPlainString())).append(tag("Remark1",d.remark()));
        xml.append("<TaxInvoiceTradeLineItems>");
        for(var item:d.items())xml.append("<TaxInvoiceTradeLineItem>").append(tag("PurchaseExpiry",item.date().format(DateTimeFormatter.BASIC_ISO_DATE))).append(tag("Name",item.name())).append(tag("Information",item.specification())).append(tag("ChargeableUnit",item.quantity().multiply(multiplier).toPlainString())).append(tag("UnitPrice",item.netUnitPrice(d.taxType()).toPlainString())).append(tag("Amount",item.supply(d.taxType()).multiply(multiplier).toPlainString())).append(tag("Tax",item.tax(d.taxType()).multiply(multiplier).toPlainString())).append(tag("Description",item.note())).append("</TaxInvoiceTradeLineItem>");
        return xml.append("</TaxInvoiceTradeLineItems>").toString();
    }
    private static String partyXml(TaxInvoiceDocument.Party p){return tag("CorpName",p.corpName())+tag("TaxRegID",p.taxRegId())+tag("CEOName",p.ceoName())+tag("Addr",p.addr())+tag("BizClass",p.bizClass())+tag("BizType",p.bizType())+tag("ContactName",p.contactName())+tag("TEL",p.tel())+tag("HP",p.hp())+tag("Email",p.email());}
    private static String tag(String name,Object value){return "<"+name+">"+BarobillClient.escape(value==null?"":String.valueOf(value))+"</"+name+">";}
}
