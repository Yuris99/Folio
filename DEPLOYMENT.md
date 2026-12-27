# 개인 서버에 설치하기

[README](README.md)의 단일 Node 서버를 기준으로 합니다. JSON 저장소를 여러 인스턴스가 함께 쓰면 변경이 유실될 수 있습니다.

1. 서비스 전용 디렉터리와 별도 영구 데이터 디렉터리를 준비합니다. 외부에서는 HTTPS 프록시로만 접근시키고 내부 Node 포트는 차단합니다. 기존 데모 폴더와 운영 폴더를 분리하세요.
2. Google OAuth 웹 클라이언트를 준비하고 실제 주소의 `/api/v1/auth/google/callback`을 리디렉션 URI로 등록합니다. Calendar를 쓸 때만 해당 API와 사용자 동의를 구성합니다.
3. `.env.example`을 참고해 서버 프로세스 환경이나 루트 `.env`에 아래 값을 넣으세요. 프로세스 환경이 우선합니다. 개인용은 `FOLIO_ALLOWED_EMAILS`에 본인 이메일을 지정합니다. 공백과 대소문자는 무시합니다. **Node 서버에서 목록을 비우면 인증된 모든 Google 계정을 허용**하고 시작 로그에 경고합니다.
4. `npm ci`, `npm run build`, `npm run preflight:production` 후 `npm start`로 시작하세요. HTTPS 프록시에서 원래 호스트와 프로토콜을 보존하고 OAuth와 MCP 요청을 같은 사이트의 API로 전달합니다. 허용 목록을 지정했다면 등록한 계정의 로그인과 다른 계정의 거절을 확인하세요. 허용 목록 변경 후 재시작하면 기존 세션과 AI 키에도 적용됩니다.

```dotenv
NODE_ENV=production
PORT=4173
FOLIO_DATA_DIR=/srv/folio/data
APP_ORIGIN=https://jobs.example.org
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://jobs.example.org/api/v1/auth/google/callback
FOLIO_ALLOWED_EMAILS=me@example.org
```

앱 주소는 실제 HTTPS 주소로 바꾸고 ID와 비밀값은 인증 제공자에서 받아 채웁니다. 개발용 `FOLIO_DEV_AUTH_BYPASS`는 운영에서 무시됩니다. Google이 확인한 이메일과 허용 목록을 검사한 뒤 고유 ID가 일치하는 계정이 하나면 해당 계정으로 로그인합니다. 이메일이 같은 다른 계정의 자료는 합치지 않습니다.

일치하는 ID가 없을 때만 이메일로 계정을 찾습니다. 기존 고유 ID가 없거나 데모값이면 이어서 사용하고, 다른 ID라면 허용 목록에 직접 적힌 이메일만 다시 연결합니다. 같은 ID가 여러 개이거나 이메일로 찾은 후보가 여럿이면 로그인을 중단합니다. OAuth 프로젝트를 바꿀 때는 자료와 연결되는지 사본으로 확인하세요.

## 계정별 용량

일부 계정으로 접속을 제한하려면 `FOLIO_ALLOWED_EMAILS`에 Google 이메일을 쉼표로 구분해 넣으세요. 서버 관리자는 저장 파일을 열 수 있습니다. 서로 신뢰하는 소규모 그룹에서만 공유하고 디스크에 전체 계정의 자료와 임시 저장 파일을 위한 여유를 두세요.

| 선택 설정 | 계정당 기본값 | 계산 기준 |
| --- | ---: | --- |
| `FOLIO_WORKSPACE_LIMIT_BYTES` | 20,000,000바이트 (20MB) | 첨부 목록을 포함한 작업 공간 JSON의 UTF-8 크기. 들여쓰기는 공백 두 칸입니다. |
| `FOLIO_ATTACHMENT_LIMIT_BYTES` | 1,000,000,000바이트 (1GB) | 계정별 업로드 폴더의 실제 파일 크기 합계 |

바꾸려면 서버 환경에 바이트 단위 양의 정수를 지정하고 재시작하세요. 잘못된 값은 시작할 때 경고하고 기본값을 씁니다. 화면과 MCP에 같은 자료 한도가 적용됩니다. 기존 자료가 한도를 넘어도 조회, 내려받기, 내보내기, 삭제와 용량이 줄어드는 수정은 가능합니다. 지원을 보관 처리하면 기록이 남으므로 공간이 줄지 않습니다.

첨부는 PDF와 지원 이미지 형식에 한해 파일당 100,000,000바이트까지 받습니다. 프록시의 본문 제한과 디스크 여유를 확인하세요.

기본 Compose는 `FOLIO_ALLOWED_EMAILS`가 비어 있으면 시작하지 않습니다. 현재 소스를 빌드하고 로컬 포트와 별도 볼륨을 사용합니다. `.env` 설정 후 `docker compose up -d --build`를 사용합니다. [NAS](NAS.md)와 [Vercel](VERCEL_DEPLOYMENT.md)은 선택 사항입니다. 외부 호스팅 예시 `render.yaml`은 유료 자원과 영구 디스크 설정을 검토한 후 사용하세요.
