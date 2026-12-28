export type ImportKind = 'career' | 'applications' | 'company-analysis' | 'interviews';
export type ChatImport = { format: 'folio-chat-import'; version: 1; kind: Exclude<ImportKind, 'career'>; data: Record<string, unknown[]> };
export type CareerImport = Record<string, unknown> & { format: 'folio-career-import'; version: 1 };

const sharedRules = `규칙:
- 내가 직접 제공한 사실만 사용하고 추측하거나 내용을 보완하지 않는다.
- 같은 항목은 하나로 합치되, 충돌하는 정보는 임의로 선택하지 않는다.
- 알 수 없는 문자열은 "", 목록은 []로 둔다.
- 날짜는 가능하면 YYYY-MM-DD 형식으로 쓴다.
- 결과는 설명과 Markdown 코드 블록 없이 유효한 JSON 하나만 출력한다.`;

export const importPrompts: Record<ImportKind, { label: string; description: string; prompt: string }> = {
  career: { label: '내 정보·커리어', description: '프로필, 학력, 경력, 프로젝트, 자격증과 기술', prompt: `지금까지 이 대화에서 내가 직접 제공한 커리어 정보를 Folio로 가져올 수 있게 정리해 줘.\n\n${sharedRules}\n\n{"format":"folio-career-import","version":1,"profile":{"name":"","englishName":"","role":"","target":"","summary":"","email":"","phone":"","birthDate":"","location":"","address":"","github":"","portfolio":"","blog":"","linkedin":"","skills":[]},"educations":[{"school":"","major":"","degree":"","status":"","startDate":"","endDate":"","gpa":"","description":""}],"experiences":[{"company":"","department":"","position":"","employmentType":"","startDate":"","endDate":"","description":"","achievements":""}],"projects":[{"name":"","organization":"","role":"","tech":"","startDate":"","endDate":"","url":"","description":"","achievements":""}],"certifications":[{"name":"","issuer":"","acquiredDate":"","credentialId":""}],"languages":[{"name":"","level":"","score":"","acquiredDate":""}],"awards":[{"name":"","issuer":"","date":"","description":""}],"careerFacts":[{"category":"profile|education|experience|project|skill|certification|language|activity|other","title":"","organization":"","period":"","description":"","achievements":"","skills":[],"sensitive":false}]}` },
  applications: { label: '기업·지원 관리', description: '관심 기업, 채용 공고와 지원 단계', prompt: `지금까지 이 대화에서 언급한 기업, 채용 공고와 나의 지원 현황을 Folio용으로 정리해 줘. 공고와 실제 지원 여부를 구분해.\n\n${sharedRules}\n\n{"format":"folio-chat-import","version":1,"kind":"applications","data":{"jobs":[{"company":"","role":"","deadline":"","url":"","description":"","skills":[]}],"applications":[{"company":"","role":"","status":"관심|지원 준비|전형 진행|결과 대기|불합격","next":"","memo":""}]}}` },
  'company-analysis': { label: '기업·직무 분석', description: '사업, 제품, 문화, 직무 요구사항과 내 적합성', prompt: `지금까지 이 대화에서 조사하거나 분석한 기업과 직무 정보를 Folio용으로 정리해 줘. 기업에 대한 객관적 정보와 나의 적합성 판단을 구분하고, 확인 가능한 출처 URL을 보존해.\n\n${sharedRules}\n- fitEvidence에는 이 대화에서 확인된 내 실제 경험만 넣는다.\n- gaps에는 부족하거나 추가 확인이 필요한 역량만 넣는다.\n\n{"format":"folio-chat-import","version":1,"kind":"company-analysis","data":{"analyses":[{"company":"","role":"","overview":"","products":[],"industry":"","culture":[],"recentTopics":[],"roleResponsibilities":[],"requirements":[],"preferred":[],"fitEvidence":[],"gaps":[],"interviewTopics":[],"sources":[{"title":"","url":""}]}]}}` },
  interviews: { label: '면접', description: '면접 일정, 유형, 준비 내용과 메모', prompt: `지금까지 이 대화에서 언급한 면접 일정과 준비 정보를 Folio용으로 정리해 줘. 예정된 면접과 이미 진행한 면접을 모두 포함해.\n\n${sharedRules}\n\n{"format":"folio-chat-import","version":1,"kind":"interviews","data":{"interviews":[{"company":"","role":"","date":"YYYY-MM-DD 또는 YYYY-MM-DDTHH:mm","type":"기술|인성|과제|기타","memo":"","prepared":0}]}}` },
};

export function parseImport(text: string, selected: ImportKind): CareerImport | ChatImport {
  const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as CareerImport | ChatImport;
  if (!value || value.version !== 1) throw new Error('지원하지 않는 버전입니다.');
  if (selected === 'career') {
    if (value.format !== 'folio-career-import') throw new Error('내 정보·커리어용 JSON이 아닙니다.');
    return value;
  }
  if (value.format !== 'folio-chat-import' || value.kind !== selected || !value.data || typeof value.data !== 'object') throw new Error(`${importPrompts[selected].label}용 JSON 형식이 아닙니다.`);
  for (const list of Object.values(value.data)) if (!Array.isArray(list)) throw new Error('data 안의 항목은 배열이어야 합니다.');
  return value;
}
