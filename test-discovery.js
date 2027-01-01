const { test } = require('node:test');
const assert = require('node:assert/strict');
const d = require('./lib/job-discovery');

const body = '담당 업무: Java와 Spring으로 API를 개발합니다. 자격 요건: Java 프로젝트 경험과 SQL 이해가 필요합니다. 우대 사항: Docker 운영 경험과 팀 협업을 우대합니다.';
function workspace() {
  return { profile: { role: 'Java', desiredLocation: '서울' }, jobs: [], applications: [], archivedApplications: [],
    careerFacts: [{ id: 'fact-1', category: 'project', title: 'API 프로젝트', description: 'Java API 개발', skills: ['Java', 'Spring'], status: 'verified', sensitive: false },
      { id: 'review', category: 'experience', title: '미확인 경력', status: 'review', sensitive: false, skills: ['Python'] },
      { id: 'private', category: 'profile', title: '전화번호', status: 'verified', sensitive: true, skills: [] }] };
}
const raw = (extra = {}) => d.newPosting({ company: '테스트 기업', title: 'Java 개발자', url: 'https://jobs.example.com/1', description: body, location: '서울', deadline: '2099-12-31', ...extra });

test('a posting carries its recommendation reason and five priority levels', () => {
  const item = raw({ recommendation: { reason: 'API 경험과 맞음', expectedGrade: 'A', careerLevel: 5, compensationLevel: 3, passLevel: 4, workLevel: 2, score: 82 } });
  assert.deepEqual(item.recommendation, { reason: 'API 경험과 맞음', expectedGrade: 'A', careerLevel: 5, compensationLevel: 3, passLevel: 4, workLevel: 2, score: 82 });
  assert.equal(raw({ recommendation: { careerGrade: 'B' } }).recommendation.expectedGrade, 'B', 'the old field name is read as the expected grade');
  assert.equal(item.deadline, '2099-12-31');
  assert.deepEqual(raw({ recommendation: { careerLevel: 0, expectedGrade: '' } }).recommendation, { reason: '' }, 'empty levels stay unset');
  assert.throws(() => raw({ recommendation: { careerLevel: 6 } }), /INVALID_POSTING/);
  assert.throws(() => raw({ recommendation: { expectedGrade: 'Z' } }), /INVALID_POSTING/);
  assert.throws(() => raw({ recommendation: { score: 120 } }), /INVALID_POSTING/);
  assert.throws(() => raw({ deadline: '다음 주' }), /INVALID_POSTING/);
  assert.throws(() => raw({ url: 'javascript:alert(1)' }), /INVALID_POSTING/);
  assert.throws(() => raw({ title: '' }), /INVALID_POSTING/);
});
test('dedupe keeps hidden state, recorded reason and different cycles', () => {
  const items = [];
  const first = d.mergePosting(items, raw({ recommendation: { reason: '처음 사유', careerLevel: 4 } })).item; first.hidden = true;
  const again = d.mergePosting(items, raw({ description: '짧음' }));
  assert.equal(again.added, false); assert.equal(first.hidden, true);
  assert.equal(first.description, body, 'a shorter body never replaces a full one');
  assert.equal(first.recommendation.reason, '처음 사유', 'a re-send without a reason keeps the recorded one');
  d.mergePosting(items, raw({ recommendation: { reason: '새 사유' } }));
  assert.equal(first.recommendation.reason, '새 사유', 'a new reason replaces the old one');
  assert.equal(d.mergePosting(items, raw({ deadline: '2099-06-30', url: 'https://jobs.example.com/2' })).added, true, 'another cycle is a new posting');
  const bot = d.newPosting({ company: '테스트 기업', title: 'Java 개발자', url: 'https://jobs.example.com/1?utm_source=bot', deadline: '2099-12-31', externalId: 'bot-1' }, 'bot');
  assert.equal(d.mergePosting(items, bot).added, false, 'the same vacancy from a bot merges');
  assert.equal(first.sources.length, 2);
});
test('registering saves the job and adds one application at 관심; rejection hides it', () => {
  const w = workspace(), state = d.ensureDiscovery(w);
  const a = d.mergePosting(state.items, raw({ recommendation: { reason: '맞음', careerLevel: 5, passLevel: 3 } })).item;
  const b = d.mergePosting(state.items, raw({ title: '영업 담당자', url: 'https://jobs.example.com/sales' })).item;
  assert.throws(() => d.decidePosting(w, b, { decision: 'maybe' }), /INVALID_DECISION/);
  assert.deepEqual(d.decidePosting(w, b, { decision: 'rejected', reasons: ['직무가 안 맞음', '직무가 안 맞음', ''], note: ' 영업 비중이 높음 ' }), { job: null, application: null });
  assert.equal(b.hidden, true); assert.deepEqual(b.decision.reasons, ['직무가 안 맞음']); assert.equal(b.decision.note, '영업 비중이 높음');
  const { job, application } = d.decidePosting(w, a, { decision: 'registered', reasons: ['직무가 잘 맞음'] });
  assert.equal(job.discoveryPostingId, a.id); assert.equal(a.savedJobId, job.id);
  assert.deepEqual(job.recommendation, { reason: '맞음', careerLevel: 5, passLevel: 3 });
  assert.equal(application.jobId, job.id); assert.equal(application.status, '관심');
  assert.equal(application.careerLevel, 5); assert.equal(application.passLevel, 3); assert.equal(application.nextDate, '2099-12-31');
  assert.equal(application.memo, '직무가 잘 맞음');
  assert.equal(d.postingView(w, a).applicationId, application.id);
  assert.equal(d.decidePosting(w, a, { decision: 'registered' }).application.id, application.id, 'registering again never duplicates the application');
  assert.equal(d.savePosting(w, a).id, job.id); assert.equal(w.jobs.length, 1); assert.equal(w.applications.length, 1);
});
test('company facts and posting contents are kept, merged and passed to the saved job', () => {
  const item = raw({ companyInfo: { summary: '결제 서비스 회사', jobplanetRating: '3.64', blindRating: 3.2, jobplanetUrl: 'https://www.jobplanet.co.kr/companies/1', industry: '' },
    details: { duties: '- 결제 API 개발\n• 정산 배치 운영', requirements: ['Java 3년', ''], preferred: ['Kafka 경험'], techStack: 'Java, Spring, Kafka' },
    facts: { salaryMin: 4800, salaryMax: '5500', salaryNote: '잡플래닛 평균', employmentType: '정규직', workStyle: '주 2회 재택', matchedRequirements: ['Java 3년'], missingRequirements: ['Kafka 운영'], hiringProcess: '서류\n코딩 테스트\n면접', openings: '' },
    recommendation: { reason: '맞음', score: 86, concerns: 'Kotlin 경험 부족' } });
  assert.deepEqual(item.facts, { salaryMin: 4800, salaryMax: 5500, salaryNote: '잡플래닛 평균', employmentType: '정규직', workStyle: '주 2회 재택', matchedRequirements: ['Java 3년'], missingRequirements: ['Kafka 운영'], hiringProcess: ['서류', '코딩 테스트', '면접'] });
  const kind = value => raw({ facts: { employmentType: value } }).facts;
  assert.deepEqual(kind('전환형 인턴'), { employmentType: '전환형 인턴' });
  assert.deepEqual(kind('인턴 (정규직 전환 가능)'), { employmentType: '전환형 인턴', employmentNote: '인턴 (정규직 전환 가능)' }, 'free text keeps its detail as the note');
  assert.deepEqual(kind('체험형 인턴 3개월'), { employmentType: '인턴', employmentNote: '체험형 인턴 3개월' });
  assert.deepEqual(kind('계약직 1년'), { employmentType: '계약직', employmentNote: '계약직 1년' });
  assert.deepEqual(kind('프리랜서'), { employmentType: '기타', employmentNote: '프리랜서' });
  assert.throws(() => raw({ facts: { salaryMin: 6000, salaryMax: 5000 } }), /INVALID_POSTING/);
  assert.deepEqual(raw({ facts: { experienceType: '경력', experienceMin: '3', experienceMax: 5 } }).facts, { experienceType: '경력', experienceMin: 3, experienceMax: 5 });
  assert.throws(() => raw({ facts: { experienceType: '인턴' } }), /INVALID_POSTING/);
  assert.throws(() => raw({ facts: { experienceMin: 5, experienceMax: 2 } }), /INVALID_POSTING/);
  assert.throws(() => raw({ facts: { salaryMin: 4800.5 } }), /INVALID_POSTING/);
  assert.deepEqual(item.companyInfo, { summary: '결제 서비스 회사', jobplanetRating: 3.6, blindRating: 3.2, jobplanetUrl: 'https://www.jobplanet.co.kr/companies/1' });
  assert.deepEqual(item.details, { duties: ['결제 API 개발', '정산 배치 운영'], requirements: ['Java 3년'], preferred: ['Kafka 경험'], techStack: ['Java', 'Spring', 'Kafka'] });
  assert.equal(item.recommendation.score, 86); assert.equal(item.recommendation.concerns, 'Kotlin 경험 부족');
  assert.throws(() => raw({ companyInfo: { blindRating: 7 } }), /INVALID_POSTING/);
  assert.throws(() => raw({ companyInfo: { blindUrl: 'javascript:alert(1)' } }), /INVALID_POSTING/);
  const items = [], first = d.mergePosting(items, item).item;
  d.mergePosting(items, raw());
  assert.equal(first.companyInfo.summary, '결제 서비스 회사', 'a re-send without company facts keeps them');
  const w = workspace(); w.discovery = { items };
  const job = d.savePosting(w, first);
  assert.equal(job.companyAnalysis.overview, '결제 서비스 회사');
  assert.deepEqual(job.companyAnalysis.preferred, ['Kafka 경험']);
  assert.deepEqual(job.companyAnalysis.fitEvidence, ['Java 3년']);
  assert.deepEqual(job.companyAnalysis.gaps, ['Kafka 운영', 'Kotlin 경험 부족']);
  assert.deepEqual(job.companyAnalysis.sources, [{ title: '잡플래닛', url: 'https://www.jobplanet.co.kr/companies/1' }]);
  assert.deepEqual(job.skills, ['Java', 'Spring', 'Kafka']);
});
test('tags are cleaned, kept on re-send and replaced only when set', () => {
  const item = raw({ tags: ['#재택', '재택', '스타트업', ' ', 'x'.repeat(40)] });
  assert.deepEqual(item.tags, ['재택', '스타트업', 'x'.repeat(30)]);
  assert.throws(() => raw({ tags: '재택' }), /INVALID_POSTING/);
  const items = [], first = d.mergePosting(items, raw({ tags: ['재택'] })).item;
  d.mergePosting(items, raw({ tags: ['1순위', '재택'] }));
  assert.deepEqual(first.tags, ['재택', '1순위'], 'a re-send adds tags and never drops the user ones');
  d.mergePosting(items, raw());
  assert.deepEqual(first.tags, ['재택', '1순위']);
  d.setTags(first, ['스타트업']); assert.deepEqual(first.tags, ['스타트업']);
  d.setTags(first, []); assert.equal(first.tags, undefined);
  assert.equal(d.mergePosting([], raw()).item.tags, undefined, 'no empty tag list is stored');
});
test('a deleted posting is gone and is not added again', () => {
  const w = workspace(), state = d.ensureDiscovery(w);
  const item = d.mergePosting(state.items, raw()).item;
  d.deletePosting(state, item);
  assert.equal(state.items.length, 0);
  assert.equal(d.isDeletedPosting(state, raw()), true);
  assert.equal(d.isDeletedPosting(state, raw({ url: 'https://jobs.example.com/1?utm_source=x', externalId: 'other' })), true, 'same canonical link and title');
  assert.equal(d.isDeletedPosting(state, raw({ url: 'https://jobs.example.com/other' })), false);
});
test('rejected or archived applications suppress the recommendation', () => {
  const w = workspace(), item = d.mergePosting(d.ensureDiscovery(w).items, raw()).item;
  const job = d.savePosting(w, item);
  w.applications.push({ id: 'a', jobId: job.id, status: '불합격' }); assert.equal(d.postingView(w, item).suppressed, true);
  w.applications = []; w.archivedApplications.push({ id: 'a', jobId: job.id, status: '관심' }); assert.equal(d.postingView(w, item).suppressed, true);
  assert.deepEqual(d.postingView({ ...workspace(), archivedApplications: [] }, item).matchedKeywords, ['Java', 'Spring']);
});

