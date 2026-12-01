package com.pentaworks.intranet.accounting;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;

final class HistoricalSalesWorkbook {
    record Sale(String approval, LocalDate issued, LocalDate transmitted, TaxInvoiceDocument.Party issuer,
                TaxInvoiceDocument document, BigDecimal supply, BigDecimal tax, BigDecimal total,
                List<Map<String,BigDecimal>> itemAmounts) {}

    static List<Sale> read(InputStream input) {
        try (var workbook = new HSSFWorkbook(input)) {
            if (workbook.getNumberOfSheets() < 2) throw new IllegalArgumentException("홈택스 매출 목록과 품목 시트가 필요합니다.");
            var format = new DataFormatter(Locale.KOREA);
            var headers = workbook.getSheetAt(0);
            var lines = workbook.getSheetAt(1);
            if (!"승인번호".equals(cell(format, headers.getRow(5), 1))
                    || !"공급받는자사업자등록번호".equals(cell(format, headers.getRow(5), 9))
                    || !"품목순번".equals(cell(format, lines.getRow(4), 1)))
                throw new IllegalArgumentException("홈택스 매출 전자세금계산서 목록 XLS 양식을 선택해주세요.");
            var itemRows = new LinkedHashMap<String,List<Row>>();
            for (Row row : lines) {
                String key = cell(format,row,0);
                if (row.getRowNum() > 4 && !key.isBlank()) itemRows.computeIfAbsent(key, ignored -> new ArrayList<>()).add(row);
            }
            var sales = new ArrayList<Sale>();
            for (Row row : headers) {
                if (row.getRowNum() <= 5 || cell(format,row,1).isEmpty()) continue;
                if (!"인터넷발급".equals(cell(format,row,19))) continue;
                try {
                    if (!"일반".equals(cell(format,row,18)) || !"세금계산서".equals(cell(format,row,17)))
                        throw new IllegalArgumentException("일반 매출 세금계산서만 지원합니다.");
                    String approval = cell(format,row,1);
                    if (!approval.matches("[0-9A-Za-z]{8}-[0-9A-Za-z]{8}-[0-9A-Za-z]{8}"))
                        throw new IllegalArgumentException("국세청 승인번호를 확인해주세요.");
                    LocalDate written = LocalDate.parse(cell(format,row,0));
                    LocalDate issued = LocalDate.parse(cell(format,row,2));
                    LocalDate sent = LocalDate.parse(cell(format,row,3));
                    if (sent.isBefore(issued) || issued.isBefore(written) || sent.isAfter(LocalDate.now(java.time.ZoneId.of("Asia/Seoul"))))
                        throw new IllegalArgumentException("작성일, 발급일, 전송일을 확인해주세요.");
                    String businessNo = cell(format,row,9).replace("-","");
                    boolean personal = businessNo.matches("[0-9]{13}");
                    if (!personal && !TaxInvoiceDocument.validBusinessNo(businessNo))
                        throw new IllegalArgumentException("공급받는자 사업자번호를 확인해주세요.");
                    var customer = personal
                        ? new TaxInvoiceDocument.Party("","개인 고객","","","","","","","","")
                        : party(format,row,9,23);
                    var issuer = party(format,row,4,22);
                    if (customer.corpName().isBlank()) throw new IllegalArgumentException("공급받는자 상호를 확인해주세요.");
                    var items = new ArrayList<TaxInvoiceDocument.Item>();
                    var amounts = new ArrayList<Map<String,BigDecimal>>();
                    BigDecimal itemSupply=BigDecimal.ZERO, itemTax=BigDecimal.ZERO;
                    for (Row line : itemRows.getOrDefault(approval,List.of())) {
                        BigDecimal supply = money(format,line,9), tax=money(format,line,10);
                        items.add(new TaxInvoiceDocument.Item(LocalDate.parse(cell(format,line,4)),cell(format,line,5),cell(format,line,6),
                            decimal(format,line,7),decimal(format,line,8),cell(format,line,11)));
                        if (items.get(items.size()-1).name().isBlank()) throw new IllegalArgumentException("품목명을 확인해주세요.");
                        amounts.add(Map.of("supply",supply,"tax",tax));
                        itemSupply=itemSupply.add(supply);
                        itemTax=itemTax.add(tax);
                    }
                    BigDecimal supply=money(format,row,15), tax=money(format,row,16), total=money(format,row,14);
                    if (items.isEmpty() || items.size()>99 || supply.signum()<=0 || supply.add(tax).compareTo(total)!=0
                            || itemSupply.compareTo(supply)!=0 || itemTax.compareTo(tax)!=0)
                        throw new IllegalArgumentException("계산서 합계와 품목 합계를 확인해주세요.");
                    int purpose = switch (cell(format,row,21)) {
                        case "영수" -> 1;
                        case "청구" -> 2;
                        default -> throw new IllegalArgumentException("영수·청구 구분을 확인해주세요.");
                    };
                    var document = new TaxInvoiceDocument(written,1,purpose,customer,personal?"":cell(format,row,20),items);
                    sales.add(new Sale(approval,issued,sent,issuer,document,supply,tax,total,amounts));
                } catch (RuntimeException e) {
                    throw new IllegalArgumentException("매출 목록 " + (row.getRowNum()+1) + "행의 발급 정보, 품목과 금액을 확인해주세요.",e);
                }
            }
            if (sales.isEmpty() || sales.size()>500 || sales.stream().map(Sale::approval).distinct().count()!=sales.size())
                throw new IllegalArgumentException("인터넷발급 건을 중복 없이 1~500건으로 확인해주세요.");
            return sales;
        } catch (IOException e) {
            throw new IllegalArgumentException("홈택스 매출 XLS를 읽을 수 없습니다.",e);
        }
    }

    private static TaxInvoiceDocument.Party party(DataFormatter f, Row row, int start, int email) {
        return new TaxInvoiceDocument.Party(cell(f,row,start),cell(f,row,start+2),cell(f,row,start+3),
            cell(f,row,start+4),"","","",cell(f,row,email),"",cell(f,row,start+1));
    }
    private static String cell(DataFormatter f, Row row, int column) {
        return row==null?"":f.formatCellValue(row.getCell(column)).trim();
    }
    private static BigDecimal decimal(DataFormatter f, Row row, int column) {
        String text=cell(f,row,column).replace(",","");
        return text.isBlank()?null:new BigDecimal(text);
    }
    private static BigDecimal money(DataFormatter f, Row row, int column) {
        BigDecimal amount=decimal(f,row,column);
        if (amount==null || amount.signum()<0 || amount.stripTrailingZeros().scale()>0 || amount.precision()>14)
            throw new IllegalArgumentException("금액을 확인해주세요.");
        return amount;
    }
}
