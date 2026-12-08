# Folio 백엔드 연결 계약

현재 프로젝트에는 이 계약을 구현한 Node.js 백엔드가 포함되어 있으며 [src/api.ts](./src/api.ts)는 동일 출처의 `/api/v1`을 사용한다. 별도 백엔드로 교체할 때도 아래 계약을 유지하면 프론트엔드를 수정하지 않고 연결할 수 있다.

## 공통 규칙

추천 공고 API도 세션 쿠키를 사용한다. 봇은 사용자 계정으로 로그인한 화면에서 공고를 넣는다. [추천 공고 넣기 안내](./JOB_DISCOVERY_SETUP.md)를 참고한다.

- API prefix: `/api/v1`
- 인증: HttpOnly, Secure, SameSite=Lax 세션 쿠키 권장
- 요청/응답: `application/json`
- 성공 응답: `{ "data": ... }`
- 실패 응답: `{ "message": "사용자 메시지", "code": "ERROR_CODE", "details": {} }`
- 프론트엔드 origin에 대해 credential 포함 CORS 허용
- 모든 사용자 데이터 API는 인증된 사용자 ID로 범위를 제한
- API 응답은 `Cache-Control: no-store`로 캐시하지 않음
- AI 연결 키: `Authorization: Bearer folio_…` 헤더로 세션 쿠키 대신 인증한다. 계정 삭제·초기화, 키 관리, 캘린더 연결·해제, 로그아웃은 `403 KEY_NOT_ALLOWED`. 키당 1분 120회. MCP 연결은 [FOLIO_MCP.md](./FOLIO_MCP.md)
- 정적 페이지와 API에 CSP, 클릭재킹 방지, MIME 스니핑 방지 헤더 적용
- 운영 환경에서는 HSTS와 Secure 세션 쿠키 적용

## Google 로그인

### `GET /api/v1/auth/google?returnTo={frontendUrl}`

Google OAuth 2.0 Authorization Code Flow를 시작한다. 백엔드는 `state`, `nonce`, PKCE를 생성하고 Google 인증 화면으로 리디렉션한다.

콜백 처리 후 백엔드는 세션 쿠키를 설정하고 검증된 `returnTo`로 사용자를 돌려보낸다. 임의 외부 URL로 리디렉션하지 않도록 허용 origin을 검사한다.

필요한 Google OAuth 환경 변수 예시:

```env
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
APP_ORIGIN=http://localhost:4173
GOOGLE_REDIRECT_URI=http://localhost:4173/api/v1/auth/google/callback
```

### `GET /api/v1/auth/session`

```json
{
  "data": {
    "id": "user_uuid",
    "name": "홍길동",
    "email": "user@example.com",
    "avatarUrl": "https://..."
  }
}
```

미인증 상태는 `401`을 반환한다.

### `POST /api/v1/auth/logout`

세션을 폐기하고 `204`를 반환한다.

## AI 연결 키와 Folio MCP

- `GET /api/v1/ai-keys`: 키 목록 (`id, name, prefix, createdAt, lastUsedAt`). 키 원문과 해시는 주지 않는다.
- `POST /api/v1/ai-keys`: `{name}`. `201`에 `token`이 한 번만 담긴다. 계정당 10개.
- `DELETE /api/v1/ai-keys/:id`: 폐기. `204`.
- `POST /api/v1/mcp`: MCP(Streamable HTTP, JSON 응답, 세션 없음). AI 연결 키 필요.

위 키 관리 경로는 로그인 세션으로만 쓸 수 있다.

## 초기 데이터

추천 공고 계약:

