SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS accounting_party_aliases (
 alias_key VARCHAR(200) PRIMARY KEY, party_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_counterparties(id),
 label VARCHAR(200) NOT NULL, role ENUM('NAME','BANK','HINT') NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS accounting_party_terms (
 party_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_counterparties(id),
 direction ENUM('IN','OUT') NOT NULL, account_id BIGINT UNSIGNED NOT NULL REFERENCES accounting_bank_accounts(id),
 month_offset INT NOT NULL, due_day INT NOT NULL, adjust_amount BOOLEAN NOT NULL,
 PRIMARY KEY(party_id,direction)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS accounting_link_events (
 id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT, direction ENUM('IN','OUT') NOT NULL,
 document_id BIGINT UNSIGNED NOT NULL, plan_id BIGINT UNSIGNED NOT NULL,
 action VARCHAR(24) NOT NULL, allocation_id BIGINT UNSIGNED NULL, old_amount DECIMAL(18,2),
 actor BIGINT UNSIGNED NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
 reversed_at DATETIME, reversed_by BIGINT UNSIGNED,
 INDEX doc_events(direction,document_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
START TRANSACTION;
INSERT INTO accounting_counterparties(name,party_type)
SELECT n,'OTHER' FROM (
 SELECT DISTINCT TRIM(counterparty) n FROM accounting_original_ledger
 UNION SELECT '대구동물병원'
) names WHERE n NOT REGEXP '^[sS에스]+[ ]*신경|참잘함한방[(]수원 · 01152[)]' AND n<>''
 AND NOT EXISTS(SELECT 1 FROM accounting_counterparties p WHERE p.name=n);
INSERT IGNORE INTO accounting_party_aliases
SELECT LOWER(REGEXP_REPLACE(REPLACE(REPLACE(REPLACE(name,'주식회사',''),'(주)',''),'㈜',''),'[[:space:]]+','')),id,name,'NAME'
FROM accounting_counterparties ORDER BY id;
INSERT IGNORE INTO accounting_party_aliases
SELECT LOWER(REGEXP_REPLACE(label,'[[:space:]]+','')),p.id,label,kind FROM accounting_counterparties p JOIN (
 SELECT '백산의료재단' n,'백산의료재단(K마디)' label,'NAME' kind
 UNION SELECT '백산의료재단','의료법인백산의료재','BANK'
 UNION SELECT '으랏차정형외과의원','으랏차정형외과','NAME'
 UNION SELECT '의료법인삼환의료재단대천중앙병원','대천중앙병원','NAME'
 UNION SELECT '의료법인삼환의료재단대천중앙병원','의료법인삼환의료재','BANK'
 UNION SELECT '참잘함한방(수원)','참잘함한방(수원 · 01152)','NAME'
 UNION SELECT '(주)건승 라이프(인천 지점)','건승라이프','NAME'
 UNION SELECT '(주)건승 라이프(인천 지점)','건승','HINT'
 UNION SELECT '알에프솔루션','RF솔루션','NAME'
 UNION SELECT '주식회사 엠엔에이치(M＆H) 통합','엠앤에이치','NAME'
 UNION SELECT '으랏차정형외과의원','차종헌','HINT'
 UNION SELECT '참잘함한방(수원)','윤유석','HINT'
 UNION SELECT '더퍼스트병원','박재현','HINT'
 UNION SELECT '서울정병원','정선욱','HINT'
 UNION SELECT '대구동물병원','대구동물메디컬','HINT'
) a ON a.n=p.name;
UPDATE accounting_counterparties p JOIN (
 SELECT CASE WHEN customer_name='참잘함한방병원' THEN
 CASE WHEN JSON_VALUE(document_json,'$.customer.addr') LIKE '%수원시%' THEN '참잘함한방(수원)'
 WHEN JSON_VALUE(document_json,'$.customer.addr') LIKE '%강동구%' THEN '참잘함한방(강동)' END
 ELSE customer_name END party,MIN(customer_business_no) number_key
 FROM accounting_tax_invoices WHERE status='ISSUED' AND environment<>'test' AND deleted_at IS NULL
 GROUP BY party HAVING COUNT(DISTINCT customer_business_no)=1
) i ON i.party=p.name SET p.business_no=i.number_key WHERE p.business_no IS NULL;
-- Previously confirmed links disambiguate branches with the same printed name.
UPDATE accounting_counterparties p JOIN (
 SELECT c.counterparty_name,MIN(i.customer_business_no) business_no
 FROM accounting_cash_plans c JOIN accounting_tax_invoices i ON i.id=c.invoice_id
 WHERE i.status='ISSUED' AND i.nts_state='4' AND i.environment<>'test' AND i.deleted_at IS NULL
 GROUP BY c.counterparty_name HAVING COUNT(DISTINCT i.customer_business_no)=1
) h ON h.counterparty_name=p.name SET p.business_no=h.business_no WHERE p.business_no IS NULL;
INSERT IGNORE INTO schema_migrations(version) VALUES ('074_party_links');
COMMIT;
