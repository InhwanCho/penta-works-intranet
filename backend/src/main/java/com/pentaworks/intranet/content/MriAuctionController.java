package com.pentaworks.intranet.content;

import java.io.IOException;
import java.net.URI;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.net.ssl.HttpsURLConnection;
import org.springframework.web.server.ResponseStatusException;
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

    @GetMapping("/status")
    public ResponseEntity<String> status() {
        String json = jdbc.query("SELECT CAST(summary AS CHAR) FROM imaging_tracker_state WHERE id=1",
            (rs, index) -> rs.getString(1)).stream().findFirst().orElse("{}");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .contentType(MediaType.APPLICATION_JSON).body(json);
    }

    @GetMapping
    public Map<String, Object> list() {
        return Map.of("items", jdbc.queryForList("""
            SELECT item_no AS id, facility AS name, region, model, vintage, modality, source_name AS sourceName,
                   CASE WHEN manufacturer IN ('Canon','Canon Medical','Canon Medical Systems','Toshiba','Toshiba Medical','Toshiba Medical Systems','캐논','도시바') THEN 'Canon (Toshiba)'
                        WHEN manufacturer IN ('GE','GE Healthcare','지이') THEN 'GE'
                        WHEN manufacturer IN ('Philips','Philips Healthcare','필립스') THEN 'Philips'
                        WHEN manufacturer IN ('Siemens','Siemens Healthineers','지멘스') THEN 'Siemens'
                        WHEN manufacturer='Canon (Toshiba)' THEN manufacturer END AS brand,
                   DATE_FORMAT(awarded_on,'%Y-%m-%d') AS awardedOn, final_floor AS finalFloor, bundled+0 AS bundled,
                   DATE_FORMAT(deadline_kst,'%Y-%m-%dT%H:%i:00+09:00') AS deadline,
                   result_label AS result, price_label AS priceLabel, amount, CAST(events AS CHAR) AS history
            FROM mri_auctions WHERE modality IN ('MRI','CT','PET-CT') HAVING brand IS NOT NULL ORDER BY deadline_kst DESC
            """), "files", jdbc.queryForList("""
            SELECT notice_no AS notice, seq, filename, source_url AS source, content IS NOT NULL AS archived
            FROM mri_attachments ORDER BY notice_no, seq
            """));
    }

    private record Source(String url, String digest, boolean archived) {}

    @PostMapping("/{notice}/{seq}/archive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void archive(@PathVariable String notice, @PathVariable int seq) {
        Source file = jdbc.query("""
            SELECT source_url, digest, content IS NOT NULL FROM mri_attachments
            WHERE notice_no=? AND seq=?
            """, (rs,n) -> new Source(rs.getString(1),rs.getString(2),rs.getBoolean(3)), notice,seq)
            .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (file.archived()) return;
        byte[] bytes = fetchOriginal(file.url(), file.digest());
        int changed = jdbc.update("""
            UPDATE mri_attachments SET content=?
            WHERE notice_no=? AND seq=? AND digest=? AND source_url=? AND content IS NULL
            """, bytes,notice,seq,file.digest(),file.url());
        if (changed == 0) throw new ResponseStatusException(HttpStatus.CONFLICT);
    }

    static byte[] fetchOriginal(String url, String digest) {
        if (!url.matches("https://www[.]onbid[.]co[.]kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile[.]do[?]atchFileLstNo=[0-9]+&atchSn=[0-9]+&hashCrpsNo=[A-Za-z0-9]+")
                && !url.matches("https://sevit[.]yuhs[.]ac/rest/api/download[.]do[?]id=[0-9a-f-]{36}-file")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        try {
            var connection = (HttpsURLConnection) URI.create(url).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(15000);
            try {
                if (connection.getResponseCode()!=200) throw new IOException("Download failed");
                try (var body = connection.getInputStream()) {
                    int max = 15 * 1024 * 1024;
                    byte[] bytes = body.readNBytes(max+1);
                    if (bytes.length == 0 || bytes.length > max ||
                            !HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)).equalsIgnoreCase(digest)) {
                        throw new IOException("Original file mismatch");
                    }
                    return bytes;
                }
            } finally {
                connection.disconnect();
            }
        } catch (IOException | NoSuchAlgorithmException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "원본 파일을 확인할 수 없습니다.", e);
        }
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