- `GET /api/v1/discovery/status`: 추천 공고 목록.
- `POST /api/v1/discovery/postings`: 공고 직접 추가. `recommendation`에 추천 사유(`reason`), 추천한 곳(`by`), 추천도 0~100점(`score`), 5단계 평가(예상 직무선호도 `expectedGrade` S~D, `careerLevel`·`compensationLevel`·`passLevel`·`workLevel` 1~5)를 함께 넣을 수 있다. 예전 이름 `careerGrade`도 예상 직무선호도로 읽는다. 사용자가 정하는 직무선호도는 지원 기록의 `careerGrade`에만 있다. `recommendation.concerns`(확인할 점)도 받는다. `companyInfo`에는 회사 소개(`summary`), `industry`, `size`, 잡플래닛·블라인드 평점(`jobplanetRating`·`blindRating`, 0~5), `jobplanetUrl`·`blindUrl`·`homepage`를, `details`에는 `duties`·`requirements`·`preferred`·`techStack`·`benefits` 목록을 넣을 수 있다. `facts`에는 1~5 평가 대신 실제 조건을 넣는다: 신입·경력 구분 `experienceType`(`신입`·`경력`·`신입·경력`·`무관`)과 요구 연차 `experienceMin`·`experienceMax`(년, 0~40), 고용 형태 `employmentType`(`정규직`·`계약직`·`전환형 인턴`·`인턴`·`기타`, 다른 글은 가장 가까운 구분으로 바꾸고 원문은 `employmentNote`에 남긴다), 연봉 범위 `salaryMin`·`salaryMax`(만 원 정수, 하한 ≤ 상한)와 근거 `salaryNote`, `workStyle`·`workHours`·`workNote`, 사용자가 충족하는/부족한 자격 요건 `matchedRequirements`·`missingRequirements`, 전형 절차 `hiringProcess`, 채용 인원 `openings`, 이 일로 얻는 경력 `careerNote`. 등록하면 충족 요건은 기업 분석의 `fitEvidence`, 부족 요건은 `gaps`로 옮긴다. 다시 보낸 공고에 이 값이 없으면 기존 값을 그대로 둔다. 삭제한 공고와 같은 출처 id나 같은 링크는 409 `DELETED_POSTING`으로 다시 넣지 않는다.
- `PATCH /api/v1/discovery/postings/:id`: `{hidden?:boolean, tags?:string[]}` 중 하나 이상. 거절 취소 시 거절 이유도 지운다. `tags`는 공고의 태그 전체를 바꾼다(30자, 20개까지, 앞의 `#`은 뗀다). 공고를 추가할 때도 `tags`를 줄 수 있고, 같은 공고를 다시 보내면 태그는 합쳐질 뿐 지워지지 않는다.
- `POST /api/v1/discovery/postings/:id/decision`: `{decision:'registered'|'rejected', reasons:string[], note:string}`. 등록은 공고보관함에 저장하고 지원 관리에 `관심` 단계 지원 기록을 하나 만든다(이미 있으면 그대로 쓴다). 추천 사유·평가는 공고와 지원 기록에, 회사 정보·공고 항목은 공고의 기업 분석(`companyAnalysis`)에 옮긴다. 응답은 `{posting, job, application}`.
- `DELETE /api/v1/discovery/postings/:id`: 추천 공고를 지운다. 출처 id와 링크만 남겨 같은 공고가 다시 들어오지 않게 한다. 이미 만든 공고·지원 기록은 지우지 않는다.
- `POST /api/v1/discovery/postings/:id/save`: 중복 없이 공고보관함에 저장.

### `GET /api/v1/bootstrap`

첫 화면에 필요한 데이터를 한 번에 반환한다.

```json
{
  "data": {
    "profile": {},
    "stories": [],
    "jobs": [],
    "applications": [],
    "tasks": [],
    "docs": [],
    "interviews": []
  }
}
```

필드명은 [src/types.ts](./src/types.ts)의 `Workspace` 구조를 기준으로 한다. 운영 단계에서는 ISO 8601 날짜와 UUID 사용을 권장한다.

## 지원 관리

