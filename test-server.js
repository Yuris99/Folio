const { spawn } = require('child_process');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const port = 4187;
const base = `http://127.0.0.1:${port}`;
const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(),'folio-test-'));
const testRelease = '0123456789abcdef0123456789abcdef01234567';
const server = spawn(process.execPath, ['server.js'], { cwd:__dirname, env:{...process.env,FOLIO_TEST:'1',APP_ORIGIN:base,PORT:String(port),NODE_ENV:'development',FOLIO_DATA_DIR:testDataDir,FOLIO_RELEASE:testRelease,GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:''}, stdio:['ignore','pipe','pipe'] });

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function stopServer(){
  if(server.exitCode!==null)return;
  const exited=new Promise(resolve=>server.once('exit',resolve));
  server.kill('SIGTERM');
  await Promise.race([exited,wait(3000)]);
}
async function ready() {
  for(let i=0;i<30;i++) { try { const r=await fetch(`${base}/api/v1/health`); if(r.ok)return; } catch {} await wait(100); }
  throw new Error('server did not start');
}
async function json(path, options={}, cookie='') {
  const response=await fetch(`${base}${path}`,{...options,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(options.headers||{})}});
  const data=response.status===204?null:await response.json();
  return {response,data};
}

async function checkApplicationReads(callTool, cookie, userId) {
  const past = '2025-01-10', future = '2099-04-01';
  const document = { name: '서류 마감', date: past, status: '예정' };
  const done = { ...document, status: '완료' };
  const interview = { name: '1차 면접', date: future, status: '예정' };
  const failed = { name: '1차 면접', date: past, status: '완료', result: '불합격' };
  const pending = { name: '1차 면접', status: '예정', date: '', dateTbd: true };
  const aptitude = { ...failed, name: '인적성 검사' };
  const sameName = { ...done, name: '면접' };
  const task = { ...pending, name: '과제' };
  const cancelled = { ...interview, status: '취소' };
  const stored = id => {
    const db = JSON.parse(fs.readFileSync(path.join(testDataDir, 'db.json'), 'utf8'));
    return db.users[userId].workspace.applications.find(item => item.id === id);
  };
  const summary = item => [item.nextProcess, item.next, item.nextDate];
  let checked = 0;
  const batch = [];
  async function verify(label, id, expected) {
    const before = stored(id);
    const [name, date] = expected || [before.nextProcess, before.nextDate];
    const detail = (await callTool('folio_get', { section: 'applications', id })).structuredContent;
    const after = stored(id);
    assert.deepEqual(summary(after), summary(before), label + ' 상세 조회 뒤 저장값');
    assert.deepEqual(summary(detail), [name, expected ? name : before.next, date], label + ' 상세');
    // Compute past steps for display only.
    const steps = before.processSteps.map((step, i) => {
      if (step.date !== past || step.dateTbd || ['완료', '취소'].includes(step.status)) return step;
      return { ...step, status: '완료' };
    });
    assert.deepEqual(after, before, label + ' 조회는 단계를 변경하지 않음');
    assert.deepEqual(detail.processSteps, steps, label);
    batch.push({ label, id, after, steps, name: name || before.next || '', date });
  }
  async function verifyBatch() {
    const list = (await callTool('folio_list', { section: 'applications' })).structuredContent.items;
    const active = (await callTool('folio_overview')).structuredContent.activeApplications;
    const bootstrap = (await json('/api/v1/bootstrap', {}, cookie)).data.data;
    for (const { label, id, after, steps, name, date } of batch) {
      for (const rows of [list, active]) {
        const row = rows.find(item => item.id === id);
        if (rows === active && after.status === '불합격') assert.equal(row, undefined, label);
        else assert.deepEqual([row.nextProcess, row.nextDate], [name, date], label + ' 목록·현황');
      }
      assert.deepEqual(bootstrap.applications.find(item => item.id === id), { ...after, processSteps: steps }, label + ' 화면 조회');
      assert.deepEqual(stored(id), after, label + ' 다시 조회한 뒤 저장값');
      checked++;
    }
    batch.length = 0;
  }

  // Review cases and boundary conditions. Unless specified, display the original name and date.
  const cases = [
    ['불합격 뒤 면접', '불합격', aptitude.name, past, [done, aptitude, pending]],
    ['불합격 날짜 없음', '불합격', failed.name, '', [failed]],
    ['서류 불합격', '불합격', done.name, past, [done]],
    ['불합격 자동 완료', '불합격', failed.name, past, [{ ...interview, date: past }]],
    ['불합격 날짜만', '불합격', '', past, [done, pending]],
    ['탈락', '탈락', done.name, past, [done, pending]],
    ...['합격', '결과 대기'].map(status => [status, status, '최종 면접', past, [{ ...done, name: '최종 면접' }]]),
    ['불합격 자유 문구', '불합격', '미제출로 종료', '', [document]],
    ['진행 자유 문구', '전형 진행', '처우협의 (확인 필요)', future, [document]],
    ['배열 밖 면접', '전형 진행', interview.name, future, [document]],
    ['날짜 없는 재면접', '전형 진행', '1차 면접', '', [{ ...done, name: '1차 면접' }, task], [task.name, '']],
    ['동명 미정', '전형 진행', '면접', future, [sameName, { ...pending, name: '면접' }]],
    ['동명 예정', '전형 진행', '면접', future, [sameName, task, { ...interview, name: '면접' }], [task.name, '']],
    ['상시', '전형 진행', document.name, past, [document]],
    ['자동 완료', '전형 진행', document.name, past, [document, interview], [interview.name, future]],
    ['새로 불합격 처리', '불합격', interview.name, future,
      [{ ...interview, status: '완료', result: '불합격' }, { ...pending, name: '2차 면접' }]],
    ['동명 진행 중', '전형 진행', '면접', past, [sameName, task, { ...pending, name: '면접', status: '진행 중' }]],
    ['동명 예정 날짜 일치', '전형 진행', '면접', '', [sameName, task, { ...pending, name: '면접' }], [task.name, '']],
    ['완료 아닌 취소', '전형 진행', cancelled.name, future, [cancelled, task], [task.name, '']],
    ['취소만 남음', '전형 진행', done.name, past, [done, cancelled]],
    ['취소 건너뛰기', '전형 진행', done.name, '', [done, cancelled, task], [task.name, '']],
    ['진행 중 우선', '전형 진행', done.name, past, [done, interview, { ...task, date: past, status: '진행 중' }], [task.name, '']],
    ['옛 기록', '전형 진행', done.name, past, []],
    ['정확한 이름만', '전형 진행', done.name + ' ', past, [done, interview], [interview.name, future]],
    ['날짜만 일치', '전형 진행', '', past, [done, interview], [interview.name, future]],
    ['종료 뒤 비어 있음', '불합격', '', '', [document, interview]],
    ...['포기', '마감', '합격'].map(status =>
      [status + ' 뒤 예정', status, done.name, past, [done, interview]]),
    ...['결과 대기', '처우 협의', '미등록 상태'].map(status =>
      [status + ' 뒤 예정', status, done.name, past, [done, interview], [interview.name, future]]),
    ...['관심', '지원 준비', '작성 중', '서류 준비', '지원 완료', '서류 통과', '면접'].map(status =>
      [status + ' 뒤 예정', status, done.name, past, [done, interview], [interview.name, future]])
  ];
  for (const [company, status, nextProcess, nextDate, processSteps, expected] of cases) {
    const payload = { company, role: '기획', status, nextProcess, nextDate, processSteps, alwaysOpen: company === '상시' };
    const { id } = (await json('/api/v1/applications', { method: 'POST', body: JSON.stringify(payload) }, cookie)).data.data;
    assert.deepEqual(summary(stored(id)), [nextProcess, nextProcess, nextDate], company);
    await verify(company, id, expected);
  }
  await verifyBatch();

  // Writes return what was saved, even when the following read shows a different upcoming step.
  for (const [company, nextProcess, nextDate, processSteps, expected] of [
    ['면접 직접 입력', interview.name, future, [document]],
    ['재면접', interview.name, future, [{ ...done, name: interview.name }, task], [task.name, '']],
    ['저장 직후 자동 완료', document.name, past, [document, interview], [interview.name, future]]
  ]) {
    const saved = (await callTool('folio_save_application', { company, role: '기획', status: '전형 진행',
      nextProcess, nextDate, processSteps })).structuredContent;
    assert.deepEqual([saved.nextProcess, saved.nextDate], [nextProcess, nextDate], company);
    assert.deepEqual(summary(stored(saved.id)), [nextProcess, nextProcess, nextDate], company);
    await verify(company, saved.id, expected);
  }
  const created = (await callTool('folio_save_application', { company: '상태만 변경', role: '기획', status: '전형 진행',
    nextProcess: document.name, nextDate: past, processSteps: [document, interview] })).structuredContent;
  const closed = (await callTool('folio_save_application', { id: created.id, status: '불합격' })).structuredContent;
  assert.deepEqual([closed.status, closed.nextProcess, closed.nextDate], ['불합격', document.name, past]);
  await verify('MCP로 불합격 처리', created.id);
  for (const result of ['합격', '불합격']) {
    const { id } = (await callTool('folio_save_application', { company: '단계 넘기기 ' + result,
      role: '기획', status: '전형 진행', processSteps: [interview, task] })).structuredContent;
    const advanced = (await callTool('folio_advance_application', { id, result })).structuredContent;
    const next = result === '합격' ? { name: task.name, date: '' } : null;
    assert.deepEqual(advanced.next, next);
    assert.deepEqual(summary(stored(id)), [next?.name || '', next?.name || '', '']);
    await verify('MCP 단계 넘기기 ' + result, id);
  }
  await verifyBatch();
  console.log('PASS application reads and stored values:', checked);
}

