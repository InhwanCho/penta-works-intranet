# 사내 Ubuntu 서버 이전 준비

2026-12-28 운영 호스트에서 확인한 범위다. AWS 자원 생성과 데이터 이전은 수행하지 않았다. 실제 이전 직전에 컨테이너, 마운트, DNS, 배포 권한 및 예약 작업을 다시 조사한다.

## 현재 구성

Ubuntu 24.04, Docker Engine 및 Compose, 16GB RAM 환경이다. 관리자는 Tailscale을 통해 SSH로 접속한다. 사내 주소와 외부 DNS, 프록시, TLS, 방화벽 설정은 별도 인수 대상이다. 아래 포트는 호스트에서 관찰한 값이며 공인망에 그대로 열지 않는다.

| 구성 | 연결과 데이터 |
| --- | --- |
| office | pentaworks-intranet-frontend-1 (3300), pentaworks-intranet-backend-1 (8280), pentaworks-intranet-db (MariaDB 10.11, 3307). 모두 루프백에 바인딩한다. 내부 기본망 pentaworks-intranet_default 및 연동망 pentaworks-integration을 사용한다. |
| 사내 DB와 파일 | pentaworks_intranet_mariadb_data → /var/lib/mysql, database/init → /docker-entrypoint-initdb.d, pentaworks_intranet_uploads → /data/uploads. 매각 이력 JSON과 첨부 원문 URL, 해시 및 이미 보관된 BLOB은 DB 안에 있다. |
| MR.Eyes | pentaworks-prod 프런트와 백엔드 3100/8180, pentaworks 개발 3000/8080. pentaworks-prod_app 및 pentaworks_default. 회사 문서와 사진은 각각 운영 pentaworks-prod_company_documents, pentaworks-prod_workspace_photos 및 개발 pentaworks_company_documents, pentaworks_workspace_photos 볼륨이다. 호스트의 privacy-journal 디렉터리도 환경별로 보존한다. |
| 홈페이지 및 별도 DB | penta-works-homepage 운영 3200, 개발 3201. 별도 pentaworks-mri-db (MariaDB 10.11)는 homepage_mariadb_data를 사용한다. DB별 스키마와 실제 연결 애플리케이션을 이전 시 다시 대조한다. |
| Jenkins | jenkins/jenkins:lts, 1800 → 8080, 에이전트 50000. jenkins_home → /var/jenkins_home에 작업, 플러그인, 암호화 키, Credentials, 호스트 신뢰 설정이 있다. 백업 전체를 암호화하고 읽기 권한을 제한한다. |
| 배포 | homepage-dev/prod, pentaworks-dev/prod, pentaworks-intranet, intranet-imaging-sales-tracker. intranet은 main 변경을 웹훅과 5분 주기 SCM 폴링으로 확인한다. 루트 Jenkinsfile이 SSH로 deploy/deploy.sh를 실행하고 일반 배포 시 백업, 빌드, SQL 마이그레이션과 헬스 체크를 한다. 별도 작업은 tracker/Jenkinsfile을 사용한다. |

서버의 ~/apps/pentaworks-intranet은 운영 체크아웃이다. ~/pentaworks-secrets 아래 intranet.env, imaging.env, 관련 서비스 설정과 백업 키를 보관한다. Jenkins의 SSH 별칭 intranet-tracker와 known_hosts, 기존 배포 스크립트 및 루트 Pipeline의 호스트와 경로, Compose의 외부 네트워크 및 볼륨 이름은 이전 전에 교체하거나 매개변수화한다. 문서나 저장소에는 인증 값을 넣지 않는다.

## 예약 작업과 백업

한국 시간 기준으로 호스트 cron에서 03시 20분 intranet DB 및 업로드 백업, 03시 40분과 04시 MR.Eyes 백업, 08시 17분 홈택스 동기화를 수행한다. Jenkins는 매일 08시에 영상장비 조사를 실행한다. 작업별 소유자, 마지막 실행과 성공 시각, 보존 정책, 오프사이트 사본과 복원 가능성을 전환 전에 확인한다. 별도 서버나 애플리케이션 내부의 예약 작업은 이 목록으로 검증되지 않는다.