- `POST /api/v1/applications` — 지원 생성
- `PATCH /api/v1/applications/:id` — 지원 일부 수정 및 상태 변경
- `DELETE /api/v1/applications/:id` — 지원 삭제
- `POST /api/v1/applications/:id/advance` — `{result?:'합격'|'불합격', reason?}` 지금 전형 단계를 끝내고 다음 단계로 넘김. 단계가 없으면 `409 NO_PROCESS_STEP`. 응답 `{application, completed:{name,result}, next:{name,date}|null}`. 규칙은 [FOLIO_MCP.md](./FOLIO_MCP.md)

생성/수정 payload:

```json
{
  "company": "회사명",
  "role": "Frontend Developer",
  "status": "작성 중",
  "deadline": "2026-08-30",
  "next": "자기소개서 검토",
  "url": "https://...",
  "memo": "채용 담당자 연락처 등"
}
```

지원 상태 enum:

```text
관심 | 작성 중 | 지원 완료 | 서류 통과 | 면접 | 합격 | 탈락
```

지원 삭제 시 연결된 문서와 면접 기록은 즉시 삭제보다 soft delete 또는 사용자 확인 정책을 권장한다.

## 기본 프로필과 커리어 데이터 보관함

- `PUT /api/v1/profile` — 이름, 희망 직무, 연락처와 요약 저장
- `POST /api/v1/career-sources` — PDF 또는 텍스트 원본 등록
- `POST /api/v1/career-sources/:id/extract` — 원본에서 검토 항목 추출
- `DELETE /api/v1/career-sources/:id` — 원본, 연결 파일과 추출 항목 삭제
- `POST /api/v1/career-facts` — 커리어 항목 직접 추가
- `PATCH /api/v1/career-facts/:id` — 내용 및 검증 상태 변경
- `DELETE /api/v1/career-facts/:id` — 커리어 항목 삭제

원본은 `resume | portfolio | career-note`, 커리어 항목은 `review | verified | excluded` 상태를 사용한다. 기본 LLM 내보내기에는 `verified` 항목만 들어간다.

텍스트 원본 예시:

```json
{
  "name": "2026 프론트엔드 이력서",
  "type": "resume",
  "rawText": "이력서 전체 내용"
}
```

PDF 원본은 먼저 `/files`에 업로드한 뒤 반환된 ID를 `attachmentId`로 전달한다. 추출된 항목은 원본 ID를 `sourceIds`로 보존하므로 사용자가 사실의 출처를 확인할 수 있다.

## 문서

- `POST /api/v1/documents` — 회사별 문서 생성
- `PUT /api/v1/documents/:id` — 문서 본문 저장

운영 환경에서는 `Document`와 `DocumentVersion`을 분리해 제출 시점의 본문을 보존한다.

## 공고

- `POST /api/v1/jobs` — 공고 저장

## 관심 기업

새 공고를 지켜볼 회사 목록이다. Folio가 직접 공고를 모으지 않고, 연결된 AI가 채용 페이지를 확인해 추천 공고로 넣는다. 목록은 `bootstrap`의 `watchCompanies`, 마지막으로 목록을 연 시각은 `watchSeenAt`에 있다.

- `POST /api/v1/watch-companies` — `{name, aliases?, roles?, careersUrl?, note?}` 추가. 같은 회사(띄어쓰기·대소문자·`(주)`·`주식회사` 무시)가 있으면 `200`으로 기존 항목을 돌려준다. 최대 100개
- `PATCH /api/v1/watch-companies/:id` — 일부 수정. 다른 항목과 이름이 겹치면 `409 DUPLICATE_WATCH`
- `DELETE /api/v1/watch-companies/:id` — 삭제. 이미 들어온 추천 공고는 남는다
- `POST /api/v1/watch-companies/:id/checked` — `{by?, note?}` AI가 확인했다고 기록 (`lastCheckedAt, lastCheckedBy, lastCheckNote`)
- `POST /api/v1/watch-companies/seen` — 사용자가 목록을 열었다고 기록. 이 시각 뒤에 들어온 공고만 새 공고로 센다