(async()=>{
  try {
    await ready();
    const health=await json('/api/v1/health');
    assert.equal(health.response.status,200);
    assert.deepEqual(Object.keys(health.data.data).sort(),['demo','googleConfigured','release','status']);
    assert.equal(health.data.data.status,'ok');
    assert.equal(health.data.data.release,testRelease);
    assert.equal(health.response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(health.response.headers.get('x-frame-options'),'DENY');
    assert.match(health.response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.equal(health.response.headers.get('cache-control'),'no-store');

    const unauthenticated=await json('/api/v1/bootstrap');
    assert.equal(unauthenticated.response.status,401);
    const privateFile=await fetch(`${base}/.data/db.json`);
    assert.equal(privateFile.status,404);

    const login=await fetch(`${base}/api/v1/auth/google?returnTo=${encodeURIComponent(base+'/')}`,{redirect:'manual'});
    assert.equal(login.status,302);
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.deepEqual((await json('/api/v1/bootstrap',{},cookie)).data.data.preferences,{scoring:'off',stages:'simple'});
    assert.equal((await json('/api/v1/preferences',{method:'PUT',body:'{}'},cookie)).response.status,400);
    const preferences={scoring:'junior',stages:'korean'};
    assert.deepEqual((await json('/api/v1/preferences',{method:'PUT',body:JSON.stringify(preferences)},cookie)).data.data,preferences);
    assert.ok(cookie.startsWith('folio_session='));

    const session=await json('/api/v1/auth/session',{},cookie);
    assert.equal(session.response.status,200);
    assert.equal(session.data.data.email,'demo@folio.local');

    const bootstrap=await json('/api/v1/bootstrap',{},cookie);
    assert.equal(bootstrap.response.status,200);
    const initialDiscovery=await json('/api/v1/discovery/status',{},cookie);
    assert.equal('bot' in initialDiscovery.data.data,false,'the bot key status is gone');
    assert.equal('preferences' in initialDiscovery.data.data,false,'automatic collection settings are gone');
    for(const removed of ['/api/v1/discovery/collect','/api/v1/discovery/preferences']){
      const gone=await json(removed,{method:removed.endsWith('collect')?'POST':'PUT',body:'{}'},cookie);
      assert.notEqual(gone.response.status,200,`${removed} no longer exists`);
    }
    const newPostingPayload={company:'추천 회사',title:'Java 개발자',url:'https://jobs.example.com/backend',description:'Java와 Spring으로 API를 개발합니다. '.repeat(8),location:'서울',deadline:'2099-12-31',recommendation:{reason:'API 경험과 맞음',careerGrade:'A',careerLevel:5,passLevel:4}};
    const newPosting=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify(newPostingPayload)},cookie);
    assert.equal(newPosting.response.status,201);
    assert.equal(newPosting.data.data.recommendation.reason,'API 경험과 맞음');
    assert.equal(newPosting.data.data.recommendation.careerLevel,5);
    const postingId=newPosting.data.data.id;
    const invalidLevel=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify({...newPostingPayload,url:'https://jobs.example.com/x',recommendation:{careerLevel:9}})},cookie);
    assert.equal(invalidLevel.response.status,400);
    const duplicatePosting=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify(newPostingPayload)},cookie);
    assert.equal(duplicatePosting.response.status,200);
    assert.equal(duplicatePosting.data.data.id,postingId);
    const removedAnalysis=await json(`/api/v1/discovery/postings/${postingId}/analysis-input`,{},cookie);
    assert.notEqual(removedAnalysis.response.status,200,'ChatGPT analysis input is gone');
    const hiddenPosting=await json(`/api/v1/discovery/postings/${postingId}`,{method:'PATCH',body:JSON.stringify({hidden:true})},cookie);
    assert.equal(hiddenPosting.data.data.hidden,true);
    const beforeSaving=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    const savedPosting=await json(`/api/v1/discovery/postings/${postingId}/save`,{method:'POST'},cookie);
    const savedPostingAgain=await json(`/api/v1/discovery/postings/${postingId}/save`,{method:'POST'},cookie);
    assert.equal(savedPosting.data.data.id,savedPostingAgain.data.data.id);
    assert.equal(savedPosting.data.data.recommendation.reason,'API 경험과 맞음','the saved job keeps the reason and levels');
    const afterSaving=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.equal(afterSaving.applications.length,beforeSaving.applications.length);
    assert.equal(afterSaving.tasks.length,beforeSaving.tasks.length);
    assert.equal(afterSaving.interviews.length,beforeSaving.interviews.length);
    assert.equal(afterSaving.discovery.items[0].hidden,true);
    const recollectedDeletedPosting=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify(newPostingPayload)},cookie);
    assert.equal(recollectedDeletedPosting.data.data.id,postingId);
    assert.equal(recollectedDeletedPosting.data.data.hidden,true,'adding again cannot revive a rejected recommendation');
    const restoredPosting=await json(`/api/v1/discovery/postings/${postingId}`,{method:'PATCH',body:JSON.stringify({hidden:false})},cookie);
    assert.equal(restoredPosting.data.data.hidden,false);
    const restoredDiscoveryWorkspace=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.equal(restoredDiscoveryWorkspace.jobs.length,afterSaving.jobs.length,'rejecting and restoring a recommendation preserves saved jobs');
    assert.equal(restoredDiscoveryWorkspace.discovery.items.find(item=>item.id===postingId).hidden,false,'restoration persists across reload');
    const rejectedPosting=await json(`/api/v1/discovery/postings/${postingId}/decision`,{method:'POST',body:JSON.stringify({decision:'rejected',reasons:['근무 지역'],note:'지방 근무'})},cookie);
    assert.equal(rejectedPosting.response.status,200);
    assert.equal(rejectedPosting.data.data.posting.hidden,true);
    assert.equal(rejectedPosting.data.data.posting.decision.note,'지방 근무');
    const invalidDecision=await json(`/api/v1/discovery/postings/${postingId}/decision`,{method:'POST',body:JSON.stringify({decision:'later'})},cookie);
    assert.equal(invalidDecision.response.status,400);
    // Postings come in through the signed-in app; the expected preference grade stays a guess.
    const crossOriginPosting=await json('/api/v1/discovery/postings',{method:'POST',headers:{Origin:'https://untrusted.example'},body:JSON.stringify({title:'백엔드 신입',url:'https://jobs.example.com/bot-1'})},cookie);
    assert.equal(crossOriginPosting.response.status,403);
    const botAdd=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify({company:'봇 회사',title:'백엔드 신입',url:'https://jobs.example.com/bot-1',deadline:'2099-11-30',recommendation:{reason:'Spring 경험',expectedGrade:'A',careerLevel:4,score:77}})},cookie);
    assert.equal(botAdd.response.status,201);
    assert.equal(botAdd.data.data.recommendation.expectedGrade,'A');
    assert.equal(botAdd.data.data.recommendation.careerGrade,undefined,'a recommendation never sets the grade the user decides');
    const registered=await json(`/api/v1/discovery/postings/${botAdd.data.data.id}/decision`,{method:'POST',body:JSON.stringify({decision:'registered',reasons:['직무가 잘 맞음']})},cookie);
    assert.equal(registered.data.data.application.status,'관심','registering adds an application at 관심');
    assert.equal(registered.data.data.posting.applicationId,registered.data.data.application.id);
    const deletable=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify({company:'지울 회사',title:'지울 공고',url:'https://jobs.example.com/delete-me'})},cookie);
    const deletedPosting=await json(`/api/v1/discovery/postings/${deletable.data.data.id}`,{method:'DELETE'},cookie);
    assert.equal(deletedPosting.response.status,204);
    assert.equal((await json('/api/v1/discovery/status',{},cookie)).data.data.items.some(item=>item.id===deletable.data.data.id),false);
    const readded=await json('/api/v1/discovery/postings',{method:'POST',body:JSON.stringify({company:'지울 회사',title:'지울 공고',url:'https://jobs.example.com/delete-me'})},cookie);
    assert.equal(readded.response.status,409,'a deleted posting is not added again');
    const tagged=await json(`/api/v1/discovery/postings/${botAdd.data.data.id}`,{method:'PATCH',body:JSON.stringify({tags:['재택','#1순위']})},cookie);
    assert.deepEqual(tagged.data.data.tags,['재택','1순위']);
    assert.equal(tagged.data.data.hidden,false,'setting tags leaves the rejection state alone');
    assert.equal((await json(`/api/v1/discovery/postings/${botAdd.data.data.id}`,{method:'PATCH',body:JSON.stringify({})},cookie)).response.status,400);
    assert.equal((await json('/api/v1/bot-token',{method:'POST'},cookie)).response.status,404,'the bot key route is gone');
    const privateDiscovery=await json('/api/v1/discovery/status');
    assert.equal(privateDiscovery.response.status,401);
    assert.ok(Array.isArray(bootstrap.data.data.applications));

    const profile=await json('/api/v1/profile',{method:'PUT',body:JSON.stringify({
      name:'테스트 사용자',
      role:'Frontend Developer',
      summary:'사용자 문제를 해결하는 개발자',
      educations:[{school:'테스트대학교',major:'컴퓨터공학',startDate:'2020-03',endDate:'2026-02'}],
      experiences:[{company:'테스트 회사',position:'개발자',description:'제품 개발'}],
      projects:[{name:'Folio',role:'Frontend',tech:'JavaScript'}],
      certifications:[{name:'정보처리기사',issuer:'한국산업인력공단'}]
    })},cookie);
    assert.equal(profile.data.data.name,'테스트 사용자');
    assert.equal(profile.data.data.educations[0].major,'컴퓨터공학');
    assert.equal(profile.data.data.experiences[0].company,'테스트 회사');

    const careerSource=await json('/api/v1/career-sources',{method:'POST',body:JSON.stringify({name:'텍스트 이력서',type:'resume',rawText:'테스트 회사에서 React 제품 개발과 성능 개선을 담당했습니다.'})},cookie);
    assert.equal(careerSource.response.status,201);
    const sourceId=careerSource.data.data.id;
    const stored=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.deepEqual(stored.careerFacts,[]);
    assert.equal(stored.careerSources[0].rawText,'테스트 회사에서 React 제품 개발과 성능 개선을 담당했습니다.');
    assert.equal((await json(`/api/v1/career-sources/${sourceId}/extract`,{method:'POST'},cookie)).response.status,404);
    const draft=await json('/api/v1/career-facts',{method:'POST',body:JSON.stringify({title:'제품 개발',sourceIds:[sourceId]})},cookie);
    assert.equal(draft.data.data.status,'review');
    const careerFactId=draft.data.data.id;
    const verifiedFact=await json(`/api/v1/career-facts/${careerFactId}`,{method:'PATCH',body:JSON.stringify({status:'verified',title:'React 제품 개발'})},cookie);
    assert.equal(verifiedFact.data.data.status,'verified');
    assert.equal(verifiedFact.data.data.title,'React 제품 개발');
    assert.deepEqual(verifiedFact.data.data.sourceIds,[sourceId]);
    const manualFact=await json('/api/v1/career-facts',{method:'POST',body:JSON.stringify({category:'project',title:'Folio',organization:'개인 프로젝트',period:'2026',description:'커리어 데이터 관리',achievements:'LLM용 데이터 정리',skills:['React'],sourceIds:[],status:'verified',sensitive:false})},cookie);
    assert.equal(manualFact.response.status,201);
    assert.equal(manualFact.data.data.title,'Folio');

    const created=await json('/api/v1/applications',{method:'POST',body:JSON.stringify({company:'테스트 회사',role:'개발자',status:'작성 중',considering:true,deadline:'2026-09-01',next:'지원서 작성',applicationFitScore:99,compensationScore:99,companyScore:99})},cookie);
    assert.equal(created.response.status,201);
    assert.equal(created.data.data.applicationFitScore,25);
    assert.equal(created.data.data.compensationScore,15);
    assert.equal(created.data.data.companyScore,5);
    assert.equal(created.data.data.considering,true);
    const applicationId=created.data.data.id;
    const notionUrl='https://www.notion.so/folio-application';
    await json(`/api/v1/applications/${applicationId}`,{method:'PATCH',body:JSON.stringify({notionUrl})},cookie);
    const withNotion=await json('/api/v1/bootstrap',{},cookie);
    const linkedJob=withNotion.data.data.jobs.find(item=>item.id===created.data.data.jobId);
    assert.equal(linkedJob.notionUrl,notionUrl);
    await json(`/api/v1/jobs/${linkedJob.id}`,{method:'PATCH',body:JSON.stringify({notionUrl:''})},cookie);
    const withoutNotion=await json('/api/v1/bootstrap',{},cookie);
    assert.equal(withoutNotion.data.data.jobs.find(item=>item.id===linkedJob.id).notionUrl,'');


    const updated=await json(`/api/v1/applications/${applicationId}`,{method:'PATCH',body:JSON.stringify({status:'지원 완료'})},cookie);
    assert.equal(updated.data.data.status,'지원 완료');
    await json(`/api/v1/applications/${applicationId}`,{method:'PATCH',body:JSON.stringify({processSteps:[{id:'past-step',name:'지난 전형',date:'2020-01-01T09:00',status:'예정'},{id:'unknown-step',name:'일정 미정 전형',date:'',dateTbd:true,status:'예정'}]})},cookie);
    const completedBootstrap=await json('/api/v1/bootstrap',{},cookie);
    const completedApplication=completedBootstrap.data.data.applications.find(item=>item.id===applicationId);
    assert.equal(completedApplication.processSteps[0].status,'완료');
    assert.equal(completedApplication.processSteps[1].status,'예정');
    assert.deepEqual([completedApplication.nextProcess,completedApplication.next,completedApplication.nextDate],['지원서 작성','지원서 작성','']);

    const rejected=await json('/api/v1/applications/'+applicationId,{method:'PATCH',body:JSON.stringify({status:'불합격',rejectionReason:'직무 경험 부족 — 다음 지원 전 보완',memo:'기존 메모 유지'})},cookie);
    assert.equal(rejected.data.data.rejectionReason,'직무 경험 부족 — 다음 지원 전 보완');
    const rejectionReload=(await json('/api/v1/bootstrap',{},cookie)).data.data.applications.find(item=>item.id===applicationId);
    assert.equal(rejectionReload.status,'불합격');
    assert.equal(rejectionReload.memo,'기존 메모 유지');
    assert.equal(rejectionReload.rejectionReason,rejected.data.data.rejectionReason);
    await json('/api/v1/applications/'+applicationId,{method:'PATCH',body:JSON.stringify({status:completedApplication.status})},cookie);


    assert.equal((await json('/api/v1/vault-notes',{method:'POST',body:'{}'},cookie)).response.status,404);
    assert.equal((await json('/api/v1/consultations',{method:'POST',body:'{}'},cookie)).response.status,404);
    assert.equal((await json('/api/v1/documents',{method:'POST',body:'{}'},cookie)).response.status,404);
    assert.equal((await json('/api/v1/ai/documents/generate',{method:'POST',body:'{}'},cookie)).response.status,404);
    assert.equal((await json('/api/v1/tasks',{method:'POST',body:'{}'},cookie)).response.status,404);
    const interview=await json('/api/v1/interviews',{method:'POST',body:JSON.stringify({company:'테스트 회사',role:'개발자',date:'2026-09-03',type:'기술 면접',memo:'온라인'})},cookie);
    assert.equal(interview.response.status,201);
    const interviewUpdated=await json(`/api/v1/interviews/${interview.data.data.id}`,{method:'PATCH',body:JSON.stringify({memo:'본사 방문'})},cookie);
    assert.equal(interviewUpdated.data.data.memo,'본사 방문');

    const job=await json('/api/v1/jobs',{method:'POST',body:JSON.stringify({company:'AI 회사',role:'Frontend',description:'React와 TypeScript 협업 경험',deadline:'2026-09-02',alwaysOpen:true,skills:[]})},cookie);
    assert.equal(job.data.data.alwaysOpen,true);
    assert.equal(job.data.data.deadline,'');
    const analysis=await json('/api/v1/ai/jobs/analyze',{method:'POST',body:JSON.stringify({description:'React와 TypeScript 협업 경험'})},cookie);
    assert.equal(analysis.response.status,404);



    const invalidFile=await json('/api/v1/files',{method:'POST',body:JSON.stringify({name:'fake.pdf',type:'application/pdf',data:`data:application/pdf;base64,${Buffer.from('not-a-pdf').toString('base64')}`})},cookie);
    assert.equal(invalidFile.response.status,415);

    const file=await json('/api/v1/files',{method:'POST',body:JSON.stringify({name:'resume.pdf',type:'application/pdf',data:`data:application/pdf;base64,${Buffer.from('%PDF-test').toString('base64')}`})},cookie);
    assert.equal(file.response.status,201);
    const downloaded=await fetch(`${base}/api/v1/files/${file.data.data.id}`,{headers:{Cookie:cookie}});
    assert.equal(downloaded.status,200);
    assert.equal(await downloaded.text(),'%PDF-test');

    const exported=await json('/api/v1/account/export',{},cookie);
    assert.equal(exported.response.status,200);
    assert.equal(exported.data.data.format,'folio-export');
    assert.equal(exported.data.data.version,1);
    assert.equal(exported.data.data.workspace.attachments[0].name,'resume.pdf');
    assert.equal('storageName' in exported.data.data.workspace.attachments[0],false);
    assert.match(exported.response.headers.get('content-disposition'),/attachment/);

    const pngBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xw2jWQAAAABJRU5ErkJggg==','base64');
    const mismatchedImage=await json('/api/v1/files',{method:'POST',body:JSON.stringify({name:'clipboard-image.jpg',type:'image/jpeg',data:`data:image/jpeg;base64,${pngBytes.toString('base64')}`})},cookie);
    assert.equal(mismatchedImage.response.status,201);
    assert.equal(mismatchedImage.data.data.type,'image/png');
    const renamedImage=await json(`/api/v1/files/${mismatchedImage.data.data.id}`,{method:'PATCH',body:JSON.stringify({name:'캡처 이미지.png'})},cookie);
    assert.equal(renamedImage.response.status,200);
    assert.equal(renamedImage.data.data.name,'캡처 이미지.png');
    const dibBytes=Buffer.alloc(44);dibBytes.writeUInt32LE(40,0);dibBytes.writeInt32LE(1,4);dibBytes.writeInt32LE(1,8);dibBytes.writeUInt16LE(1,12);dibBytes.writeUInt16LE(32,14);dibBytes.writeUInt32LE(4,20);
    const clipboardDib=await json('/api/v1/files',{method:'POST',body:JSON.stringify({name:'clipboard-capture.png',type:'image/png',data:`data:image/png;base64,${dibBytes.toString('base64')}`})},cookie);
    assert.equal(clipboardDib.response.status,201);
    assert.equal(clipboardDib.data.data.type,'image/bmp');

    const removed=await json(`/api/v1/applications/${applicationId}`,{method:'DELETE'},cookie);
    assert.equal(removed.response.status,204);
    const archivedWorkspace=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.equal(archivedWorkspace.applications.some(item=>item.id===applicationId),false);
    assert.ok(archivedWorkspace.jobs.some(item=>item.id===linkedJob.id));
    const archivedApplication=archivedWorkspace.archivedApplications.find(item=>item.id===applicationId);
    assert.equal(archivedApplication.status,completedApplication.status);
    assert.deepEqual(archivedApplication.processSteps,[
      {id:'past-step',name:'지난 전형',date:'2020-01-01T09:00',status:'예정'},
      {id:'unknown-step',name:'일정 미정 전형',date:'',dateTbd:true,status:'예정'}
    ]);
    assert.equal(archivedApplication.applicationFitScore,25);
    assert.equal((await json('/api/v1/account/export',{},cookie)).data.data.workspace.archivedApplications[0].id,applicationId);
    const restoreUrl='/api/v1/applications/'+applicationId+'/restore';
    const restored=await json(restoreUrl,{method:'POST'},cookie);
    assert.equal(restored.response.status,200);
    assert.equal(restored.data.data.id,applicationId);
    assert.equal(restored.data.data.rejectionReason,'직무 경험 부족 — 다음 지원 전 보완');
    assert.deepEqual(restored.data.data.processSteps,archivedApplication.processSteps);
    const restoredWorkspace=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.ok(restoredWorkspace.applications.some(item=>item.id===applicationId));
    assert.equal(restoredWorkspace.archivedApplications.length,0);
    assert.equal((await json(restoreUrl,{method:'POST'},cookie)).response.status,404);
    await json('/api/v1/applications/'+applicationId,{method:'DELETE'},cookie);
    const replacement=await json('/api/v1/applications',{method:'POST',body:JSON.stringify({jobId:linkedJob.id})},cookie);
    assert.equal((await json(restoreUrl,{method:'POST'},cookie)).response.status,409);
    const conflictWorkspace=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.ok(conflictWorkspace.archivedApplications.some(item=>item.id===applicationId));
    assert.ok(conflictWorkspace.applications.some(item=>item.id===replacement.data.data.id));
    const interviewRemoved=await json(`/api/v1/interviews/${interview.data.data.id}`,{method:'DELETE'},cookie);
    assert.equal(interviewRemoved.response.status,204);

    // AI keys and Folio MCP
    const noName=await json('/api/v1/ai-keys',{method:'POST',body:JSON.stringify({name:' '})},cookie);
    assert.equal(noName.response.status,400);
    const createdKey=await json('/api/v1/ai-keys',{method:'POST',body:JSON.stringify({name:'Claude Code'})},cookie);
    assert.equal(createdKey.response.status,201);
    const aiKey=createdKey.data.data.token;
    assert.match(aiKey,/^folio_[A-Za-z0-9_-]{43}$/);
    assert.equal('hash' in createdKey.data.data,false);
    const keyList=await json('/api/v1/ai-keys',{},cookie);
    assert.equal(keyList.data.data.length,1);
    assert.equal('token' in keyList.data.data[0]||'hash' in keyList.data.data[0],false,'the key is shown only once');
    const bearer={Authorization:`Bearer ${aiKey}`};
    assert.equal((await json('/api/v1/bootstrap',{headers:{Authorization:'Bearer folio_wrong'}})).response.status,401);
    for(const [route,method] of [['/api/v1/ai-keys','GET'],['/api/v1/ai-keys','POST'],['/api/v1/account','DELETE'],['/api/v1/workspace/reset','POST'],['/api/v1/calendar/disconnect','POST']])
      assert.equal((await json(route,{method,headers:bearer,body:method==='GET'?undefined:'{}'})).response.status,403,`${method} ${route} is not for keys`);
    const rpc=async(message,headers=bearer)=>{const response=await fetch(`${base}/api/v1/mcp`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...headers},body:JSON.stringify(message)});return {response,data:response.status===202?null:await response.json()};};
    assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'tools/list'},{})).response.status,401);
    assert.equal((await fetch(`${base}/api/v1/mcp`,{headers:bearer})).status,405);
    assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'tools/list'},{...bearer,Origin:'https://evil.example'})).response.status,403);
    const init=await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}});
    assert.equal(init.data.result.protocolVersion,'2025-06-18');
    assert.equal(init.data.result.serverInfo.name,'Folio');
    assert.equal((await rpc({jsonrpc:'2.0',method:'notifications/initialized'})).response.status,202);
    const listed=await rpc({jsonrpc:'2.0',id:2,method:'tools/list'});
    const toolNames=listed.data.result.tools.map(item=>item.name);
    assert.deepEqual(toolNames.sort(),[
      'folio_add_career_fact','folio_add_recommendations','folio_advance_application','folio_decide_recommendation',
      'folio_get','folio_get_career','folio_guide','folio_list','folio_mark_watch_checked','folio_overview',
      'folio_save_application','folio_save_interview','folio_save_job','folio_save_watch_company'
    ]);
    assert.equal(toolNames.some(item=>/delete/.test(item)),false,'no delete tools');
    assert.ok(!toolNames.includes('folio_save_vault_note'));
    assert.ok(!toolNames.includes('folio_save_document'));
    assert.ok(!toolNames.includes('folio_save_task'));
    const callTool=async(name,args={})=>(await rpc({jsonrpc:'2.0',id:name,method:'tools/call',params:{name,arguments:args}})).data.result;
    const overview=await callTool('folio_overview');
    assert.equal(overview.isError,undefined);
    assert.deepEqual(overview.structuredContent.openTasks,[]);
    for (const section of ['tasks','documents','consultations','vault_notes']) {
      const result = await callTool('folio_list',{section});
      assert.equal(result.isError,undefined);
    }
    for (const kind of ['documents','tasks']) {
      const rejected = await json('/api/v1/chat-import',{method:'POST',body:JSON.stringify({format:'folio-chat-import',version:1,kind,data:{}})},cookie);
      assert.equal(rejected.response.status,400);
    }
    const added=await callTool('folio_add_recommendations',{by:'Claude Code',postings:[{title:'MCP 백엔드 개발자',url:'https://example.com/mcp-job',company:'엠씨피랩',deadline:'2099-12-31',recommendation:{reason:'Node.js 경험과 맞음',expectedGrade:'A',careerLevel:4}},{title:'잘못된 공고',url:'not-a-url'}]});
    assert.equal(added.structuredContent.added,1);
    assert.equal(added.structuredContent.failed,1);
    const recommended=await callTool('folio_list',{section:'recommendations'});
    const recommendation=recommended.structuredContent.items.find(item=>item.title==='MCP 백엔드 개발자');
    assert.equal(recommendation.by,'Claude Code');
    const decided=await callTool('folio_decide_recommendation',{id:recommendation.id,decision:'registered',reasons:['기술 스택']});
    assert.ok(decided.structuredContent.savedJobId);
    assert.ok(decided.structuredContent.applicationId,'registering adds the posting to 지원 관리');
    const application=await callTool('folio_save_application',{id:decided.structuredContent.applicationId,status:'지원 준비',expectedGrade:'A',nextProcess:'서류 제출',nextDate:'2099-12-30'});
    assert.equal(application.structuredContent.id,decided.structuredContent.applicationId);
    const updatedByMcp=await callTool('folio_save_application',{id:application.structuredContent.id,memo:'MCP로 수정'});
    assert.equal(updatedByMcp.isError,undefined);
    const fullApplication=await callTool('folio_get',{section:'applications',id:application.structuredContent.id});
    assert.equal(fullApplication.structuredContent.memo,'MCP로 수정');
    assert.equal(fullApplication.structuredContent.job.company,'엠씨피랩');
    await checkApplicationReads(callTool, cookie, session.data.data.id);
    // Stage advancing: no steps yet, then submitted documents → passed interview → last step → failed elsewhere
    await callTool('folio_save_application',{id:application.structuredContent.id,processSteps:[]});
    const noSteps=await callTool('folio_advance_application',{id:application.structuredContent.id});
    assert.equal(noSteps.isError,true);
    await callTool('folio_save_application',{id:application.structuredContent.id,processSteps:[{name:'서류 마감',date:'2099-12-30'},{name:'1차 면접',date:'2100-01-05T14:00'},{name:'최종 면접'}]});
    const submitted=await callTool('folio_advance_application',{id:application.structuredContent.id});
    assert.equal(submitted.structuredContent.status,'전형 진행');
    assert.deepEqual(submitted.structuredContent.completed,{name:'서류 마감',result:''},'a document step is only submitted');
    assert.equal(submitted.structuredContent.next.name,'1차 면접');
    const interviewPassed=await callTool('folio_advance_application',{id:application.structuredContent.id,result:'합격'});
    assert.equal(interviewPassed.structuredContent.completed.result,'합격');
    assert.deepEqual(interviewPassed.structuredContent.next,{name:'최종 면접',date:''});
    const afterInterview=(await callTool('folio_get',{section:'applications',id:application.structuredContent.id})).structuredContent;
    assert.equal(afterInterview.documentResult,'합격','reaching a later step means the documents passed');
    assert.equal(afterInterview.nextProcess,'최종 면접');
    assert.ok(afterInterview.appliedAt,'submitting sets the applied date');
    const finalPassed=await callTool('folio_advance_application',{id:application.structuredContent.id});
    assert.equal(finalPassed.structuredContent.status,'결과 대기');
    assert.equal(finalPassed.structuredContent.next,null);
    const failing=await json('/api/v1/applications',{method:'POST',body:JSON.stringify({company:'떨어질 회사',role:'개발자',status:'전형 진행',processSteps:[{id:'s1',name:'서류 마감',date:'2099-01-01',status:'완료'},{id:'s2',name:'코딩 테스트',date:'2099-01-02',status:'완료'},{id:'s3',name:'1차 면접',date:'2099-01-03',status:'예정'}]})},cookie);
    const failed=await json(`/api/v1/applications/${failing.data.data.id}/advance`,{method:'POST',body:JSON.stringify({result:'불합격',reason:'기술 면접 준비 부족'})},cookie);
    assert.equal(failed.response.status,200);
    assert.equal(failed.data.data.application.status,'불합격');
    assert.equal(failed.data.data.application.rejectionReason,'기술 면접 준비 부족');
    assert.equal(failed.data.data.application.processSteps[2].result,'불합격');
    assert.equal((await json(`/api/v1/applications/${failing.data.data.id}/advance`,{method:'POST',body:JSON.stringify({result:'보류'})},cookie)).response.status,400);
    // Guidelines and prompts
    const guide=await callTool('folio_guide',{topic:'progress'});
    assert.match(guide.structuredContent.guide,/공통 규칙/);
    assert.match(guide.structuredContent.guide,/folio_advance_application/);
    assert.equal(init.data.result.capabilities.prompts.listChanged,false);
    const promptList=await rpc({jsonrpc:'2.0',id:20,method:'prompts/list'});
    assert.deepEqual(promptList.data.result.prompts.map(item=>item.name),['recommend_jobs','check_watch_companies','update_progress','draft_cover_letter','prepare_interview','weekly_review']);
    const prompt=await rpc({jsonrpc:'2.0',id:21,method:'prompts/get',params:{name:'update_progress',arguments:{update:'카카오 서류 합격'}}});
    assert.match(prompt.data.result.messages[0].content.text,/카카오 서류 합격[\s\S]*공통 규칙/);
    assert.equal((await rpc({jsonrpc:'2.0',id:22,method:'prompts/get',params:{name:'update_progress',arguments:{}}})).data.error.code,-32602);
    // Watched companies: matching by name/alias, role keywords, new-posting marks, AI check records
    const watched=await json('/api/v1/watch-companies',{method:'POST',body:JSON.stringify({name:'(주)워치랩',aliases:['WatchLab'],roles:['백엔드'],careersUrl:'https://watchlab.example/careers',note:'9월 공채'})},cookie);
    assert.equal(watched.response.status,201);
    const sameWatch=await json('/api/v1/watch-companies',{method:'POST',body:JSON.stringify({name:'워치랩 주식회사'})},cookie);
    assert.equal(sameWatch.response.status,200);assert.equal(sameWatch.data.data.id,watched.data.data.id,'the same company is not added twice');
    assert.equal((await json('/api/v1/watch-companies',{method:'POST',body:JSON.stringify({name:'나쁜링크',careersUrl:'javascript:alert(1)'})},cookie)).response.status,400);
    assert.equal((await json('/api/v1/watch-companies',{method:'POST',body:JSON.stringify({name:' '})},cookie)).response.status,400);
    const watchList=await callTool('folio_list',{section:'watch_companies'});
    assert.equal(watchList.structuredContent.items[0].name,'(주)워치랩');
    await callTool('folio_add_recommendations',{by:'Claude Code',postings:[{title:'백엔드 개발자 (Java)',url:'https://watchlab.example/jobs/1',company:'WatchLab',deadline:'2099-12-31'},{title:'프로덕트 디자이너',url:'https://watchlab.example/jobs/2',company:'워치랩',deadline:'2099-12-31'}]});
    const watchBoot=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    const backend=watchBoot.discovery.items.find(item=>item.url==='https://watchlab.example/jobs/1'),designer=watchBoot.discovery.items.find(item=>item.url==='https://watchlab.example/jobs/2');
    assert.equal(backend.watchId,watched.data.data.id);assert.equal(backend.watchAlert,true,'an alias and a role keyword match');
    assert.equal(designer.watchId,watched.data.data.id);assert.equal(designer.watchAlert,false,'other roles are listed but do not alert');
    assert.equal(watchBoot.watchSeenAt,'');
    assert.equal((await callTool('folio_overview')).structuredContent.counts.watchPostingsWaiting,1);
    const checked=await callTool('folio_mark_watch_checked',{id:watched.data.data.id,by:'Claude Code',note:'새 공고 1개'});
    assert.equal(checked.structuredContent.lastCheckedBy,'Claude Code');assert.ok(checked.structuredContent.lastCheckedAt);
    const watchedByMcp=await callTool('folio_save_watch_company',{name:'토스',roles:['서버']});
    assert.ok(watchedByMcp.structuredContent.id);
    const renamed=await callTool('folio_save_watch_company',{id:watchedByMcp.structuredContent.id,aliases:['Viva Republica']});
    assert.deepEqual(renamed.structuredContent.aliases,['Viva Republica']);assert.equal(renamed.structuredContent.name,'토스');
    assert.equal((await json(`/api/v1/watch-companies/${watchedByMcp.structuredContent.id}`,{method:'PATCH',body:JSON.stringify({name:'워치랩'})},cookie)).response.status,409);
    const seen=await json('/api/v1/watch-companies/seen',{method:'POST'},cookie);
    assert.ok(seen.data.data.watchSeenAt);
    assert.match((await callTool('folio_guide',{topic:'watch'})).structuredContent.guide,/folio_mark_watch_checked/);
    assert.equal((await json(`/api/v1/watch-companies/${watchedByMcp.structuredContent.id}`,{method:'DELETE'},cookie)).response.status,204);
    assert.equal((await json(`/api/v1/watch-companies/${watchedByMcp.structuredContent.id}`,{method:'DELETE'},cookie)).response.status,404);
    const fact=await callTool('folio_add_career_fact',{category:'project',title:'Folio MCP'});
    assert.equal(fact.structuredContent.status,'review');
    const career=await callTool('folio_get_career');
    assert.equal('phone' in career.structuredContent.profile,false,'contact details stay out by default');
    assert.equal(career.structuredContent.waitingForReview,1);
    assert.deepEqual(career.structuredContent.verifiedFacts,[],'legacy queue flags alone are not per-field confirmation');
    assert.ok([manualFact,verifiedFact].every(f=>f.data.data.status==='verified'));

    const samples = {activities:[{name:'가상 활동',verified:true,phone:'hidden',attachmentIds:['hidden']},
      {name:'hidden',verified:false},{name:'hidden'}],projects:[{name:'가상 과제',verified:true,tech:'JS, TS'}],
      certifications:[{name:'가상 자격',credentialId:'hidden',verified:true}],
      languages:[{name:'가상 어학',verified:true}],educations:[{school:'가상 학교',verified:true}],
      experiences:[{company:'가상 회사',verified:true}],awards:[{name:'가상 수상',verified:true}],
      militaryServices:[{role:'가상 보직',verified:true}]};
    await json('/api/v1/profile',{method:'PUT',body:JSON.stringify(samples)},cookie);
    const beforeRead=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    const read=(await callTool('folio_get_career')).structuredContent;
    assert.equal(read.verifiedFacts.length,7);
    assert.doesNotMatch(JSON.stringify(read),/가상 보직/);
    assert.doesNotMatch(JSON.stringify((await callTool('folio_get_career',{includeContact:true})).structuredContent),/가상 보직|hidden|credentialId/);
    assert.deepEqual(read.verifiedFacts.find(f=>f.title==='가상 과제').skills,['JS','TS']);
    assert.doesNotMatch(JSON.stringify(read),/hidden|credentialId|attachmentIds/);
    const afterRead=(await json('/api/v1/bootstrap',{},cookie)).data.data;
    assert.deepEqual(afterRead.profile,beforeRead.profile);
    assert.deepEqual(afterRead.careerFacts,beforeRead.careerFacts);
    const importedCert=await json('/api/v1/career-import',{method:'POST',body:JSON.stringify({
      format:'folio-career-import', version:1, certifications:[{name:'가상 수료증',credentialId:'private-number'}]
    })},cookie);
    const certification=importedCert.data.data.workspace.careerFacts.find(f=>f.title==='가상 수료증');
    await json('/api/v1/career-facts/'+certification.id,{method:'PATCH',body:JSON.stringify({status:'verified'})},cookie);
    const importedRead=(await callTool('folio_get_career')).structuredContent;
    assert.ok(!importedRead.verifiedFacts.some(f=>f.title==='가상 수료증'),'imported facts need an explicit field review');
    assert.doesNotMatch(JSON.stringify(importedRead),/private-number/);
    const privateFact=await json('/api/v1/career-facts',{method:'POST',body:JSON.stringify({
      title:'가상 학교', category:'education', sensitive:true, status:'excluded'
    })},cookie);
    await json('/api/v1/profile',{method:'PUT',body:JSON.stringify({
      educations:[{school:'가상 학교',major:'가상 전공',description:'hidden school copy',verified:true}]
    })},cookie);
    for(const status of ['excluded','verified','review']){
      const updated=await json('/api/v1/career-facts/'+privateFact.data.data.id,{method:'PATCH',body:JSON.stringify({status})},cookie);
      assert.equal(updated.data.data.status,status);
      const visible=(await callTool('folio_get_career')).structuredContent.verifiedFacts;
      assert.doesNotMatch(JSON.stringify(visible),/가상 학교|hidden school copy/);
      assert.deepEqual(visible,importedRead.verifiedFacts.filter(f=>f.category!=='education'));
    }
    const {kstToday}=require('./lib/folio-mcp');
    assert.equal(kstToday(Date.parse('2026-12-31T14:59:59Z')),'2026-12-31');
    assert.equal(kstToday(Date.parse('2026-12-31T15:00:00Z')),'2027-01-01');
    const missing=await callTool('folio_get',{section:'tasks',id:'nope'});
    assert.equal(missing.isError,true);
    const unknown=await rpc({jsonrpc:'2.0',id:9,method:'tools/call',params:{name:'folio_delete_everything',arguments:{}}});
    assert.equal(unknown.data.error.code,-32602);
    const revoked=await json(`/api/v1/ai-keys/${createdKey.data.data.id}`,{method:'DELETE'},cookie);
    assert.equal(revoked.response.status,204);
    assert.equal((await rpc({jsonrpc:'2.0',id:3,method:'tools/list'})).response.status,401,'a revoked key stops working');

    const reset=await json('/api/v1/workspace/reset',{method:'POST'},cookie);
    assert.equal(reset.response.status,200);
    assert.equal(reset.data.data.applications.length,0);
    const removedFile=await fetch(`${base}/api/v1/files/${file.data.data.id}`,{headers:{Cookie:cookie}});
    assert.equal(removedFile.status,404);
    assert.equal(fs.existsSync(path.join(testDataDir,'uploads',session.data.data.id)),false);

    const logout=await json('/api/v1/auth/logout',{method:'POST'},cookie);
    assert.equal(logout.response.status,204);
    const relogin=await fetch(`${base}/api/v1/auth/google?returnTo=${encodeURIComponent(base+'/')}`,{redirect:'manual'});
    const secondCookie=relogin.headers.get('set-cookie').split(';')[0];
    const secondSession=await json('/api/v1/auth/session',{},secondCookie);
    const secondFile=await json('/api/v1/files',{method:'POST',body:JSON.stringify({name:'delete-with-account.pdf',type:'application/pdf',data:`data:application/pdf;base64,${Buffer.from('%PDF-account-delete').toString('base64')}`})},secondCookie);
    assert.equal(secondFile.response.status,201);
    const secondUploadDir=path.join(testDataDir,'uploads',secondSession.data.data.id);
    assert.equal(fs.existsSync(secondUploadDir),true);
    const deleted=await json('/api/v1/account',{method:'DELETE'},secondCookie);
    assert.equal(deleted.response.status,204);
    assert.equal(fs.existsSync(secondUploadDir),false);
    const deletedSession=await json('/api/v1/auth/session',{},secondCookie);
    assert.equal(deletedSession.response.status,401);
    console.log('PASS health security auth privacy bootstrap profile career-vault legacy-read applications interviews files export ai-keys mcp watch-companies reset logout account-delete');
  } finally {
    await stopServer();
    fs.rmSync(testDataDir,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