test('삭제 보완 · 같은 출처 ID 또는 주소와 제목이 모두 일치할 때만 추천 차단', () => {
  const state = d.ensureDiscovery(workspace());
  const url = 'https://example.org/careers';
  const item = d.mergePosting(state.items, raw({ url:url+'#engine', title:'엔진 개발', externalId:'engine' })).item;
  d.deletePosting(state, item);
  const resent = extra => d.isDeletedPosting(state, raw({ url:url+'?utm_source=test#sales', title:'영업 담당', externalId:'sales', ...extra }));
  assert.equal(resent({}), false);
  assert.equal(resent({ title:'엔진 개발' }), true);
  assert.equal(resent({ title:'엔진 개발', url:url+'/other' }), false);
  assert.equal(resent({ url:url+'/other', externalId:'engine' }), true);
});

test('삭제 보완 · 제목 없는 옛 주소는 무시하고 옛 출처 기록은 그대로 적용', () => {
  const state = { deleted:[{ key:'url:https://jobs.example.com/1' }, { key:'manual:old' }] };
  const before = structuredClone(state);
  assert.equal(d.isDeletedPosting(state, raw({ externalId:'fresh' })), false);
  assert.equal(d.isDeletedPosting(state, raw({ externalId:'old', url:'https://example.org/new' })), true);
  assert.deepEqual(state,before);
});

