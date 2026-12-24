SET NAMES utf8mb4;
START TRANSACTION;
INSERT INTO mri_auctions (item_no, facility, region, manufacturer, model, vintage, deadline_kst, result_label, price_label, amount, events, modality, source_name, awarded_on, final_floor, bundled) VALUES
('2026-1000-059325', '국민건강보험공단 일산병원', '경기', 'Siemens Healthineers', 'SOMATOM Definition Flash 128CH Dual', '2010년 제조', '2026-11-11 10:00', '낙찰', '낙찰가', 30200000, '[{"date": "2026.11.12", "status": "낙찰", "note": "온비드 개찰 · 30,200,000원 · 유효 입찰 4건"}, {"date": "2026.11.03", "status": "공고", "note": "전신전산화단층촬영기 매각 · 최저 15,547,200원", "no": "202611-38475-00", "url": "https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=912107&pbctNo=10115646"}]', 'CT', '온비드', '2026-11-12', 15547200, 0);
INSERT INTO mri_attachments (notice_no, seq, filename, source_url, digest) VALUES
('202611-38475-00', 1, '붙임 1. 입찰공고서(CT).hwp', 'https://www.onbid.co.kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do?atchFileLstNo=17122262&atchSn=1&hashCrpsNo=KOBHFCGKPCBNFGBLMDAOPMKACPLIHCCCCKNMPIPNLJJCHGJPIGEMLDFGEINHGBNI', '24fa764e5c18584a10eaf8e1683cc1c98574c8458aa2a2c73d41fd2c84ed9c45');

INSERT INTO mri_auctions (item_no, facility, region, manufacturer, model, vintage, deadline_kst, result_label, price_label, amount, events, modality, source_name, awarded_on, final_floor, bundled) VALUES
('2026-1200-069906', '경기북부병무지청', '경기', 'Philips', '모델명 미확인', '2015년 취득', '2026-12-28 16:00', NULL, '최저입찰가', 47680000, '[{"date": "2026.12.18", "status": "공고", "note": "CT 1대 · 해체 상태로 작동 여부 미확인 · 개찰 12.29 10:00", "no": "202612-45497-00", "url": "https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=919114&pbctNo=10130751"}]', 'CT', '온비드', NULL, NULL, 0);
INSERT INTO mri_attachments (notice_no, seq, filename, source_url, digest) VALUES
('202612-45497-00', 1, '불용물품 매각 전자입찰공고(최종).pdf', 'https://www.onbid.co.kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do?atchFileLstNo=17148599&atchSn=4&hashCrpsNo=PMCCHNKCLJOBLLJBIGPHFKEJEMMEMAKNOHAABBDGJHHHKFPILJDIHPPIODHHOEBE', 'c8cefc692ac650f136edffdef21ce648463805cb89b81b1aad8f2ed456f423f0'),
('202612-45497-00', 2, '불용물품 매각 전자입찰공고(최종).hwpx', 'https://www.onbid.co.kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do?atchFileLstNo=17148599&atchSn=5&hashCrpsNo=PMCCHNKCLJOBLLJBIGPHFKEJEMMEMAKNOHAABBDGJHHHKFPILJDIHPPIODHHOEBE', 'b6cec68d3e27431414b3e7d52d7ae91fcbf90bcc5f207ce942c2e41e810c59c8'),
('202612-45497-00', 3, '불용물품 매각 전자입찰공고(최종).hwp', 'https://www.onbid.co.kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do?atchFileLstNo=17148599&atchSn=6&hashCrpsNo=PMCCHNKCLJOBLLJBIGPHFKEJEMMEMAKNOHAABBDGJHHHKFPILJDIHPPIODHHOEBE', 'bf65d157fb61e9c6ed5bcf285b96c5c12150025ea7bee582b8c63a37b0af1790');

INSERT INTO mri_auctions (item_no, facility, region, manufacturer, model, vintage, deadline_kst, result_label, price_label, amount, events, modality, source_name, awarded_on, final_floor, bundled) VALUES
('BD261000026', '연세암병원', '서울', 'GE Healthcare', 'Discovery 600', '2011년 5월 취득', '2026-11-06 15:00', NULL, '일괄 낙찰가', NULL, '[{"date": "2026.11.06", "status": "마감", "note": "낙찰 여부 및 금액 미확인"}, {"date": "2026.10.15", "status": "공고", "note": "PET-CT 2대 일괄 공고 중 2번 · 연세암병원 핵의학과 39호 · 2027년 1월 반출 예정", "no": "BD261000026", "url": "https://recruit.severance.healthcare/news/bid-notice2.do?id=f3395c45-75b2-477a-9be8-6976f170a505&mode=view"}]', 'PET-CT', '연세의료원', NULL, NULL, 1);
INSERT INTO mri_attachments (notice_no, seq, filename, source_url, digest) VALUES
('BD261000026', 1, '1. 매각 시방서.pdf', 'https://sevit.yuhs.ac/rest/api/download.do?id=008df7ef-a457-45f5-a821-29155ed20590-file', '20134edc10d49f95203156ec8506fe850100fc3e9cd8de3eea9267dd465394b8'),
('BD261000026', 2, '2. 매각물품 세부내역.pdf', 'https://sevit.yuhs.ac/rest/api/download.do?id=27f41e03-537b-400f-bb3f-9d759a268b09-file', 'cfc1fb5481ffc784eb39efc93c9f86ef60f978f40b380265989f33bfb3fb05e8'),
('BD261000026', 3, '3. 입찰 세부 유의사항.hwp', 'https://sevit.yuhs.ac/rest/api/download.do?id=2501c400-3bfe-49fe-9576-10d93f8a4774-file', '8a213d8da5b47c153d222d998274a58f73cbdcde2ef82e2ddeae1a4ccb64ad76'),
('BD261000026', 4, '4. 청렴계약 이행서약서.hwp', 'https://sevit.yuhs.ac/rest/api/download.do?id=0ec909c2-3455-4dca-a276-e0cc44954752-file', '165d0903a5390c25b69ec4d014a62cebebbb4336a1c1a5945efc65f04d5c73e4'),
('BD261000026', 5, '5. 부정당업자 입찰 참가자격 제한 지침.hwp', 'https://sevit.yuhs.ac/rest/api/download.do?id=51b29868-b7b1-4401-a097-9f154ccc674c-file', '828d67f3d7ebc94e3369c582b68e1e48fc32c99e25e28ec4e25b9207842f26e6');

UPDATE mri_auctions SET events=JSON_ARRAY_APPEND(events, '$', JSON_EXTRACT('{"date": "2026.10.15", "status": "공고", "note": "PET-CT 2대 일괄 공고 중 1번 · 세브란스병원 핵의학과 5호실 · 2009.04.01 취득", "no": "BD261000026", "url": "https://recruit.severance.healthcare/news/bid-notice2.do?id=f3395c45-75b2-477a-9be8-6976f170a505&mode=view"}', '$'))
WHERE item_no='BD261000049' AND JSON_SEARCH(events, 'one', 'BD261000026', NULL, '$[*].no') IS NULL;
INSERT INTO schema_migrations(version) VALUES ('069_imaging_sales');
COMMIT;
