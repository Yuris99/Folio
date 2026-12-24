# 서버 API

브라우저는 같은 사이트의 `/api/v1`을 사용합니다. 일반 API는 로그인 세션, MCP는 전용 Bearer 키를 사용합니다. 성공 응답은 보통 `{ "data": ... }`, 본문이 없는 성공은 204, 오류는 `message`와 `code`를 반환합니다. 세부 입력은 `src/api.ts`와 `src/types.ts`를 참조하세요.

| 그룹 | 메서드와 경로 |
| --- | --- |
| 상태와 로그인 | GET health, auth/google, auth/google/callback, auth/session · POST auth/logout |
| 사용자 | GET bootstrap, account/export · PUT profile, preferences · POST workspace/reset · DELETE account |
| 추천 | GET discovery/status · POST discovery/postings, discovery/postings/:id/save, discovery/postings/:id/decision · PATCH/DELETE discovery/postings/:id |
| 관심 기업 | POST watch-companies, watch-companies/seen, watch-companies/:id/checked · PATCH/DELETE watch-companies/:id |
| 지원 | POST jobs, applications, applications/:id/advance, applications/:id/restore · PATCH jobs/:id, applications/:id · DELETE applications/:id (보관) |
| 면접과 일정 | POST interviews, calendar/sync, calendar/disconnect · PATCH/DELETE interviews/:id · GET calendar/status, calendar/connect |
| 경력 | POST career-stories, career-sources, career-sources/:id/extract, career-facts · DELETE career-sources/:id · PATCH/DELETE career-facts/:id |
| 첨부 | POST files · GET/PATCH/DELETE files/:id |
| 가져오기와 분석 | POST chat-import, career-import, ai/jobs/analyze |
| AI 연결 | GET/POST ai-keys · DELETE ai-keys/:id · POST mcp |

지원 양식은 `PUT preferences`에 `{"scoring":"off","stages":"simple"}` 형태로 보냅니다. 각각 `junior`와 `korean`을 선택할 수 있습니다. 지원 수정은 바뀐 값만 PATCH합니다. 직무선호도와 예상 등급은 빈 문자열로 해제합니다.

예전 메모·문서·상담·할 일은 bootstrap과 계정 내보내기에서 조회됩니다. 해당 자료의 생성·편집·삭제·가져오기 API는 종료되었습니다. 전체 내보내기에는 실제 첨부 파일과 인증 정보가 없으므로 [백업 안내](README.md)를 참고하세요.