추천 공고(`discovery.items`)에는 회사명이 관심 기업 이름이나 다른 이름과 같으면 `watchId`가 붙는다. `roles`가 비었거나 공고 제목에 그 단어가 있으면 `watchAlert: true`다. 결정 전이고 마감되지 않았으며 `watchSeenAt` 뒤에 들어온 `watchAlert` 공고가 화면의 새 공고다.

## 할 일과 일정

- `POST /api/v1/tasks` — 할 일 생성
- `PATCH /api/v1/tasks/:id` — 완료 여부 등 일부 수정
- `POST /api/v1/interviews` — 면접 일정 생성
- `PATCH /api/v1/interviews/:id` — 면접 일정과 메모 수정
- `DELETE /api/v1/interviews/:id` — 면접 일정 삭제

면접 일정은 `company`, `role`, `date`, `type`, `memo`를 받으며 생성 후 날짜순으로 정렬된다.

## PDF 파일

- `POST /api/v1/files` — PDF 업로드
- `GET /api/v1/files/:id` — 인증된 사용자의 PDF 열람
- `DELETE /api/v1/files/:id` — PDF 삭제

현재 업로드 형식은 아래와 같은 JSON이다. 서버는 확장자, MIME 타입, PDF 시그니처와 5MB 제한을 모두 확인한다.

```json
{
  "name": "resume.pdf",
  "type": "application/pdf",
  "data": "data:application/pdf;base64,..."
}
```

대용량 파일이나 객체 스토리지를 연결할 때는 이 엔드포인트를 presigned URL 방식으로 교체할 수 있다.

## 워크스페이스 초기화

- `POST /api/v1/workspace/reset` — 현재 로그인 사용자의 데이터만 빈 워크스페이스로 초기화

초기화 시 해당 사용자가 업로드한 PDF 원본도 함께 삭제한다.

## 데이터 내보내기와 계정 탈퇴

- `GET /api/v1/account/export` — 사용자 정보와 워크스페이스를 JSON 파일로 내보내기
- `DELETE /api/v1/account` — 사용자, 모든 세션, 워크스페이스와 업로드 파일 영구 삭제

내보내기 응답에는 내부 파일 저장명이 포함되지 않는다. 계정 탈퇴가 완료되면 세션 쿠키도 즉시 만료된다.

## AI 연결

AI API 키는 브라우저에 두지 않고 반드시 백엔드에서 관리한다. `AI_PROVIDER=gemini`이면 Gemini `generateContent`, `AI_PROVIDER=openai`이면 OpenAI Responses API를 사용한다.

### `POST /api/v1/ai/jobs/analyze`

입력:

```json
{
  "company": "회사명",
  "role": "직무명",
  "deadline": "2026-08-30",
  "url": "https://...",
  "description": "공고 본문"
}
```

출력:

```json
{
  "data": {
    "skills": ["React", "TypeScript"],
    "responsibilities": [],
    "requirements": [],
    "preferredQualifications": []
  }
}
```

### 커리어 원본 추출

`POST /api/v1/career-sources/:id/extract`는 Gemini 또는 OpenAI가 설정된 경우 PDF 또는 텍스트에서 학력, 경력, 프로젝트, 기술, 자격과 활동을 분리한다. 모든 결과는 우선 `review` 상태이며 사용자가 직접 확인해야 한다. API가 없을 때 텍스트 원본은 원문을 하나의 검토 항목으로 보존하고, PDF는 `needs-text` 상태로 전환한다.

지원서 초안 생성 엔드포인트는 이전 클라이언트 호환을 위해 남아 있지만 현재 제품 UI에서는 사용하지 않는다. 자기소개서는 외부 채팅에서 작성하고 Folio는 검증된 입력 데이터와 최종 문서를 관리한다.

## 구현 상태

위 계약은 현재 포함된 [server.js](./server.js)에 구현되어 있다. 운영 데이터베이스나 별도 API 서버로 교체할 때 응답 형태와 쿠키 인증 방식을 유지하면 프론트엔드는 그대로 사용할 수 있다.
