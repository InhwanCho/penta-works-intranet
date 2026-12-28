# 국내 영상장비 매각 추적 운영

[사내 매각공고](https://office.pentaworks.net/mri-tracking)의 MRI, CT, PET-CT 공고와 공개 결과를 갱신한다. 웹 화면의 기본 필터는 조사에 영향을 주지 않는다. 기존 mri_auctions와 mri_attachments를 그대로 사용하며 스키마 변경은 없다.

## 실행 경로

[Jenkins 작업](https://ci.pentaworks.net/job/intranet-imaging-sales-tracker/) 이름은 `intranet-imaging-sales-tracker`다. 사내 로그인 후 Build with Parameters 메뉴에서 실행한다. 매일 한국 시간 08시 주말과 공휴일에도 두 옵션이 모두 꺼진 전체 반영 모드로 실행된다. Pipeline은 `tracker/Jenkinsfile`, SCM 작업 생성용 XML은 `tracker/job.xml`이다. 새로 설치할 때 XML로 작업을 생성한 뒤 첫 빌드를 실행해야 Pipeline의 파라미터와 TimerTrigger가 등록된다. 컨트롤러 SSH 설정에서 intranet-tracker 별칭에 대상 서버와 계정, 미리 검증한 호스트 키, 허용된 배포 키를 연결한다. 접속 계정의 ~/apps/pentaworks-intranet에 main을 배포한다.

- DRY_RUN을 켜면 DB 변경 없이 예상 변경과 현재 건수를 비교한다. 문서 분석 캐시는 갱신될 수 있다.
- TRACK_ONLY를 켜면 기존 온비드 물건, 부산의료원 검증 사례와 기존 연세 미결 상세만 확인한다. 신규 공고 전체를 조사하지 않는다.
- Jenkins 없이도 Docker와 flock, timeout이 있는 Linux에서 프로젝트 루트를 기준으로 실행할 수 있다.

```bash
bash tracker/run.sh --dry-run
bash tracker/run.sh --dry-run --tracked
bash tracker/run.sh --apply --tracked
bash tracker/run.sh --apply
docker build -t imaging-test tracker
docker run --rm --network none imaging-test python -m unittest -v
```

`run.sh`는 별도 이미지로 스냅샷 조회, 수집 및 분석, 비교와 저장을 순서대로 실행한다. 웹 컨테이너와 Compose를 호출하지 않는다. DB 단계에만 접속 설정을 주입한다. Docker 소켓과 호스트 디렉터리를 수집기에 마운트하지 않는다. 작업당 CPU 1개, 메모리 1GiB, 프로세스 48개, 임시 파일시스템 192MiB, 읽기 전용 루트와 비특권 사용자를 적용한다. 네트워크 일시 오류는 한 번 재시도한다. Jenkins 제한은 110분, 수집은 100분이다. 실행 시작 후 88분부터 다음 상세 조사를 중단하고 미처리 건을 표시한다.

| 설정 | 용도 |
| --- | --- |
| DB_ENV | 서버의 ~/pentaworks-secrets/imaging.env가 기본값이다. tracker/.env.example을 참고해 저장소 밖에 권한 600으로 관리한다. |
| DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD | DB 주소, 내부 포트(기본 3306), 스키마, 제한 계정, 비밀번호. 계정에는 장비 SELECT와 INSERT, 이력·기한·결과·가격 필드 UPDATE, 첨부 메타데이터 SELECT와 INSERT만 부여한다. |
| DB_NETWORK | 기본 pentaworks-intranet_default. 수집 단계는 일반 Docker 브리지를 사용한다. |
| TRACKER_STATE | 기본 ~/.local/state/imaging-tracker. 실행 잠금과 분석 결과 cache.json을 둔다. |
| TRACKER_IMAGE | 미리 만든 이미지 지정 시 빌드를 생략한다. 기본은 tracker/Dockerfile 및 requirements.txt로 로컬 빌드한다. |
| TZ, OMP_THREAD_LIMIT | 이미지에서 Asia/Seoul 및 OCR 단일 스레드로 지정한다. |

## 조사와 원문 검증

- `collect.py`가 한국 날짜로 달력상 3개월 전부터 오늘까지 온비드 통합검색의 진행물건, 진행공고, 공고결과, 입찰결과를 조회한다. 기존 물건번호는 날짜 제한 없이 별도 조회한다. 기기명, 모델과 일반 불용품·자산·연구장비 매각 표현을 조합해 검색한다. 기관과 제목으로 후보를 좁힌 뒤 공고 상세에서 공고번호를 검증하고 첨부를 연다. 검색어별 최대 100페이지다. 공개 [온비드 API](https://www.data.go.kr/data/15157254/openapi.do)와 [나라장터 API](https://www.data.go.kr/data/15129394/openapi.do)는 별도 인증키를 연결하지 않았다.
- `boards.py`에서 공식 목록 주소, 페이지 번호, 날짜와 상세 링크를 해석한다. 연세의료원은 세브란스 통합 목록을 POST로 읽고 DB에 보관된 두 미결 공고의 상세 및 sevit 파일을 다시 확인한다. 종료된 공고의 비공개 링크는 오류로 남긴다.
- 근로복지공단 계약정보, 서울·부산의료원, 보훈공단과 인천보훈병원, 서울대·분당서울대·서울아산·전북대·부산대·충남대병원은 공개 HTML을 이용한다. 계약정보 게시판만으로 산하 병원의 누락이 없다고 판단하지 않는다. 창원병원 등은 온비드도 병행한다.
- 나라장터, 고려대 안암·구로·안산, 삼성서울병원 열린구매, 제주대병원과 별도 전자구매는 최초 시험에서 리디렉션, 동적 목록, HTTP 오류 또는 연결 제한으로 유효한 목록을 확보하지 못했다. 로그인이나 접근 제한을 우회하지 않는다. 신규 사이트는 BOARDS, listings와 resolve에 주소, 페이지 및 상세 링크 규칙을 추가한다. 공식 화면과 날짜, 두 번째 페이지, 상세 및 첨부 응답을 대조한다. 목록 파싱 실패를 정상 0건으로 처리하지 않는다.
- `files.py`는 PDF 텍스트와 텍스트가 부족한 페이지의 한·영 OCR, JPG·PNG, HWP 5, HWPX, XLS·XLSX, DOC·DOCX, ZIP을 처리한다. 문서의 명령과 매크로를 실행하지 않는다. 단일 다운로드 24MiB, 압축 합계 64MiB, 500개 항목, 중첩 ZIP 두 단계, PDF 100쪽, 분석 65초 제한을 둔다. 경로 탈출과 암호화, 과도한 압축 비율, 인식할 수 없는 응답은 거부한다. 표, 본문과 사진의 후보 문구를 페이지·시트·행과 함께 제한적으로 남기며 원본은 임시 처리 후 제거한다. 캐시는 SHA256 기준 최근 실행에서 최대 1,800건이다.
- 기존 백엔드가 허용하는 온비드 및 sevit URL 중 다운로드와 분석을 통과한 파일만 DB에 등록한다. 같은 공고에서 같은 해시는 한 번만 저장한다. 변경 파일은 새 순번으로 추가한다. 기존 BLOB을 건드리지 않으며 신규 원문 영구 보관은 사내 페이지의 기존 보관 기능을 사용한다.

## 장비와 가격

`merge.py`는 온비드 물건번호에 회차별 공고번호와 개찰 상태를 연결한다. 모델과 제조사 표기를 정규화하고 Toshiba를 Canon으로 분류한다. 원문 장비명은 이벤트에 남긴다. 신규 등록은 명확한 단일 모델, 매각 방식, 기관, 지역, 일자와 공식 URL이 확인된 온비드 건에 한한다. 구매, 수리, 임대, 용역, 단품 부품 등은 제외한다. 다른 번호의 기존 장비와 기관·종류, 모델·지역, 공고번호나 해시가 겹치면 자동 병합하지 않는다. 검토 목록에서 설치실, 자산번호, 취득일, 수량과 사진을 대조한다. 한 공고의 복수 장비와 첨부에만 있는 모델은 근거별 후보로 분리하고 관리자 확인 후 반영한다. 같은 모델인 연세암병원과 세브란스 PET-CT도 별개로 유지한다.

개찰 완료와 공개 상태를 확인하고 최저가, 감정평가액과 실제 낙찰가를 분리한다. 기간 종료만으로 결과를 정하지 않는다. 결과가 공개되지 않으면 미확인 상태로 계속 조회한다. 일괄 가격은 개별 가격에 대입하지 않는다. 개찰 시각은 온비드 제공 필드이며 실제 개찰 지연 여부를 별도로 검증할 수 없는 경우가 있다. 수기 가격과 충돌하거나 취소 시점이 없는 경우 검토 또는 공고일 기준 이력으로 남긴다.

`db.py`는 실행 전후 스냅샷을 비교하고, 저장 직전 GET_LOCK과 FOR UPDATE를 사용한다. 원본 변경 시 중단하고 트랜잭션 안에서 예상 데이터와 재조회가 일치해야 커밋한다. 오류 시 미커밋 변경은 연결 종료로 롤백한다. 커밋 뒤 다시 건수를 조회한다. 호스트 flock과 Jenkins 동시 실행 제한도 사용한다.

## 점검과 복구

1. 빌드 Console Output에서 범위와 오류를 확인하고 Artifacts의 report.json에서 출처별 조회와 오류, 변경, 미결, 검토, 근거 및 첨부를 확인한다. 조회 합계는 검색 경로별 중복이 있을 수 있다. 분석 근거는 내부 자료로 취급한다. Jenkins는 30일 이내 최대 40회, 산출물 최대 30회를 보관한다. 독립 실행은 표준 출력 JSON과 표준 오류 로그를 필요시 권한 제한 파일로 리디렉션한다.
2. 종료 코드 3과 UNSTABLE은 일부 조사 실패다. 검증된 다른 변경은 반영될 수 있다. DB 오류 또는 실행 자체가 실패하면 FAILURE이며 접속, 용량, 잠금과 체크아웃을 확인한 뒤 모의 실행부터 재시도한다. 파서 수정 후 캐시를 재생성하려면 별도 TRACKER_STATE를 지정한다.
3. 일시 중지는 Jenkins의 Disable Project로 하고 실행 중 빌드는 별도로 중단한다. SSH가 끊겼다면 서버에서 실행 잠금과 imaging-tracker 컨테이너를 확인한다. Enable 후 모의 실행하고 예약을 확인한다. 서버 이동 시 두 스케줄러를 동시에 켜지 않는다.
4. 운영 반영 전 deploy/backup.sh의 DB 및 업로드 백업을 확인한다. 두 테이블만 추가 덤프할 경우 mariadb-dump의 single-transaction과 hex-blob을 사용한다. 복원은 격리 DB에서 먼저 검증하고 작업 중지 후 원본과 차이를 대조해 필요한 행만 트랜잭션으로 복구한다. 운영 테이블을 삭제하거나 전체 덤프로 덮어쓰지 않는다. [이전 및 백업 문서](aws-migration.md)도 참고한다.

## 최초 검증 기록

2026-12-28 서버에서 단위·예외 테스트 8건 통과. 모의 실행 두 번에서 변경 목록이 일치했다. 반영 전 두 테이블의 별도 덤프 무결성을 확인했다. 장비 9 → 10, 첨부 34 → 64로 변경했다. [부산의료원 CT](https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=897828&pbctNo=10084387)의 최저가 3,000만 원과 [공개 낙찰가](https://www.onbid.co.kr/op/cltrpbancinf/toppagemng/unfsrch/UnfSrchController/srchUnf.do?swd=2026-0700-039549&srchDiv=bidRslt&pageIndex=1&pageUnit=50) 3,120만 원을 분리했다. 창원병원 MRI에 공고·재공고·유찰·취소 이력 5개를 추가했다. 재반영 변경 0건, 공고번호·해시 중복 0건, 오래된 스냅샷 차단을 확인했다.

Jenkins #1은 DRY_RUN 및 TRACK_ONLY로 실행했다. 기존 건 10대와 첨부 64건 유지, 캐시 62회 사용, 연세의료원 입찰서류 ZIP 내부 DRM 때문에 UNSTABLE이었다. JSON 보관과 Asia/Seoul 기준 0 8 * * * 등록을 확인했다. 실제 예약 시각의 전체 실행 검증은 첫 예약 빌드에서 확인해야 한다. 외부 게시판의 모든 공고 탐지, DRM 문서 해석, 비공개 낙찰 결과, 복수 장비의 완전 자동 식별은 지원하지 않는다.

초기 별도 범위 조사에서는 온비드 상세 398건을 열었고 병원 게시판을 포함해 첨부 537건을 분석했다. 일부 검색어는 당시 600건 상한에 걸려 이후 5,000건으로 조정했다. 초기 OCR 실행 파일 누락은 수정했고 창원과 부산을 포함한 기존·참고 건을 다시 검증했다. 전 범위를 수정 후 재실행한 수치는 아니다. 삼척의료원 첨부에서 발견된 MRI는 내용연수 기준표의 품목, CT는 CT실 에어컨으로 확인돼 등록하지 않았다. 서울아산병원에서 일반폐기물 처리 용역 첨부가 수집 대상에 들어온 문제도 제외어에 반영했다.
