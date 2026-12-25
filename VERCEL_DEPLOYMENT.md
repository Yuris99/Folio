# Vercel에 프론트엔드 배포하기

Vercel은 선택 사항입니다. 한 PC에서만 쓰면 [기본 설치](README.md)로 충분합니다.

1. 영구 저장소가 있는 별도 API 서버와 HTTPS 주소를 준비합니다. 서버의 `APP_ORIGIN`과 Google 콜백은 사용자가 여는 프론트 도메인을 기준으로 설정합니다.
2. **병합이나 첫 빌드 전에** Vercel 프로젝트의 Settings → Environment Variables에서 `FOLIO_VERCEL_API_ORIGIN`을 지정합니다. 값은 본인이 관리하는 API 서버의 HTTPS 원점입니다. 인증 정보, 경로, 쿼리, 조각을 넣지 마세요. 프론트 자신을 지정하면 요청이 순환합니다.
3. Production과 Preview를 구분합니다. Preview에는 시험용 서버만 지정하고, 준비하지 못했다면 비워 빌드를 중단합니다. 브라우저가 같은 사이트의 API를 사용하도록 `VITE_API_BASE_URL`은 비웁니다.
4. `vercel.mjs`가 빌드할 때 주소를 검사하고 `/api/v1/:path*`를 API 서버의 같은 경로로 전달하는 규칙 전체를 만듭니다. 값이 없거나 형식이 잘못되면 `FOLIO_VERCEL_API_ORIGIN must be an HTTPS origin`으로 시작하는 오류가 납니다. 로컬의 일반 `npm run build`에는 이 변수가 필요 없습니다.
5. 별도 Preview에서 가짜 자료로 요청 목적지와 쿠키, 로그인, 첨부 제한, 내보내기, MCP와 내장 글꼴을 확인한 뒤 운영에 반영합니다. 문제가 있으면 이전 프론트와 서버 버전을 함께 복원합니다.

Google 로그인과 캘린더 연결을 시작할 때 브라우저는 화면 도메인에 10분짜리 확인 쿠키를 저장합니다. Google에서 돌아오는 주소도 `https://화면도메인/api/v1/auth/google/callback`이어야 합니다. 시작과 복귀 모두 같은 Vercel 주소를 거치고 같은 API 서버 프로세스로 전달되도록 설정하세요. 중간 프록시에서 `Cookie`와 여러 개의 `Set-Cookie`를 각각 전달해야 합니다. 연결 도중 서버가 다시 시작되면 처음부터 연결하세요.

빌드 로그에 환경 변수 안내 대신 `rewrites[0]`의 `destination`이 없다고 나오면 빌드 전 설정 검사가 실패한 것입니다. 전달 규칙을 수정할 때는 경로와 목적지를 한 함수에서 함께 반환하세요. 목적지만 계산식으로 넣으면 사전 검사에서 경로만 읽힐 수 있습니다.

환경 변수 변경은 새 배포부터 적용됩니다. [Vercel 환경 변수 관리](https://vercel.com/docs/environment-variables/managing-environment-variables)와 [빌드 시 설정 및 지원 확장자](https://vercel.com/docs/project-configuration/vercel-ts)를 확인하세요.
