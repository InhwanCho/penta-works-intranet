package com.pentaworks.intranet.accounting;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Approval numbers identify immutable documents; cache verified original contents, never ledger changes. */
@Service
public class TaxInvoiceSourceService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final TaxInvoiceClient client;
    public TaxInvoiceSourceService(JdbcTemplate jdbc,ObjectMapper mapper,TaxInvoiceClient client){this.jdbc=jdbc;this.mapper=mapper;this.client=client;}
    public Map<String,Object> purchase(Map<String,Object> row){
        return load(String.valueOf(row.get("purchase_approval")),true,String.valueOf(row.get("date")),
            new BigDecimal(row.get("amount").toString()),new BigDecimal(row.get("vat").toString()));
    }
    public Map<String,Object> sale(Map<String,Object> row){
        return load(String.valueOf(row.get("nts_key")),false,String.valueOf(row.get("write_date")),
            new BigDecimal(row.get("total_amount").toString()),new BigDecimal(row.get("tax_amount").toString()));
    }
    Map<String,Object> load(String approval,boolean purchase,String date,BigDecimal total,BigDecimal tax){
        String key=approval.replace("-","").toUpperCase(Locale.ROOT);
        if(!key.matches("[A-Z0-9]{24}"))throw new IllegalArgumentException("원본 조회에 필요한 국세청 승인번호가 없습니다.");
        if(!client.ready())throw new BarobillClient.UpstreamException("세금계산서 원본 조회 연결을 확인해주세요.");
        var cached=jdbc.queryForList("SELECT document_json FROM accounting_invoice_sources WHERE environment=? AND corp_num=? AND approval=?",client.environment(),client.corpNumber(),key);
        Map<String,Object> result;
        try {
            result=cached.isEmpty()?client.original(key):mapper.readValue(cached.get(0).get("document_json").toString(),new TypeReference<Map<String,Object>>(){});
            verify(result,purchase,client.corpNumber(),date,total,tax);
            if(cached.isEmpty())jdbc.update("INSERT IGNORE INTO accounting_invoice_sources(environment,corp_num,approval,document_json) VALUES(?,?,?,?)",client.environment(),client.corpNumber(),key,mapper.writeValueAsString(result));
        }catch(java.io.IOException e){throw new IllegalStateException("세금계산서 원본을 읽지 못했습니다.",e);}
        return result;
    }
    @SuppressWarnings("unchecked")
    static void verify(Map<String,Object> source,boolean purchase,String own,String date,BigDecimal total,BigDecimal tax){
        var document=(Map<String,Object>)source.get("document");
        var supplier=(Map<String,Object>)source.get("issuer");
        var customer=(Map<String,Object>)document.get("customer");
        var party=purchase?customer:supplier;
        if(!own.equals(String.valueOf(party.get("corpNum")))
            || !LocalDate.parse(date).equals(LocalDate.parse(String.valueOf(document.get("writeDate"))))
            || total.compareTo(new BigDecimal(source.get("total_amount").toString()))!=0
            || tax.compareTo(new BigDecimal(source.get("tax_amount").toString()))!=0)
            throw new BarobillClient.UpstreamException("원본의 사업자·작성일·금액이 저장된 계산서와 다릅니다. 원본을 확인해주세요.");
    }
}
