# Project workflow

- The user requests that changes to this project be deployed to production after implementation and successful validation. Deployment is part of the default task scope; do not ask for repeat approval unless the requested operation introduces a new destructive action outside that scope.
- Follow the existing main/Jenkins deployment workflow. Verify the deployed revision and service health, and report deployment failures or incomplete verification accurately.
- Commit only files belonging to the current task. Preserve unrelated local work.

## 운영 자동화 및 이전 준비

- 내부 서버 전체의 향후 AWS 이전을 고려한다. 신규 코드는 서버 IP, 사용자별 경로, 키를 하드코딩하지 않고 환경 설정이나 자격 증명 관리 기능을 사용한다.
- 자동화와 정기 작업의 구현 및 스케줄 정의는 프로젝트에서 버전 관리한다. 운영 환경을 변경할 때 해당 운영 문서를 함께 갱신한다.
- Docker, Jenkins, DB, 네트워크, 볼륨 또는 정기 작업 구성이 바뀌면 [AWS 이전 문서](docs/aws-migration.md)에도 반영한다.
- 운영 DB 변경 전 원본과 백업을 확인하고 기존 데이터, 수기 입력, 첨부 및 이력을 보존한다. 반영 후 재조회와 반복 실행 검증을 수행한다.
- 영상장비 매각 조사와 장애 대응은 [운영 절차](docs/mri-tracking-operation.md)를 따른다. 데이터 갱신을 위해 웹 서비스를 배포하거나 재시작하지 않는다.