- deploy/backup.sh가 ~/backups/pentaworks-intranet에 생성하는 database-*.sql.gz와 uploads-*.tar.gz를 쌍으로 보관한다. 기존 스크립트가 다른 프로젝트나 Jenkins까지 백업하지는 않는다.
- 별도 DB의 전체 논리 덤프, 프로시저, 트리거, 이벤트, 사용자 권한, 위 표의 문서·사진·저널·Jenkins 상태, 호스트 설정, 프록시 및 cron도 별도 백업한다. 실행 중인 MariaDB 데이터 디렉터리를 그대로 복사하지 않는다.
- 영상장비 수집 캐시는 재생성할 수 있다. [매각 추적 운영 절차](mri-tracking-operation.md)의 모의 실행과 DB 검증을 따른다.

## 전환 순서

1. 복구 목표를 정하고 암호화 백업을 격리 환경에 복원한다. 소스 리비전과 컨테이너 이미지, MariaDB 문자셋, SQL 모드, 타임존, 최대 패킷 크기, 디스크 용량, 데이터 건수 및 해시를 기록한다.
2. EC2 사설망, 보안 그룹, EBS 암호화, 관리용 Tailscale 또는 SSM과 HTTPS 진입점을 준비한다. DB와 Jenkins 관리 포트를 공인망에 개방하지 않는다. DNS TTL을 낮추고 발신 IP 허용 목록을 확인한다.
3. 우선 같은 Compose와 MariaDB 10.11로 복원한다. RDS 전환 시 버전, TLS, 권한 및 DEFINER 호환성을 시험한다. mariadb-dump의 single-transaction 및 hex-blob 옵션을 사용하고 빈 DB로 복원한 뒤 기존 schema_migrations를 비교한다. 회의록, 연구비, 회계, 매각 데이터를 포함해 누락을 확인한다.
4. EBS 볼륨에 파일을 소유권과 함께 복원한다. S3 전환 시 파일 읽기·쓰기 어댑터와 접근 제어, 버전 관리, 체크섬 검증을 먼저 구현한다. 파일 경로 변경만으로는 S3로 이전되지 않는다.
5. Secrets Manager와 IAM으로 권한을 분리한다. 수집기에는 DB 비밀을 넣지 않는다. ECS로 이전하면 별도 DB 작업과 수집 작업 간 전달을 암호화하고 호스트 flock을 분산 잠금으로 대체한다. CloudWatch에 실행 요약, 오류 및 보존 기한을 설정한다.
6. 신규 Jenkins의 트리거, Git 웹훅과 cron은 꺼 둔다. 기존 Jenkins와 호스트 cron을 중지하고 진행 중인 작업이 끝난 뒤 쓰기를 동결한다. 최종 덤프와 파일 증분을 복원한다. 서로 다른 DB 사이에서는 GET_LOCK이 중복 실행을 막지 못한다.
7. 신규 환경에서 아래 검증을 마친 후 DNS와 연동 대상을 바꾼다. 구 서버의 작업 권한을 회수하고 한쪽에서만 예약을 켠다. Jenkins를 대체할 경우 EventBridge Scheduler의 Asia/Seoul 08시 일정과 재시도 정책을 검증한다.

## 전환 검증과 롤백

- [ ] 로그인, 권한별 메뉴, 파일 업로드·다운로드, API 상태, MR.Eyes 연동, 홈페이지, TLS와 내부 관리 경로를 확인한다.
- [ ] DB별 행 수와 주요 금액, 장비별 이력, 첨부 SHA256 및 BLOB, 파일 목록과 해시를 대조한다.
- [ ] 매각 모의 실행 후 승인된 반영을 반복해 중복 0건을 확인한다. 백업과 복원, 홈택스 중복 방지, 로그 및 알림을 확인한다.
- [ ] 장애 시 신규 스케줄과 쓰기를 먼저 멈춘다. 전환 후 쓰기가 있다면 변경분을 별도 보전하고 구 서버와 대조·복원한 뒤 트래픽을 되돌린다. 정합성을 확인하기 전에는 두 환경의 쓰기를 동시에 열지 않는다. 구 서버만 재개한 후 검증과 장애 기록을 남긴다.

## 매각 조사 상태 이전

072_imaging_tracker가 추가한 imaging_tracker_state 한 행에는 재시도 구간과 마지막 실행 요약이 있다. 장비·첨부와 동일 시점에 복원하고 신규 환경의 작업 전용 계정에 이 테이블의 SELECT, INSERT, UPDATE를 부여한다. 요약만 사내 API로 노출한다. 구 환경의 실행을 끄고 첫 모의 실행 후 수집 기간과 재시도 건수를 확인한다.

