# NAS 선택 설치

새 설치는 `compose.nas.example.yaml`을 사용합니다. 현재 소스를 빌드하고 NAS의 루프백 포트만 엽니다. 서버의 HTTPS 역방향 프록시와 영구 저장소는 설치자가 준비합니다.

1. [개인 서버 설정](DEPLOYMENT.md)에 따라 루트 `.env`에 로그인과 허용 계정 목록을 지정합니다. `FOLIO_DATA_PATH`는 새 전용 디렉터리로 지정하고 권한과 보존 정책을 확인합니다. 컨테이너 안에서는 `/data`입니다.
2. `docker compose -f compose.nas.example.yaml config --quiet`로 확인합니다. 같은 파일 이름을 지정하여 `up -d --build`로 실행합니다. 다른 서비스와 데이터를 공유하지 마세요.
3. 업데이트 전에는 정지 후 데이터 폴더 전체를 백업합니다. 복구는 이전 이미지와 같은 시점의 데이터 사본을 함께 사용합니다.

## 기존 운영 설치 전용

`compose.nas.yaml`과 `scripts/nas-update.sh`는 기존 이미지·터널·볼륨 구성을 유지합니다. 스크립트는 main을 빠른 감기로 갱신하고 이미지를 내려받아 컨테이너를 교체하며 다른 컨테이너를 정리할 수 있습니다. 새 설치에서 실행하지 마세요. 기존 환경에서 허용 목록은 `FOLIO_ALLOWED_EMAILS`로 전달되며 비워 두면 가입 제한이 적용되지 않습니다. 기존 터널에는 `CLOUDFLARE_TUNNEL_TOKEN`이 필요합니다. 공개용 사본을 만들 때는 운영 전용 파일과 CI 참조를 함께 분리하세요.
