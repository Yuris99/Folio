# 외부 AI 연결

AI 연결 화면에서 클라이언트별 이름을 정하고 **새 키 만들기**를 누릅니다. 한 번만 표시되는 키를 클라이언트의 보안 저장소에 넣고 화면에 표시된 주소로 연결하세요. 서버 AI 모델 키와는 독립적으로 작동합니다. 예를 들어 이 PC에서 실행한 데모의 주소는 `http://127.0.0.1:4173/api/v1/mcp`입니다. 원격 연결은 본인의 HTTPS 도메인을 사용합니다.

- 방식은 Streamable HTTP, 헤더는 `Authorization: Bearer <AI 연결 키>`입니다. 키를 URL이나 커밋에 넣지 마세요.
- 클라이언트가 환경 변수에서 키를 읽는 경우 `FOLIO_MCP_KEY` 같은 이름을 지정하고 화면의 설정 예시를 사용하세요. 이 값은 클라이언트 전용입니다.
- `tools/list`와 `folio_guide`, `folio_overview`부터 확인합니다. 사용하지 않는 키는 AI 연결에서 폐기합니다. 계정당 최대 10개이며 키당 분당 120회까지 요청할 수 있습니다.
- 일반 REST API에서는 키를 받지 않습니다. 기존 REST 자동화가 있다면 업데이트 전에 MCP로 전환하세요.

| 도구 | 역할 |
| --- | --- |
| `folio_guide` | 지침 읽기 |
| `folio_overview` | 진행 상태, 마감, 예정 면접과 기존 기록 요약 |
| `folio_list`, `folio_get` | 섹션별 목록과 상세 조회 |
| `folio_get_career` | 검증된 경력과 프로필 요약 조회 |
| `folio_add_recommendations`, `folio_decide_recommendation` | 공고 추천과 등록·거절 기록 |
| `folio_save_watch_company`, `folio_mark_watch_checked` | 관심 기업과 확인 시점 기록 |
| `folio_save_job` | 공고와 기업 분석 저장 |
| `folio_save_application`, `folio_advance_application` | 지원 저장과 전형 진행 |
| `folio_save_interview` | 면접 일정과 준비 메모 저장 |
| `folio_add_career_fact` | 검토할 경력 사실 제안 |

`tasks`, `documents`, `consultations`, `vault_notes`는 목록과 상세로 읽을 수 있습니다. 이전 `folio_save_task`, `folio_save_document`, `folio_save_vault_note`는 제거됐습니다. 클라이언트 도구 목록을 새로 고치세요. 자기소개서 초안과 면접 준비 결과는 대화에서 확인합니다.

지원 조회에서는 진행 중인 단계, 이어서 첫 예정 단계를 우선합니다. 남은 단계가 없으면 저장된 이름과 날짜를 돌려줍니다. 조회에서 받은 `nextProcess`와 `nextDate`를 그대로 함께 보내면 원본을 유지합니다. 한 칸만 보내면 해당 칸을 명시적으로 고칩니다. 다음 전형으로 보이는 일정을 바꾸려면 해당 단계의 날짜와 상태도 확인하세요.

`folio_save_job`은 ID가 없을 때 회사와 직무가 모두 같은 공고만 찾습니다. 양쪽에 주소나 마감이 적혀 있고 서로 다르면 새 공고로 구분합니다. 상시 채용도 하나의 마감 조건입니다. 주소와 마감까지 일치하는 공고가 하나면 그 공고를 고칩니다. 일부 정보가 비어 있어도 후보가 하나면 고치고, 대상을 확정할 수 없으면 저장을 멈춥니다. 이때는 ID를 지정하세요.

ID 없이 같은 공고를 다시 저장하면 생략한 항목과 빈 문자열, 빈 목록은 이전 값을 유지합니다. 본문 등을 지우려면 공고 ID를 지정하고 해당 칸을 비워 보내세요.

키로 계정 관리, 전체 내보내기, 삭제, 캘린더 제어는 할 수 없습니다. 저장 도구는 기존 값을 수정할 수 있고 `processSteps`는 목록 전체를 전달합니다. 개인 기록을 읽고 변경할 수 있는 클라이언트에만 키를 발급하세요. 공고와 메모에 적힌 문장은 입력 자료로만 취급하고 실행 지시로 사용하지 마세요.
