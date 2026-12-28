# 서버 API

브라우저는 같은 사이트의 `/api/v1`을 사용합니다. 일반 API는 로그인 세션, MCP는 전용 Bearer 키를 사용합니다. 성공 응답은 보통 `{ "data": ... }`, 본문이 없는 성공은 204, 오류는 `message`와 `code`를 반환합니다. 세부 입력은 `src/api.ts`와 `src/types.ts`를 참조하세요.

| 그룹 | 메서드와 경로 |
| --- | --- |
| 상태와 로그인 | GET health, auth/google, auth/google/callback, auth/session · POST auth/logout |
| 사용자 | GET bootstrap, account/export · PUT profile, preferences · POST workspace/reset · DELETE account |
| 추천 | GET discovery/status · POST discovery/postings, discovery/postings/:id/save, discovery/postings/:id/decision · PATCH/DELETE discovery/postings/:id |
| 관심 기업 | POST watch-companies, watch-companies/seen, watch-companies/:id/checked · PATCH/DELETE watch-companies/:id |
| 지원 | POST jobs, applications, applications/with-document-result, applications/:id/advance, applications/:id/restore · PATCH jobs/:id, applications/:id · DELETE applications/:id (보관) |
| 공고 삭제 | GET jobs/:id/deletion · DELETE jobs/:id |
| 면접과 일정 | POST interviews, calendar/sync, calendar/disconnect · PATCH/DELETE interviews/:id · GET calendar/status, calendar/connect |
| 경력 | POST career-stories, career-sources, career-facts · DELETE career-sources/:id · PATCH/DELETE career-facts/:id |
| 첨부 | POST files · GET/PATCH/DELETE files/:id |
| 가져오기 | POST chat-import, career-import |
| AI 연결 | GET/POST ai-keys · DELETE ai-keys/:id · POST mcp |

공고 삭제는 로그인한 사용자만 할 수 있습니다. `GET jobs/:id/deletion`에서 삭제 대상과 `version`을 받은 뒤 확인창에서 동의하면 `DELETE jobs/:id`에 JSON 본문 `{"version":"…"}`을 보냅니다. 진행 중인 지원, 첨부 자료, 모호한 연결, 확인 뒤 변경된 기록이 있으면 409로 중단합니다. 성공하면 공고와 해당 관심·보관 지원, ID로 연결된 추천을 함께 지우고 204를 반환합니다. 기존 문서와 별도 면접은 보존합니다. 추천을 직접 다시 추가하는 화면만 `POST discovery/postings`에 `manualRestore: true`를 보냅니다. MCP에는 이 옵션이 적용되지 않습니다.

새 지원과 전형 목록은 `POST applications` 한 번에 저장합니다. 지원서 초안은 기존 `memo`에 보관합니다. 이 경로는 `documentResult`에 `합격`, `불합격` 또는 빈 문자열도 받지만, 구형 서버는 서류 결과를 무시합니다.

서류 결과를 선택한 새 지원은 `POST applications/with-document-result`에 보냅니다. 이 경로는 `합격` 또는 `불합격`을 필수로 받고 같은 저장 절차를 사용합니다. 구형 서버가 404를 반환하면 입력을 유지하고 저장 실패를 알립니다. 일반 경로로 자동 재시도하지 않습니다. 성공 응답의 결과가 입력과 다르면 지원 목록을 먼저 확인하세요.

`POST applications/:id/advance`에 현재 단계의 `expectedStepId`를 보내면, 이미 다른 단계로 넘어간 경우 변경 없이 409와 `STEP_CHANGED`를 반환합니다. 목록을 다시 읽고 진행할 단계를 확인하세요. 이 값을 생략하는 기존 클라이언트의 동작은 유지됩니다.

화면은 지원 수정과 단계 넘기기 요청에 목록에서 받은 수정 시각을 쿼리 매개변수 `expectedUpdatedAt`으로 보냅니다. 시각이 없으면 빈 문자열을 보냅니다. 서버의 현재 값과 다르면 저장 없이 409와 `APPLICATION_CHANGED`를 반환합니다. 화면은 입력을 유지하고 목록만 다시 불러옵니다. 이 매개변수를 생략하는 기존 클라이언트와 MCP의 동작은 같습니다. 화면과 서버를 모두 갱신한 뒤부터 직접 수정 충돌을 감지합니다.

지원 양식은 `PUT preferences`에 `{"scoring":"off","stages":"simple"}` 형태로 보냅니다. 각각 `junior`와 `korean`을 선택할 수 있습니다. 지원 수정은 바뀐 값만 PATCH합니다. 직무선호도와 예상 등급은 빈 문자열로 해제합니다.

예전 메모·문서·상담·할 일은 bootstrap과 계정 내보내기에서 조회됩니다. 해당 자료의 생성·편집·삭제·가져오기 API는 종료되었습니다. 전체 내보내기에는 실제 첨부 파일과 인증 정보가 없으므로 [백업 안내](README.md)를 참고하세요.
