package com.pentaworks.intranet.content;

import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/mri-auctions")
public class MriAuctionController {
    private final JdbcTemplate jdbc;

    public MriAuctionController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping
    public Map<String, Object> list() {
        return Map.of("items", jdbc.queryForList("""
            SELECT item_no AS id, facility AS name, region, manufacturer AS brand, model, vintage,
                   DATE_FORMAT(deadline_kst,'%Y-%m-%dT%H:%i:00+09:00') AS deadline,
                   result_label AS result, price_label AS priceLabel, amount, CAST(events AS CHAR) AS history
            FROM mri_auctions ORDER BY deadline_kst DESC
            """), "files", jdbc.queryForList("""
            SELECT notice_no AS notice, seq, filename, source_url AS source, content IS NOT NULL AS archived
            FROM mri_attachments ORDER BY notice_no, seq
            """));
    }

    @GetMapping("/{notice}/{seq}")
    public ResponseEntity<byte[]> download(@PathVariable String notice, @PathVariable int seq) {
        return jdbc.query("""
            SELECT filename, content FROM mri_attachments
            WHERE notice_no=? AND seq=? AND content IS NOT NULL
            """, (rs, n) -> ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                    .filename(rs.getString(1), StandardCharsets.UTF_8).build().toString())
                .body(rs.getBytes(2)), notice, seq)
            .stream().findFirst().orElseGet(() -> ResponseEntity.notFound().build());
    }
}