서버 전환 시 ~/.local/state/imaging-tracker/yonsei의 공개 근거 파일도 권한을 제한해 백업·복원한다. 누적 한도는 512MiB다. 별도 브라우저 이미지 빌드와 외부 공식 사이트 연결을 확인한다. 나라장터 API를 추가로 사용하는 환경에서는 G2B_ENV의 키 파일만 별도 비밀 저장소로 옮긴다. 모의 실행에서 첫 조사와 매월 1일은 3개월, 일요일은 1개월, 평상시는 최근 3일과 실패 구간을 확인한다.

연구 과제 이전 시 073_project_topics를 적용한다. 과제명과 같은 주제가 신규 기록의 연결 기준이며 기존 주제 ID는 이전 링크와 연구노트·지출의 참조를 위해 유지한다.

### 074_party_links
배포 전 DB와 업로드를 백업한다. deploy/deploy.sh에서 074_party_links.sql을 실행한 뒤 schema_migrations와 accounting_party_aliases를 확인한다. CP 번호는 accounting_counterparties.id를 그대로 사용하므로 이관 시 기존 ID를 유지한다. accounting_party_terms와 accounting_link_events도 함께 이관한다.

2026년 11월까지는 기존 원장, 12월부터는 계산서와 실제 정산 기록을 사용한다. 첫 실행은 서버 기동 75초 후, 이후 5분 간격이다. 이중 실행을 막기 위해 이전 서버의 스케줄러를 중지하고 전환한다. 연결 확인에서 보류 사유와 이력, 해제를 확인한다. 해제한 문서는 자동 재연결하지 않는다. 장애 시 스케줄러를 먼저 정지하고 변경 이력과 백업을 대조한다. 단순 코드 롤백은 이미 반영한 정산을 취소하지 않는다.

### 075_depositors
accounting_party_aliases의 DEPOSITOR는 사용자가 확인한 입금자명이다. 입금 적요가 정확히 일치할 때만 사용하며 출금에는 적용하지 않는다. 이전 버전은 이 역할을 양방향으로 해석하므로 롤백 전 DEPOSITOR를 백업하고 HINT로 전환한다.

### 076_ledger_exclusions
기존 원장에 exclusion_reason을 추가한다. 오류입금과 반환처럼 매출·수금에서 제외하는 행은 원본 금액과 날짜를 보관하고 사유를 기재한다. 재이관 시 제외 사유도 함께 복원한다. 기존 버전으로 되돌리면 제외된 원장 행이 다시 집계된다.

### 077_financing
차입금·가수금은 accounting_financing.bank_id와 은행 원본을 일대일로 이관한다. accounting_financing_opening은 2026년 1월 1일 기준이다. 미입력은 잔액 미확정이고 0원 입력과 구분한다. 은행 적요와 계획은 추천 근거이며 원리금 배분은 확인 후 저장한다. managed가 참이면 연결 해제 시 이전 은행 분류와 메모를 복원한다. 기존 집행 계획은 그대로 유지한다. 이관 시 은행 ID, 계획 배분, 감사 로그를 보존한다.

### 078_equipment
매입 증빙의 tax_type(1 과세, 2 영세율, 3 면세), deduction_reviewed, original_purchase_id와 원본 원장 ID를 보존한다. 전환일 이전 잔액은 기존 원장으로, 세액은 승인 증빙으로 한 번씩 계산한다. accounting_equipment와 accounting_equipment_links를 함께 이관하고 OUT은 매입 원장 ID, IN은 매출 계산서 ID로 대조한다. 과거 버전으로 복귀할 때에는 수집 스크립트도 함께 복귀하고 증빙 연결과 감사 기록을 보존한다.

### 079_research_statement
research_statement_rules는 연구비별 카드사, 허용 가맹점 별칭(쉼표 구분), USD 대조액, 외화 누락 허용 및 수동 해제 상태를 보관한다. 연구비 ID와 함께 이관한다. 신규 청구액이 들어온 명세서에서 같은 구매일의 미연결 작성 중 연구비와 상호 일대일인 결제만 연결한다. 수동 해제하면 자동 재연결을 중단한다. 업로드 취소는 해당 연구비에서 카드 연결을 먼저 해제한다.
