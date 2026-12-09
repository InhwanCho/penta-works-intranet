package com.pentaworks.intranet.accounting;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.Charset;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.*;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;

/** IBK paper statement. The high byte of Korean glyphs is stored in the SBG font name. */
final class IbkStatement extends PDFTextStripper {
    private static final Charset KOREAN = Charset.forName("MS949");
    private static final Pattern FONT = Pattern.compile(".*SBG([ABC][0-9A-F])");
    private static final Pattern ROW = Pattern.compile("^(\\d{2})/(\\d{2})\\s+([A-Z]\\d{5})\\s+\\|(.*)$");
    private float lastX, lastY;
    IbkStatement() { setSortByPosition(true); }

    @Override protected void writeString(String text, List<TextPosition> glyphs) throws IOException {
        for (var glyph : glyphs) {
            if (Math.abs(glyph.getYDirAdj() - lastY) < 2 && glyph.getXDirAdj() - lastX > 8) writeString("|");
            lastX = glyph.getXDirAdj() + glyph.getWidthDirAdj();
            lastY = glyph.getYDirAdj();
            var font = FONT.matcher(glyph.getFont().getName());
            var codes = glyph.getCharacterCodes();
            if (codes.length == 1 && font.matches()) {
                writeString(new String(new byte[]{(byte)Integer.parseInt(font.group(1),16), (byte)codes[0]}, KOREAN));
            } else writeString(glyph.getUnicode());
        }
    }
    private static Matcher required(String regex, String text) {
        var m = Pattern.compile(regex, Pattern.MULTILINE).matcher(text);
        if (!m.find()) throw invalid();
        return m;
    }
    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("IBK 명세서의 거래내역, 결제정보 또는 청구 합계를 확인해주세요.");
    }
    private static String companyName(String value) {
        return value.replace("주식회사","").replace("(주)","").replace("㈜","").replaceAll("\\s+","");
    }
    static BcStatement.Part read(PDDocument pdf, byte[] bytes, String company) throws IOException {
        var decoder = new IbkStatement();
        String text = decoder.getText(pdf);
        var header = required("^(\\d{10,12})\\s*\\|?\\s*-\\s*(\\d{12})\\s+\\|기업은행\\s+\\|(\\*+\\d{3,4})$", text);
        var dates = required("^(\\d{1,2})월(\\d{1,2})일\\s+\\|(\\d{1,2})월(\\d{1,2})일\\([가-힣]+\\)\\R([^\\r\\n]+)",text);
        if (company == null || company.isBlank() || !companyName(company).equals(companyName(dates.group(5)))) throw invalid();
        int year = Integer.parseInt(required("\\((\\d{4})년\\d{1,2}월\\d{1,2}일 기준\\)",text).group(1));
        LocalDate nominal = LocalDate.of(year,Integer.parseInt(dates.group(1)),Integer.parseInt(dates.group(2)));
        LocalDate debit = KoreanBusinessCalendar.onOrAfter(nominal);
        if (debit.getMonthValue()!=Integer.parseInt(dates.group(3)) || debit.getDayOfMonth()!=Integer.parseInt(dates.group(4))) throw invalid();
        BigDecimal bill = CardExcelParser.money(required("^사업장 총한도[^\\r\\n]*\\R([\\d,]+)\\R영업점",text).group(1),false);
        var rows = new ArrayList<CardExcelParser.CardRow>();
        var occurrences = new HashMap<String,Integer>();
        for (String line : text.lines().toList()) {
            if (!line.matches("^\\d{2}/\\d{2}\\s.*")) continue;
            var row = ROW.matcher(line);
            if (!row.matches()) throw invalid();
            String[] cells = row.group(4).split("\\s*\\|\\s*");
            String merchant = cells[0].strip();
            if (merchant.equals("할부가격(할부원금+수수료총금액)") && cells.length==2) continue;
            boolean installment = cells.length>=8;
            int usedIndex = cells.length - (installment ? 7 : 4);
            if (usedIndex < 1 || usedIndex > 2) throw invalid();
            BigDecimal used = CardExcelParser.money(cells[usedIndex],false);
            int principalIndex = usedIndex + (installment ? 3 : 1);
            BigDecimal charged = CardExcelParser.money(cells[principalIndex],false).add(CardExcelParser.money(cells[principalIndex+1],false));
            var usedDate = LocalDate.of(year,Integer.parseInt(row.group(1)),Integer.parseInt(row.group(2)));
            if (usedDate.isAfter(nominal)) usedDate = usedDate.minusYears(1);
            String card = row.group(3);
            String key = String.join("|","IBK",nominal.toString(),header.group(2),card,usedDate.toString(),merchant,charged.toPlainString());
            var fields = Map.<String,Object>of("approval_date",usedDate,"time_precision","DAY","event_type","SNAPSHOT",
                "merchant_name",merchant,"currency","KRW","approval_status",charged.signum()<0?"청구취소":"청구",
                "approval_cancel_amount",BigDecimal.ZERO,"billed_amount",charged,"statement_principal",used);
            rows.add(new CardExcelParser.CardRow("BC",card,CardExcelParser.sha((key+"|"+occurrences.merge(key,1,Integer::sum)).getBytes(java.nio.charset.StandardCharsets.UTF_8)),
                header.group(2).substring(8),rows.size()+1,fields,Map.of()));
        }
        if (rows.isEmpty() || rows.stream().map(CardExcelParser.CardRow::net).reduce(BigDecimal.ZERO,BigDecimal::add).compareTo(bill)!=0) throw invalid();
        return new BcStatement.Part(header.group(2).substring(8),header.group(3),debit,bill,List.copyOf(rows),CardExcelParser.sha(bytes),nominal);
    }
}