test('결정 시각이 없는 숨긴 추천과 같은 시각의 연속 수정도 보호한다',()=>{
  const w=workspace(), item=raw();
  item.hidden=true;
  assert.throws(()=>d.decidePosting(w,item,{decision:'registered'}),/POSTING_REJECTED/);
  assert.deepEqual([w.jobs,w.applications],[[],[]]);
  item.hidden=false;
  item.decision={kind:'registered',reasons:['이전 이유'],note:'본문',decidedAt:'2098-01-01T00:00:00.000Z'};
  const edit={decision:'registered',expectedDecidedAt:item.decision.decidedAt,replaceDetails:true,reasons:[],note:'본문'};
  d.decidePosting(w,item,edit);
  assert.deepEqual([w.jobs,w.applications],[[],[]]);
  assert.deepEqual(item.decision.reasons,[]);
  assert.ok(item.decision.decidedAt>edit.expectedDecidedAt);
  assert.throws(()=>d.decidePosting(w,item,{...edit,note:''}),/DECISION_CHANGED/);
  assert.equal(item.decision.note,'본문');
});

test('같은 관심 요청은 보관한 지원을 다시 만들지 않고 잘못된 시각이나 숨김을 무시하지 않는다',()=>{
  const w=workspace(), item=d.mergePosting(d.ensureDiscovery(w).items,raw()).item;
  const decision='registered';
  const {job,application}=d.decidePosting(w,item,{decision});
  application.status='전형 진행';
  application.memo='작성 중인 지원서';
  w.archivedApplications.push(w.applications.pop());
  const before=structuredClone(w);
  for(const expectedDecidedAt of ['',undefined,item.decision.decidedAt]){
    const result=d.decidePosting(w,item,{decision,expectedDecidedAt});
    assert.equal(result.job.id,job.id);
    assert.equal(result.application,null);
  }
  assert.throws(()=>d.decidePosting(w,item,{decision,expectedDecidedAt:0}),/INVALID_DECISION_TIME/);
  assert.deepEqual(w,before);
  item.hidden=true;
  assert.throws(()=>d.decidePosting(w,item,{decision,expectedDecidedAt:''}),/POSTING_REJECTED/);
});
