package com.pentaworks.intranet.accounting;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class VendorWorkService {
    // Keep the SQL listing and Java review suggestion on the same date formats.
    private static final String DATE_SUFFIX = "^(20[0-9]{6}|[0-9]{6}|[0-9]{1,2}[/／][0-9]{1,2})$";
    private static final Pattern SUFFIX = Pattern.compile(DATE_SUFFIX);
    private static final Pattern TRAILING_DATE = Pattern.compile("(?:^|[^0-9])" + DATE_SUFFIX.substring(1));
    private static final Pattern SAVED_DATE = Pattern.compile("^작업·배송일 ([0-9]{4}-[0-9]{2}-[0-9]{2}) · ");
    private final JdbcTemplate jdbc;

    public VendorWorkService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Rule(long id, String vendorName, String memoPrefix, boolean active, int version) {}
    public record RuleInput(String vendorName, String memoPrefix, boolean active, int version) {}
    public record Entry(long id, long ruleId, boolean ruleActive, String vendorName, String description, String paidAt, String account,
                        BigDecimal amount, LocalDate workDate, boolean suggested, String status, String note) {}

    public List<Rule> rules() {
        return jdbc.query("""
            SELECT id, vendor_name, memo_prefix, active, version
            FROM accounting_vendor_work_rules ORDER BY active DESC, vendor_name, id
            """, (rs, n) -> new Rule(rs.getLong("id"), rs.getString("vendor_name"), rs.getString("memo_prefix"),
                                      rs.getBoolean("active"), rs.getInt("version")));
    }

    public void save(Long id, RuleInput input) {
        String name = input.vendorName() == null ? "" : input.vendorName().strip();
        String prefix = compact(input.memoPrefix());
        if (name.isEmpty() || name.length() > 100 || prefix.isEmpty() || prefix.length() > 100) {
            throw new IllegalArgumentException("업체명과 은행 적요 이름을 각각 100자 이내로 입력해주세요.");
        }

        if (id == null) {
            jdbc.update("INSERT INTO accounting_vendor_work_rules(vendor_name, memo_prefix, active) VALUES(?,?,?)",
                name, prefix, input.active());
        } else {
            int changed = jdbc.update("""
                UPDATE accounting_vendor_work_rules SET vendor_name=?, memo_prefix=?, active=?, version=version+1
                WHERE id=? AND version=?
                """, name, prefix, input.active(), id, input.version());
            if (changed == 0) throw new IllegalArgumentException("다른 변경이 저장되었습니다. 새로고침 후 다시 시도해주세요.");
        }
    }

    public record Suggestion(LocalDate workDate, String note) {}

    private static boolean geonseung(String vendor, String memo) {
        return "건승라이프".equals(vendor) && memo.startsWith("건승");
    }

    static LocalDate workDate(String vendor, String prefix, String memo, LocalDate paidDate) {
        if (geonseung(vendor, memo)) {
            var match = TRAILING_DATE.matcher(memo);
            return match.find() ? suffixDate(match.group(1), paidDate) : null;
        }
        return suffixDate(memo.substring(prefix.length()), paidDate);
    }

    public Suggestion suggest(String description, LocalDate paidDate) {
        String memo = compact(description);
        var matchingRule = rules().stream()
            .filter(rule -> {
                if (geonseung(rule.vendorName(), memo)) return true;
                if (!memo.startsWith(rule.memoPrefix())) return false;
                String suffix = memo.substring(rule.memoPrefix().length());
                return suffix.isEmpty() || SUFFIX.matcher(suffix).matches();
            })
            .max(Comparator.comparingInt(rule -> geonseung(rule.vendorName(), memo) ? Integer.MAX_VALUE : rule.memoPrefix().length()));
        if (matchingRule.isEmpty() || !matchingRule.get().active()) return null;
        Rule rule = matchingRule.get();
        return new Suggestion(workDate(rule.vendorName(), rule.memoPrefix(), memo, paidDate), rule.vendorName() + " 작업·배송비");
    }

    public record Filters(List<Long> ruleIds, List<String> states, LocalDate workFrom, LocalDate workTo,
                          LocalDate paidFrom, LocalDate paidTo, String order) {}

    public Map<String, Object> entries(Long ruleId, String month, String state, int page, Filters filters) {
        if (!Set.of("", "pending", "reviewed", "linked").contains(state) || page < 1 || page > 100_000) {
            throw new IllegalArgumentException("조회 필터를 확인해주세요.");
        }
        if ((filters.states() != null && !Set.of("pending", "reviewed", "linked", "NONE").containsAll(filters.states()))
            || (filters.workFrom() != null && filters.workTo() != null && filters.workFrom().isAfter(filters.workTo()))
            || (filters.paidFrom() != null && filters.paidTo() != null && filters.paidFrom().isAfter(filters.paidTo()))
            || !Set.of("", "workAsc", "workDesc", "paidAsc", "paidDesc").contains(filters.order())) {
            throw new IllegalArgumentException("조회 필터를 확인해주세요.");
        }
        YearMonth workMonth;
        try { workMonth = month.isBlank() ? null : YearMonth.parse(month); }
        catch (DateTimeParseException error) { throw new IllegalArgumentException("작업월을 확인해주세요."); }

        var matched = jdbc.query("""
            SELECT t.id, r.id rule_id, r.vendor_name, r.memo_prefix, r.active rule_active, t.description, t.trans_at, a.alias,
                   t.withdraw_amount, t.review_note, t.reviewed_without_plan,
                   EXISTS(SELECT 1 FROM accounting_payment_allocations x
                          WHERE x.bank_transaction_id=t.id AND x.status='CONFIRMED') linked
            FROM accounting_bank_transactions t
            JOIN accounting_bank_accounts a ON a.id=t.bank_account_id
            JOIN accounting_vendor_work_rules r ON %s
            WHERE t.withdraw_amount>0 AND a.currency='KRW' AND COALESCE(t.classification,'')<>'INTERNAL_TRANSFER'
            ORDER BY (r.vendor_name='건승라이프' AND TRIM(t.description) LIKE '건승%') DESC, CHAR_LENGTH(r.memo_prefix) DESC
            """.formatted(memoMatchSql()), (rs, n) -> {
                String description = rs.getString("description");
                String note = rs.getString("review_note");
                boolean reviewed = rs.getBoolean("reviewed_without_plan");
                String status = reviewed ? "reviewed" : rs.getBoolean("linked") ? "linked" : "pending";
                LocalDate workDate = reviewed ? savedDate(note) : workDate(
                    rs.getString("vendor_name"), rs.getString("memo_prefix"), compact(description), rs.getDate("trans_at").toLocalDate());
                return new Entry(rs.getLong("id"), rs.getLong("rule_id"), rs.getBoolean("rule_active"), rs.getString("vendor_name"), description,
                    rs.getString("trans_at"), rs.getString("alias"), rs.getBigDecimal("withdraw_amount"),
                    workDate, !reviewed && workDate != null, status, note);
            });
        var byTransaction = new LinkedHashMap<Long, Entry>();
        matched.forEach(row -> byTransaction.putIfAbsent(row.id(), row));
        Comparator<Entry> paidDescending = Comparator.comparing(Entry::paidAt, Comparator.reverseOrder());
        Comparator<Entry> order = switch (filters.order()) {
            case "workAsc" -> Comparator.comparing(Entry::workDate, Comparator.nullsLast(Comparator.naturalOrder()));
            case "paidAsc" -> Comparator.comparing(Entry::paidAt);
            case "paidDesc" -> paidDescending;
            default -> Comparator.comparing(Entry::workDate, Comparator.nullsLast(Comparator.reverseOrder()));
        };
        var entries = byTransaction.values().stream()
            .filter(row -> filters.ruleIds() == null
                ? (ruleId == null ? row.ruleActive() : row.ruleId() == ruleId)
                : filters.ruleIds().contains(row.ruleId()))
            .filter(row -> filters.states() == null ? (state.isEmpty() || row.status().equals(state)) : filters.states().contains(row.status()))
            .filter(row -> workMonth == null || (row.workDate() != null && YearMonth.from(row.workDate()).equals(workMonth)))
            .filter(row -> inRange(row.workDate(), filters.workFrom(), filters.workTo()))
            .filter(row -> inRange(LocalDate.parse(row.paidAt().substring(0, 10)), filters.paidFrom(), filters.paidTo()))
            .sorted(order.thenComparing(paidDescending).thenComparing(Entry::id, Comparator.reverseOrder()))
            .toList();
        int offset = Math.min((page - 1) * 50, entries.size());
        return Map.of("rows", entries.subList(offset, Math.min(offset + 50, entries.size())), "total", entries.size());
    }

    static String memoMatchSql() {
        String compactMemo = "LOWER(REGEXP_REPLACE(COALESCE(t.description,''), '[[:space:]]+', ''))";
        String tail = "SUBSTRING(" + compactMemo + ", CHAR_LENGTH(r.memo_prefix)+1)";
        return "((r.vendor_name='건승라이프' AND LEFT("+compactMemo+",2)='건승') OR (BINARY LEFT("+compactMemo+", CHAR_LENGTH(r.memo_prefix))=BINARY r.memo_prefix"
            + " AND ("+tail+"='' OR "+tail+" REGEXP '"+DATE_SUFFIX+"')))";
    }

    private static boolean inRange(LocalDate date, LocalDate from, LocalDate to) {
        if (from == null && to == null) return true;
        return date != null && (from == null || !date.isBefore(from)) && (to == null || !date.isAfter(to));
    }

    static String compact(String value) {
        return value == null ? "" : value.replaceAll("(?U)\\s+", "").toLowerCase(Locale.ROOT);
    }

    static LocalDate suffixDate(String suffix, LocalDate paidDate) {
        if (!SUFFIX.matcher(suffix).matches()) return null;
        try {
            if (suffix.length() <= 5) {
                String[] parts = suffix.split("[/／]");
                int month = Integer.parseInt(parts[0]);
                int day = Integer.parseInt(parts[1]);
                boolean rollover = month > paidDate.getMonthValue()
                    || (month == paidDate.getMonthValue() && day > paidDate.getDayOfMonth());
                return LocalDate.of(paidDate.getYear() - (rollover ? 1 : 0), month, day);
            }
            return LocalDate.parse(suffix.length() == 6 ? "20" + suffix : suffix, DateTimeFormatter.BASIC_ISO_DATE);
        } catch (java.time.DateTimeException error) {
            return null;
        }
    }

    private static LocalDate savedDate(String note) {
        var match = SAVED_DATE.matcher(note == null ? "" : note);
        if (!match.find()) return null;
        try { return LocalDate.parse(match.group(1)); }
        catch (DateTimeParseException error) { return null; }
    }
}
