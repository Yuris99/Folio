const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const crypto = require('node:crypto');

async function fixture(t, source, env = {}, temporary = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-access-'));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(temporary ? file + '.tmp' : file, source);
  const child = spawn(process.execPath, ['--require', './test-google-stub.cjs', 'server.js'], {
    cwd: __dirname, env: { ...process.env, PORT: '48193', FOLIO_DATA_DIR: dir, FOLIO_TEST: '1',
      NODE_ENV: 'production', APP_ORIGIN: 'http://127.0.0.1:48193', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
      FOLIO_WORKSPACE_LIMIT_BYTES:'', FOLIO_ATTACHMENT_LIMIT_BYTES:'',
      FOLIO_ALLOWED_EMAILS: '', FOLIO_DEV_AUTH_BYPASS: '', ...env }
  });
  let errors='';
  child.stderr.on('data',chunk=>{errors+=chunk;});
  const exited = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ready = await Promise.race([exited.then(() => false), once(child.stdout, 'data').then(([buf]) => String(buf).includes('Folio is running'))]);
  return { file, ready, child, errors };
}
const key = 'folio_' + crypto.randomBytes(32).toString('base64url');
const workspace = {
  jobs: ['one','two'].map(id => ({id,company:'모의',role:'기획',pages:[{id}]})),
  applications:[{id:'a',jobId:'two',processSteps:[{id:'step',name:'면접',status:'예정',date:'2000-01-01'}]}],
  docs:[{id:'doc'}],tasks:[{id:'task'}],consultations:[{id:'c'}],vaultNotes:[{id:'m'}],
  careerSources:[], careerFacts:[], careerVaultVersion:1
};
function database(providerId = 'google-id') {
  return JSON.stringify({users:{u:{id:'u',providerId,email:'tester@example.org',workspace,
    aiKeys:[{id:'fake',hash:crypto.createHash('sha256').update(key).digest('hex')}]}},
    sessions:{sid:{userId:'u',expiresAt:'2099-01-01'}}});
}
const cookie = { Cookie: 'folio_session=sid' };
const bearer = { Authorization: 'Bearer ' + key };
const request = (route, headers = cookie, method = 'GET') =>
  fetch('http://127.0.0.1:48193/api/v1/' + route, {method, headers, redirect:'manual'});

for (const source of ['{', '{}', '{"users":[],"sessions":{}}']) {
  test('손상된 저장소로 시작하지 않음 ' + source.length, async t => {
    const {file,ready,child} = await fixture(t,source);
    assert.equal(ready,false);
    assert.notEqual(child.exitCode,0);
    assert.equal(fs.readFileSync(file,'utf8'),source);
  });
}

test('운영 허용 목록은 기존 세션과 MCP에도 적용', async t => {
  assert.ok((await fixture(t,database(),{FOLIO_ALLOWED_EMAILS:'other@example.org'})).ready);
  assert.equal((await request('bootstrap')).status,401);
  assert.ok([401,403].includes((await request('mcp',bearer,'POST')).status));
});
test('운영 데모 세션과 데모 키는 차단', async t => {
  assert.ok((await fixture(t,database('local-google-demo'))).ready);
  assert.equal((await request('bootstrap')).status,401);
  assert.ok([401,403].includes((await request('mcp',bearer,'POST')).status));
});
test('프록시 뒤의 개발 데모 로그인 차단', async t => {
  assert.ok((await fixture(t,database(),{NODE_ENV:'development'})).ready);
  assert.equal((await request('auth/google',{'X-Forwarded-For':'192.0.2.1'})).status,403);
});
test('일치하는 허용 계정과 보존된 기록', async t => {
  assert.ok((await fixture(t,database(),{FOLIO_ALLOWED_EMAILS:'other@example.org, TESTER@EXAMPLE.ORG'})).ready);
  assert.equal((await request('bootstrap')).status,200);
  const {data} = await (await request('account/export')).json();
  for (const k of Object.keys(workspace)) assert.deepEqual(data.workspace[k],workspace[k],k);
});
test('허용 목록 미설정 운영 호환과 키의 관리 권한 차단', async t => {
  assert.ok((await fixture(t,database())).ready);
  assert.equal((await request('bootstrap')).status,200);
  for(const [route,method] of [['account/export','GET'],['calendar/sync','POST'],['ai-keys','POST'],['profile','PUT'],['applications/a','DELETE'],['files/f','DELETE'],['discovery/postings/a','DELETE'],['watch-companies/b','DELETE'],['interviews/c','DELETE'],['career-facts/d','DELETE']]) {
    assert.equal((await request(route,bearer,method)).status,403,route);
  }
});

test('MCP로 기존 전형을 다시 보내도 결과와 체크리스트 보존', async t => {
  const db=JSON.parse(database());
  const step={id:'s',name:'면접',date:'2099-01-01',status:'완료',result:'합격',todos:[{id:'q',text:'준비',done:true}]};
  db.users.u.workspace.applications[0].processSteps=[step];
  assert.ok((await fixture(t,JSON.stringify(db))).ready);
  const response=await fetch('http://127.0.0.1:48193/api/v1/mcp',{
    method:'POST',headers:{...bearer,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'folio_save_application',
      arguments:{id:'a',processSteps:[{id:'s',name:step.name,date:step.date,status:step.status}]}}})
  });
  assert.equal((await response.json()).result.structuredContent.id,'a');
  const {data}=await (await request('account/export')).json();
  assert.deepEqual(data.workspace.applications[0].processSteps,[step]);
});

const googleIdentity = {sub:'google-id', email:'TESTER@example.org', email_verified:true, name:'모의'};
async function login(t, db, identity, allowed = '') {
  const {ready,file} = await fixture(t,JSON.stringify(db),{
    GOOGLE_CLIENT_ID:'test', GOOGLE_CLIENT_SECRET:'test', TEST_IDENTITY:JSON.stringify(identity), FOLIO_ALLOWED_EMAILS:allowed
  });
  assert.ok(ready);
  const start = await request('auth/google', {});
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await request('auth/google/callback?code=test&state='+state,{Cookie:start.headers.get('set-cookie')?.split(';')[0]||''});
  return { res, saved:JSON.parse(fs.readFileSync(file,'utf8')) };
}

async function jsonRequestForTool(name,args = {}) {
  const res=await fetch('http://127.0.0.1:48193/api/v1/mcp',{
    method:'POST',headers:{...bearer,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
  });
  return (await res.json()).result;
}

async function callTool(name,args = {}) {
  const result=await jsonRequestForTool(name,args);
  assert.ok(result?.structuredContent, result?.content?.[0]?.text);
  return result.structuredContent;
}

for(const [label,providerId,allowed] of [
  ['동일','google-id',''], ['이전 ID 없음',null,''], ['기존 데모','local-google-demo',''],
  ['허용 목록으로 전환','former-id',' tester@example.org ']
]) test('Google 기존 계정 연결 '+label, async t => {
  const db=JSON.parse(database(providerId));
  if (!providerId) delete db.users.u.providerId;
  const {res,saved}=await login(t,db,googleIdentity,allowed);
  assert.equal(res.status,302);
  assert.deepEqual(Object.keys(saved.users),['u']);
  assert.equal(saved.users.u.providerId,googleIdentity.sub);
  assert.deepEqual(saved.users.u.workspace,db.users.u.workspace);
  assert.deepEqual(saved.users.u.aiKeys,db.users.u.aiKeys);
  assert.deepEqual(saved.sessions.sid,db.sessions.sid);
  assert.equal((await request('bootstrap')).status,200);
  await callTool('folio_overview');
});

for(const [label,other,originalEmail] of [
  ['같은 이메일',{workspace:{...workspace,applications:[]}}],
  ['다른 계정에 작업 공간 없음',{}],
  ['확인된 새 이메일을 다른 계정도 사용',{workspace},'first@example.org']
]) test('Google 고유 ID로 계정 선택 · '+label,async t=>{
  const db=JSON.parse(database());
  const otherUser={id:'v',providerId:'other',email:googleIdentity.email,...other};
  if (originalEmail) db.users.u.email=originalEmail;
  db.users={v:otherUser,u:db.users.u};
  const {res,saved}=await login(t,db,googleIdentity,googleIdentity.email);
  assert.equal(res.status,302);
  const sid=res.headers.get('set-cookie').match(/folio_session=([^;]+)/)[1];
  assert.equal(saved.sessions[sid].userId,'u');
  assert.deepEqual(saved.users.v,otherUser);
  assert.deepEqual(saved.users.u.workspace,db.users.u.workspace);
  assert.deepEqual(saved.users.u.aiKeys,db.users.u.aiKeys);
  assert.deepEqual(saved.sessions.sid,db.sessions.sid);
});

for(const [label,patch,identity,allowed] of [
  ['다른 ID',db=>{db.users.u.providerId='old';},googleIdentity,''],
  ['이메일 미확인',db=>{delete db.users.u.providerId;},{...googleIdentity,email_verified:false},googleIdentity.email],
  ['고유 ID 일치, 미확인',()=>{},{...googleIdentity,email_verified:false},googleIdentity.email],
  ['고유 ID 일치, 목록 밖',()=>{},googleIdentity,'other@example.org'],
  ['ID 중복',db=>{db.users.v={...db.users.u,id:'v',email:'other@example.org'};},googleIdentity,googleIdentity.email],
  ['ID 불일치, 이메일 중복',db=>{db.users.v={...db.users.u,id:'v',providerId:'other'};},{...googleIdentity,sub:'unknown'},googleIdentity.email]
]) test('Google 연결 거절 '+label,async t=>{
  const db=JSON.parse(database());
  patch(db);
  const {res,saved}=await login(t,db,identity,allowed);
  assert.equal(res.status,403);
  assert.ok((await res.json()).message);
  assert.deepEqual(saved,db);
});

async function jsonRequest(route,data,method='PATCH',session=cookie) {
  return fetch('http://127.0.0.1:48193/api/v1/'+route,{
    method,headers:{...session,'Content-Type':'application/json'},body:JSON.stringify(data)
  });
}

test('이전 공고 메모를 포함한 저장은 요청 전체를 거절', async t=>{
  const db=JSON.parse(database());
  delete db.users.u.workspace.careerVaultVersion;
  const source=JSON.stringify(db);
  const {file}=await fixture(t,source);
  for(const field of ['pageContent','pageHtml','pages']) {
    for(const method of ['PATCH','POST']) {
      const response=await jsonRequest(method==='POST'?'jobs':'jobs/one',{[field]:null,role:'변경'},method);
      assert.equal(response.status,409);
      assert.match((await response.json()).message,/새로고침/);
      assert.equal(fs.readFileSync(file,'utf8'),source);
    }
  }
  const result=await jsonRequest('jobs/one',{location:'수도권'});
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).data.pages,[{id:'one'}]);
});

test('잘못된 요청 주소와 헤더 및 본문은 400으로 처리', async t=>{
  const {ready}=await fixture(t,database(),{APP_ORIGIN:''});
  assert.ok(ready);
  const http=require('node:http');
  const check=(path,headers={},body)=>new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port:48193,path,headers:{...cookie,...headers},method:body?'POST':'GET'},res=>{
      res.resume();
      res.once('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);
    req.end(body);
  });
  for(const args of [
    ['//'], ['/api/v1/health',{Host:'invalid:port'}], ['/api/v1/%zz'], ['/%00'],
    ['/api/v1/bootstrap',{Cookie:'folio_session=%zz'}],
    ['/api/v1/jobs',{},'{'], ['/api/v1/jobs',{},'[]']
  ]) {
    assert.equal(await check(...args),400);
    assert.equal((await request('health')).status,200);
  }
});

test('캘린더는 지난 전형을 화면처럼 제외하고 저장 원본을 유지',async t=>{
  const db=JSON.parse(database());
  db.users.u.googleCalendar={refreshToken:'test',eventIds:{'process:a:step':'past'}};
  const {file}=await fixture(t,JSON.stringify(db),{GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test'});
  const boot=(await (await request('bootstrap')).json()).data;
  assert.equal(boot.applications[0].processSteps[0].status,'완료');
  const result=await jsonRequest('calendar/sync',{},'POST');
  const {data}=await result.json();
  assert.deepEqual([data?.removed,data?.total],[1,0]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications,db.users.u.workspace.applications);
});

test('MCP 다음 전형은 화면 순서를 따르고 읽은 값을 저장해도 원래 일정이 유지됨',async t=>{
  const db=JSON.parse(database());
  const previous={id:'done',name:'1차 면접',date:'2020-02-10',status:'예정'};
  const task={id:'task',name:'과제',date:'2099-05-01',status:'예정'};
  const active={id:'active',name:'발표',date:'',dateTbd:true,status:'진행 중'};
  const rows=[
    ['repeat',[previous,task],'과제',task.date],
    ['only',[previous],'1차 면접',''],
    ['in-progress',[previous,task,active],'발표',''],
    ['free',[],'1차 면접','']
  ];
  db.users.u.workspace.applications=rows.map(([id,processSteps])=>({
    id,jobId:'one',status:'전형 진행',nextProcess:'1차 면접',next:'1차 면접',nextDate:'',processSteps
  }));
  const {file}=await fixture(t,JSON.stringify(db));
  const overview=await callTool('folio_overview');
  const list=await callTool('folio_list',{section:'applications'});
  for(const [id,,name,date] of rows) {
    const detail=await callTool('folio_get',{section:'applications',id});
    for(const view of [detail,overview.activeApplications.find(a=>a.id===id),list.items.find(a=>a.id===id)])
      assert.deepEqual([view.nextProcess,view.nextDate],[name,date]);
    await callTool('folio_save_application',{id,nextProcess:detail.nextProcess,nextDate:detail.nextDate});
    const stored=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications.find(a=>a.id===id);
    assert.deepEqual([stored.nextProcess,stored.next,stored.nextDate],['1차 면접','1차 면접','']);
  }
  const changed=await callTool('folio_save_application',{id:'repeat',nextDate:task.date});
  assert.equal(changed.nextDate,task.date);
  await callTool('folio_save_application',{id:'repeat',nextProcess:'직접 입력',nextDate:'2099-06-01'});
  const stored=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications[0];
  assert.deepEqual([stored.nextProcess,stored.nextDate],['직접 입력','2099-06-01']);
});

test('MCP로 저장한 날짜는 같은 이름의 미정 단계에서만 보완하고 종료 후에도 보존',async t=>{
  const db=JSON.parse(database());
  const step={id:'s',name:'2차 면접',status:'예정',date:'',dateTbd:true};
  const a=db.users.u.workspace.applications[0];
  Object.assign(a,{status:'전형 진행',processSteps:[step]});
  const {file}=await fixture(t,JSON.stringify(db));
  const saved={nextProcess:step.name,nextDate:'2099-03-03'};
  await callTool('folio_save_application',{id:a.id,...saved});
  for (const [status,nextProcess,shownDate] of [
    ['전형 진행',step.name,saved.nextDate],['결과 대기','결과 발표 대기',''],['불합격','인적성',saved.nextDate]
  ]) {
    await callTool('folio_save_application',{id:a.id,status,nextProcess,nextDate:saved.nextDate});
    const detail=await callTool('folio_get',{section:'applications',id:a.id});
    assert.deepEqual([detail.nextProcess,detail.nextDate],[status==='불합격' ? nextProcess : step.name,shownDate]);
    await callTool('folio_save_application',{id:a.id,nextProcess:detail.nextProcess,nextDate:detail.nextDate});
    const stored=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications[0];
    assert.deepEqual([stored.nextProcess,stored.nextDate,stored.processSteps],[nextProcess,saved.nextDate,[step]]);
  }
});

const invalidSteps=[
  null, {}, '단계', [null], [1,'면접'], [[]], [{}], [{name:3}], [{name:'  '}],
  [{name:'면접',date:{}}], [{name:'면접',status:[]}], [{name:'면접',todos:{}}],
  [{name:'면접',todos:[null]}], [{name:'면접',todos:[{text:3}]}], [{name:'과제'},null]
];
for (const [method,route] of [['POST','applications'],['PATCH','applications/a']]) {
  test('전형 목록 검증과 지원 및 공고 보존 · '+method,async t=>{
    const {file}=await fixture(t,database());
    const before=fs.readFileSync(file,'utf8');
    for (const processSteps of invalidSteps) {
      const res=await jsonRequest(route,{company:'예시',role:'연구',memo:'수정',processSteps},method);
      assert.equal(res.status,400);
      assert.equal((await res.json()).code,'INVALID_PROCESS_STEPS');
      assert.equal(fs.readFileSync(file,'utf8'),before);
    }
    assert.equal((await request('bootstrap')).status,200);
  });
}

test('MCP 전형 목록 오류는 지원을 변경하지 않고 도구 오류로 반환',async t=>{
  const db=JSON.parse(database());
  const {file}=await fixture(t,JSON.stringify(db));
  for (const processSteps of invalidSteps) {
    const result=await jsonRequestForTool('folio_save_application',{id:'a',memo:'수정',processSteps});
    assert.equal(result?.isError,true);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications,db.users.u.workspace.applications);
});

test('예전 전형의 생략된 칸과 추가 정보는 화면 조회 후 다시 저장해도 유지',async t=>{
  const db=JSON.parse(database());
  const records=[undefined,[],[{name:'과제'}],[{name:'서류',status:'예정',date:'2020-01-01'}],
    [{id:'s',name:'면접',status:'완료',date:'',result:'옛 결과',duration:60,todos:[{text:'준비'}]}]];
  db.users.u.workspace.applications=records.map((processSteps,i)=>({id:'a'+i,jobId:'two',processSteps}));
  const {file}=await fixture(t,JSON.stringify(db));
  const {data}=await (await request('bootstrap')).json();
  for (const {id,processSteps} of data.applications) {
    assert.equal((await jsonRequest('applications/'+id,{processSteps,memo:'보존'})).status,200);
  }
  const saved=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications;
  assert.deepEqual(saved.map(a=>a.processSteps),records);
});

for (const via of ['화면','MCP']) test(via+'에서 전형을 편집하면 다른 단계의 저장 상태는 유지',async t=>{
  const db=JSON.parse(database());
  const steps=db.users.u.workspace.applications[0].processSteps;
  steps[0].todos=[{id:'t',text:'준비',done:false}];
  steps.push({id:'next',name:'과제',date:'2099-02-01',status:'예정'});
  const {file}=await fixture(t,JSON.stringify(db));
  const view=(await (await request('bootstrap')).json()).data.applications[0].processSteps;
  assert.equal(view[0].status,'완료');
  view[1].name='발표';
  if(via==='화면')assert.equal((await jsonRequest('applications/a',{processSteps:view})).status,200);
  else await callTool('folio_save_application',{id:'a',processSteps:view});
  const saved=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications[0];
  assert.deepEqual(saved.processSteps,[steps[0],{...steps[1],name:'발표'}]);
});

test('MCP 공고 반복 저장, 다른 공고 구별 및 모호한 대상 보호',async t=>{
  const {file}=await fixture(t,database());
  const jobs=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.jobs;
  const save=data=>callTool('folio_save_job',data);
  const post={company:'가상',role:'연구',url:'https://example.org/a',deadline:'2099-01-01'};
  const first=await save({...post,description:'원문'});
  const repeat=await save({...post,location:'수도권'});
  assert.equal(repeat.id,first.id);
  assert.equal(jobs().find(j=>j.id===first.id).description,'원문');
  assert.equal((await save({company:post.company,role:post.role,url:post.url})).id,first.id);
  assert.notEqual((await save({...post,url:'https://example.org/b'})).id,first.id);
  assert.notEqual((await save({...post,deadline:'2099-01-02'})).id,first.id);
  const noUrl={company:'또다른 모의',role:'제작',deadline:'2099-06-01'};
  const blind=await save(noUrl);
  assert.equal((await save({...noUrl,company:' 또다른  모의 ',location:'변경'})).id,blind.id);
  assert.notEqual((await save({...noUrl,deadline:'2099-06-02'})).id,blind.id);
  const before=jobs();
  const res=await jsonRequestForTool('folio_save_job',{company:'모의',role:'기획',description:'덮어쓰지 않음'});
  assert.equal(res.isError,true);
  assert.deepEqual(jobs(),before);
});

for (const [label,change] of [
  ['직무가 다름',{role:'데이터 분석'}],
  ['회사가 다름',{company:'다른 모의'}],
  ['직무가 다르고 마감 생략',{role:'데이터 분석',deadline:undefined}]
]) test('공용 채용 주소의 지원과 원문 보존 · '+label, async t=>{
  const db=JSON.parse(database());
  const w=db.users.u.workspace;
  const post={company:'가상',role:'개발',url:'https://example.org/jobs',deadline:'2099-03-01'};
  Object.assign(w.jobs[1],post,{description:'첫 원문',pageContent:'메모',companyAnalysis:{overview:'기존 분석'}});
  w.applications[0].memo='지원 메모';
  const {file}=await fixture(t,JSON.stringify(db));
  const added=await callTool('folio_save_job',{...post,...change,description:'다른 원문'});
  assert.notEqual(added.id,'two');
  const after=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace;
  assert.deepEqual(after.applications,w.applications);
  assert.deepEqual(after.jobs.find(j=>j.id===after.applications[0].jobId),w.jobs[1]);
  assert.equal(after.jobs.find(j=>j.id===added.id).companyAnalysis,undefined);
  assert.equal((await callTool('folio_save_job',{...post,location:'서울'})).id,'two');
});

test('회사와 직무가 같은 공고는 유일한 완전 일치를 우선하고 모호하면 보존',async t=>{
  const db=JSON.parse(database());
  const identity={company:'모의',role:'기획'};
  const post={...identity,url:'https://example.org/a',deadline:'2099-03-01'};
  Object.assign(db.users.u.workspace.jobs[1],post);
  const {file}=await fixture(t,JSON.stringify(db));
  const read=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.jobs;
  const save=args=>callTool('folio_save_job',args);
  assert.equal((await save({...post,location:'서울'})).id,'two');
  assert.equal((await save(identity)).id,'one');
  const before=read();
  const result=await jsonRequestForTool('folio_save_job',{...identity,url:post.url,description:'모호'});
  assert.equal(result.isError,true);
  assert.deepEqual(read(),before);
  const missing=await save({company:'새 모의',role:'기획'});
  assert.equal((await save({...post,company:missing.company})).id,missing.id);
  const open=await save({...identity,role:'영업',alwaysOpen:true});
  assert.notEqual((await save({...identity,role:'영업',deadline:post.deadline})).id,open.id);
});

test('공고 재저장은 빈칸과 생략한 값을 보존하고 ID를 지정하면 지울 수 있음',async t=>{
  const {file}=await fixture(t,database());
  const save=data=>callTool('folio_save_job',data);
  const identity={company:'가상',role:'개발'};
  const {id}=await save({...identity,description:'원문',url:'https://example.org/a',location:'서울',
    deadline:'2099-04-01',skills:['JS'],companyAnalysis:{overview:'개요',industry:'IT',products:['제품']}});
  const read=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.jobs.find(j=>j.id===id);
  const before=read();
  for (const description of ['', '   ', undefined]) {
    assert.equal((await save({...identity,description,location:'',url:'',deadline:'',skills:[],companyAnalysis:{}})).id,id);
    const {updatedAt,...after}=read();
    assert.deepEqual(after,before);
  }
  await save({...identity,description:'새 원문',companyAnalysis:{industry:'연구'}});
  const changed=read();
  assert.equal(changed.description,'새 원문');
  assert.deepEqual(changed.companyAnalysis,{...before.companyAnalysis,industry:'연구',analyzedAt:changed.companyAnalysis.analyzedAt});
  await save({id,description:'',location:'',url:'',deadline:'',skills:[]});
  const cleared=read();
  assert.deepEqual([cleared.description,cleared.location,cleared.url,cleared.deadline,cleared.skills],['','','','',[]]);
});

test('작업 공간이 없는 계정은 격리하고 다른 계정과 자료 보존',async t=>{
  const db=JSON.parse(database());
  const broken={id:'missing',email:'legacy@example.org',providerId:'legacy',extra:'보존'};
  db.users.missing=broken;
  db.sessions.bad={userId:'missing',expiresAt:'2099-01-01'};
  const {file,ready}=await fixture(t,JSON.stringify(db));
  assert.equal(ready,true);
  assert.equal((await request('bootstrap')).status,200);
  assert.equal((await request('bootstrap',{Cookie:'folio_session=bad'})).status,503);
  assert.equal((await jsonRequest('jobs/one',{location:'수도권'})).status,200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).users.missing,broken);
});

test('임시 DB만 있으면 원본 그대로 복구 안내',async t=>{
  const {ready,file,errors}=await fixture(t,'{}',{},true);
  assert.equal(ready,false);
  assert.match(errors,/db\.json\.tmp.*복구/);
  assert.equal(fs.existsSync(file),false);
  assert.equal(fs.readFileSync(file+'.tmp','utf8'),'{}');
});

function twoAccounts() {
  const db=JSON.parse(database());
  db.users.v={id:'v',providerId:'other-id',email:'other@example.org',workspace:{...workspace,profile:{name:'다른 계정'}}};
  db.sessions.second={userId:'v',expiresAt:'2099-01-01'};
  return db;
}
const otherSession={Cookie:'folio_session=second'};

const oauthEnv={
  GOOGLE_CLIENT_ID:'test', GOOGLE_CLIENT_SECRET:'test', TEST_IDENTITY:JSON.stringify(googleIdentity),
  APP_ORIGIN:'https://front.example.org', GOOGLE_REDIRECT_URI:'https://front.example.org/api/v1/auth/google/callback'
};
async function beginOAuth(route='auth/google',session={}) {
  const start=await request(route,session);
  assert.equal(start.status,302);
  const params=new URL(start.headers.get('location')).searchParams;
  assert.equal(params.get('redirect_uri'),oauthEnv.GOOGLE_REDIRECT_URI);
  const state=params.get('state');
  const set=start.headers.get('set-cookie')||'';
  return {set,pair:set.split(';')[0],finish:headers=>request('auth/google/callback?code=test&state='+state,headers)};
}

test('Google 로그인은 시작한 브라우저에서만 한 번 완료',async t=>{
  const {file}=await fixture(t,database(),oauthEnv);
  const first=await beginOAuth(),other=await beginOAuth();
  for(const value of ['',other.pair,first.pair+'x']) {
    const response=await first.finish({Cookie:value});
    assert.equal(response.status,400);
    assert.doesNotMatch(response.headers.get('set-cookie')||'',/folio_session=/);
  }
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file)).sessions).length,1);
  assert.equal((await first.finish({Cookie:first.pair})).status,302);
  assert.equal((await first.finish({Cookie:first.pair})).status,400);
});

test('두 탭에서 시작한 Google 로그인은 각각 화면 주소로 복귀',async t=>{
  await fixture(t,database(),oauthEnv);
  const [a,b]=await Promise.all([beginOAuth(),beginOAuth()]);
  assert.notEqual(a.pair.split('=')[0],b.pair.split('=')[0]);
  for(const flow of [b,a]){
    for(const attr of ['Path=/','HttpOnly','SameSite=Lax','Secure','Max-Age=600'])assert.ok(flow.set.includes(attr));
    assert.doesNotMatch(flow.set,/Domain=/i);
    const res=await flow.finish({Cookie:[a.pair,b.pair].join('; ')});
    assert.equal(res.status,302);
    assert.equal(res.headers.get('location'),oauthEnv.APP_ORIGIN+'/');
    const set=res.headers.getSetCookie();
    assert.ok(set.some(s=>s.startsWith('folio_session=')));
    assert.ok(set.some(s=>s.startsWith(flow.pair.split('=')[0]+'=')&&s.includes('Max-Age=0')));
  }
});

test('캘린더 연결은 시작한 브라우저와 현재 로그인 계정을 모두 확인',async t=>{
  const {file}=await fixture(t,JSON.stringify(twoAccounts()),oauthEnv);
  for(const session of [null,otherSession,cookie]){
    const flow=await beginOAuth('calendar/connect',cookie);
    const sessionOnly=session===cookie;
    const res=await flow.finish({Cookie:[session?.Cookie,sessionOnly?'':flow.pair].filter(Boolean).join('; ')});
    assert.ok([400,403].includes(res.status));
    const {users}=JSON.parse(fs.readFileSync(file));
    assert.equal(users.u.googleCalendar,undefined);
    assert.equal(users.v.googleCalendar,undefined);
  }
  const flow=await beginOAuth('calendar/connect',cookie);
  const res=await flow.finish({Cookie:cookie.Cookie+'; '+flow.pair});
  assert.equal(res.headers.get('location'),oauthEnv.APP_ORIGIN+'/?calendar=connected');
  assert.ok(JSON.parse(fs.readFileSync(file)).users.u.googleCalendar.refreshToken);
});

async function calendarFixture(t,mode) {
  const db=twoAccounts();
  db.users.v.workspace.applications=[];
  db.users.u.workspace.interviews=[];
  db.users.u.workspace.applications[0].processSteps[0].date='2099-01-01';
  for(const user of Object.values(db.users))user.googleCalendar={refreshToken:user.id,eventIds:{}};
  if(mode==='DELETE')db.users.u.googleCalendar.eventIds['process:a:step']='prior';
  const {file}=await fixture(t,JSON.stringify(db),{TEST_CALENDAR:mode});
  const marker=name=>path.join(path.dirname(file),name);
  return {
    sync:(session=cookie)=>jsonRequest('calendar/sync',{},'POST',session),
    async paused(){
      for(let i=0;i<300;i++){
        if(fs.existsSync(marker('paused')))return;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail('가짜 응답 대기 시간 초과');
    },
    resume:()=>fs.writeFileSync(marker('resume'),''),
    operations:()=>fs.readFileSync(marker('operations'),'utf8').trim().split('\n'),
    read:()=>JSON.parse(fs.readFileSync(file)).users.u,
    original:db.users.u.workspace.applications[0]
  };
}

test('같은 일정의 동기화 요청 두 개가 모두 성공하고 Google에는 하나만 생성',async t=>{
  const c=await calendarFixture(t,'POST');
  const first=c.sync();
  await c.paused();
  const second=c.sync();
  await Promise.race([second,new Promise(resolve=>setTimeout(resolve,100))]);
  c.resume();
  const results=await Promise.all([first,second]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.deepEqual(c.operations(),['token','POST','token','PATCH']);
  assert.deepEqual(c.read().googleCalendar.eventIds,{'process:a:step':'event1'});
});

test('캘린더 인증 응답 대기 중 연결을 끊으면 일정을 보내지 않음',async t=>{
  const c=await calendarFixture(t,'token');
  const first=c.sync();
  await c.paused();
  assert.equal((await jsonRequest('calendar/disconnect',{},'POST')).status,204);
  c.resume();
  assert.equal((await first).status,401);
  assert.deepEqual(c.operations(),['token']);
  assert.equal(c.read().googleCalendar,undefined);
});

test('캘린더 동기화가 겹쳐도 계정별로 최신 일정만 한 번 생성',async t=>{
  const c=await calendarFixture(t,'POST');
  const first=c.sync();
  await c.paused();
  const second=c.sync();
  assert.equal((await c.sync(otherSession)).status,200);
  assert.deepEqual(c.operations(),['token','POST','token']);
  assert.equal((await jsonRequest('interviews',{company:'모의',date:'2099-02-02'},'POST')).status,201);
  c.resume();
  const results=await Promise.all([first,second]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.equal((await results[1].json()).data.total,2);
  assert.equal((await c.sync()).status,200);
  assert.equal(c.operations().filter(op=>op==='POST').length,2);
  assert.equal(Object.keys(c.read().googleCalendar.eventIds).length,2);
});

test('전형을 넘기고 곧바로 되돌리면 캘린더에 현재 단계만 남음',async t=>{
  const c=await calendarFixture(t,'DELETE');
  assert.equal((await jsonRequest('applications/a/advance',{},'POST')).status,200);
  const first=c.sync();
  await c.paused();
  assert.equal((await jsonRequest('applications/a',{...c.original,status:'전형 진행'})).status,200);
  const second=c.sync();
  c.resume();
  assert.deepEqual((await Promise.all([first,second])).map(r=>r.status),[200,200]);
  assert.deepEqual(c.operations(),['token','DELETE','token','POST']);
  assert.deepEqual(c.read().googleCalendar.eventIds,{'process:a:step':'event1'});
});

for(const action of ['연결 해제','계정 삭제'])test('캘린더 동기화 도중 '+action,async t=>{
  const c=await calendarFixture(t,'POST');
  const first=c.sync();
  await c.paused();
  const second=c.sync();
  const disconnect=action==='연결 해제';
  assert.equal((await (disconnect?jsonRequest('calendar/disconnect',{},'POST'):request('account',cookie,'DELETE'))).status,204);
  c.resume();
  assert.deepEqual((await Promise.all([first,second])).map(r=>r.status),[401,401]);
  assert.equal(c.read()?.googleCalendar,undefined);
  assert.deepEqual(c.operations(),['token','POST']);
});

for(const mode of ['timeout','fail'])test('앞 동기화 오류 후 대기 중인 요청 처리 · '+mode,async t=>{
  const c=await calendarFixture(t,mode);
  const first=c.sync();
  await c.paused();
  const second=c.sync();
  c.resume();
  assert.deepEqual((await Promise.all([first,second])).map(r=>r.status),[502,200]);
  assert.equal(c.operations().filter(op=>op==='POST').length,1);
});

test('이전 커리어 원본과 검토 기록을 보존하고 첨부와 제안을 계정별로 구분',async t=>{
  const db=twoAccounts();
  const oldSource={id:'old',type:'resume',name:'이전 이력서',rawText:'보관할 원문',status:'review',extractedAt:'2025-04-02'};
  const oldFacts=['review','verified','excluded'].map(status=>({
    id:status,category:'project',title:'예전 프로젝트 '+status,sourceIds:['old'],status,skills:['SQL'],description:'기록 유지'
  }));
  const w=db.users.u.workspace;
  w.profile={name:'모의 사용자'};
  w.careerSources=[oldSource];
  w.careerFacts=oldFacts;
  const {file}=await fixture(t,JSON.stringify(db));
  const read=async session=>(await (await request('bootstrap',session)).json()).data;
  assert.deepEqual((await read(cookie)).careerFacts,oldFacts);
  const pdf=Buffer.from('%PDF-1.4\nMock resume\n%%EOF');
  const upload=await jsonRequest('files',{name:'이력서.pdf',type:'application/pdf',data:pdf.toString('base64')},'POST');
  const {id}=(await upload.json()).data;
  const source={type:'resume',name:'이력서.pdf',attachmentId:id};
  assert.equal((await jsonRequest('career-sources',source,'POST')).status,201);
  assert.deepEqual(Buffer.from(await (await request('files/'+id)).arrayBuffer()),pdf);
  assert.deepEqual((await read(cookie)).careerFacts,oldFacts);
  assert.equal((await request('files/'+id,otherSession)).status,404);
  assert.equal((await jsonRequest('career-sources',source,'POST',otherSession)).status,404);
  assert.equal((await jsonRequest('career-facts/review',{title:'수정'},'PATCH',otherSession)).status,404);
  assert.equal((await jsonRequest('career-facts',{title:'두 번째 사용자'},'POST',otherSession)).status,201);
  const result=await jsonRequestForTool('folio_add_career_fact',{title:'새 제안',category:'experience'});
  assert.equal(result.structuredContent.status,'review');
  const other=await read(otherSession);
  assert.deepEqual(other.careerSources,[]);
  assert.deepEqual(other.careerFacts.map(f=>f.title),['두 번째 사용자']);
  assert.deepEqual((await read(cookie)).careerFacts.map(f=>f.title),['새 제안',...oldFacts.map(f=>f.title)]);
  const saved=JSON.parse(fs.readFileSync(file)).users.u.workspace;
  assert.deepEqual(saved.careerFacts.slice(1),oldFacts);
  assert.deepEqual(saved.careerSources.slice(1),[oldSource]);
});

test('입력 범위를 벗어난 변경은 거절하고 다른 계정의 저장은 유지',async t=>{
  const source=JSON.stringify(twoAccounts());
  const {file}=await fixture(t,source);
  let value='입력';
  for(let i=0;i<75;i++)value=i%2?[value]:{value};
  const response=await jsonRequest('jobs/one',{role:'변경',companyAnalysis:value});
  const other=await jsonRequest('jobs/two',{role:'저장 확인'},'PATCH',otherSession);
  assert.deepEqual([response.status,other.status],[400,200]);
  const {users}=JSON.parse(fs.readFileSync(file));
  assert.deepEqual(users.u.workspace,JSON.parse(source).users.u.workspace);
  assert.equal(users.v.workspace.jobs[1].role,'저장 확인');
  assert.equal((await request('bootstrap')).status,200);
});

test('자료 한도는 계정마다 UTF-8 바이트로 계산하며 MCP와 화면에 함께 적용',async t=>{
  const db=twoAccounts();
  Object.assign(db.users.u.workspace,{archivedApplications:[],discovery:{items:[],deleted:[]},watchCompanies:[],watchSeenAt:'',profile:{name:'가'}});
  const limit=Buffer.byteLength(JSON.stringify(db.users.u.workspace,null,2));
  db.users.u.workspace.profile.name='';
  const {file}=await fixture(t,JSON.stringify(db),{FOLIO_WORKSPACE_LIMIT_BYTES:String(limit)});
  assert.equal((await jsonRequest('profile',{name:'가'},'PUT')).status,200);
  const over=await jsonRequest('profile',{name:'가a'},'PUT');
  assert.equal(over.status,413);
  assert.match((await over.json()).message,/자료.*용량/);
  const result=await jsonRequestForTool('folio_save_job',{company:'새 회사',role:'연구원'});
  assert.equal(result.isError,true);
  assert.match(result.content[0].text,/자료.*용량/);
  assert.equal((await request('account/export')).status,200);
  const w=JSON.parse(fs.readFileSync(file)).users.u.workspace;
  assert.equal(w.profile.name,'가');
  assert.deepEqual(w.jobs,db.users.u.workspace.jobs);
  const upload=await uploadPdf();
  assert.equal(upload.status,413);
  const dir=path.join(path.dirname(file),'uploads','u');
  assert.ok(!fs.existsSync(dir)||!fs.readdirSync(dir).length);
});

test('이미 한도를 넘은 계정의 조회, 내보내기, 축소, 삭제와 다른 계정의 저장',async t=>{
  const db=twoAccounts(),w=db.users.u.workspace;
  w.jobs[0].description='한글'.repeat(1200);
  w.careerFacts.push({id:'old',title:'예전 기록'});
  const {file}=await fixture(t,JSON.stringify(db),{FOLIO_WORKSPACE_LIMIT_BYTES:'3000'});
  assert.equal((await request('bootstrap')).status,200);
  const original=(await (await request('account/export')).json()).data.workspace;
  assert.deepEqual(original.jobs,w.jobs);
  assert.equal((await jsonRequest('jobs/one',{description:w.jobs[0].description+'추가'})).status,413);
  assert.equal((await jsonRequest('jobs/one',{description:w.jobs[0].description.slice(0,-1)})).status,200);
  assert.equal((await jsonRequest('jobs/one',{description:'한글'.repeat(1000)})).status,200);
  assert.equal((await callTool('folio_save_job',{id:'one',description:'한글'.repeat(900)})).id,'one');
  assert.equal((await request('career-facts/old',cookie,'DELETE')).status,204);
  assert.equal((await request('applications/a',cookie,'DELETE')).status,204);
  assert.equal((await jsonRequest('profile',{name:'개별 저장'},'PUT',otherSession)).status,200);
  const {users}=JSON.parse(fs.readFileSync(file));
  assert.equal(users.u.workspace.jobs[0].description,'한글'.repeat(900));
  assert.equal(users.u.workspace.archivedApplications[0].id,'a');
  assert.equal(users.u.workspace.careerFacts.length,0);
  assert.equal(users.v.workspace.profile.name,'개별 저장');
});

const pdfSample=Buffer.from('%PDF-sample');
function uploadPdf(session=cookie){
  return jsonRequest('files',{name:'자료.pdf',type:'application/pdf',data:pdfSample.toString('base64')},'POST',session);
}
test('첨부 합계는 동시에 올려도 계정별로 제한하고 삭제한 용량을 다시 사용',async t=>{
  const {file}=await fixture(t,JSON.stringify(twoAccounts()),{FOLIO_ATTACHMENT_LIMIT_BYTES:String(pdfSample.length*2)});
  assert.equal((await uploadPdf()).status,201);
  const responses=await Promise.all([uploadPdf(),uploadPdf()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,413]);
  assert.match((await responses.find(r=>r.status===413).json()).message,/첨부.*용량/);
  assert.equal((await uploadPdf(otherSession)).status,201);
  const w=JSON.parse(fs.readFileSync(file)).users.u.workspace;
  assert.equal(w.attachments.length,2);
  assert.equal(fs.readdirSync(path.join(path.dirname(file),'uploads','u')).length,2);
  assert.equal((await request('files/'+w.attachments[0].id,cookie,'DELETE')).status,204);
  assert.equal((await uploadPdf()).status,201);
});
test('기존 첨부가 한도를 넘어도 내려받기, 기록 저장과 삭제 가능',async t=>{
  const db=twoAccounts();
  db.users.u.workspace.attachments=[{id:'legacy',name:'기존.pdf',storageName:'legacy.bin',type:'application/pdf'}];
  const {file}=await fixture(t,JSON.stringify(db),{FOLIO_ATTACHMENT_LIMIT_BYTES:String(pdfSample.length)});
  const dir=path.join(path.dirname(file),'uploads','u');
  fs.mkdirSync(dir,{recursive:true});
  const bytes=Buffer.concat([pdfSample,pdfSample]);
  fs.writeFileSync(path.join(dir,'legacy.bin'),bytes);
  assert.equal((await uploadPdf()).status,413);
  assert.deepEqual(Buffer.from(await (await request('files/legacy')).arrayBuffer()),bytes);
  assert.equal((await request('account/export')).status,200);
  assert.equal((await jsonRequest('jobs/one',{role:'변경'})).status,200);
  assert.equal((await request('files/legacy',cookie,'DELETE')).status,204);
  assert.equal((await uploadPdf()).status,201);
});

test('파일 저장 실패 뒤 두 계정 모두 마지막 성공 상태에서 계속 저장',async t=>{
  const {file}=await fixture(t,JSON.stringify(twoAccounts()));
  const original=(await (await request('bootstrap')).json()).data;
  fs.mkdirSync(file+'.tmp');
  try {
    const failed=await jsonRequest('jobs/one',{role:'미저장'});
    assert.equal(failed.status,500);
    assert.deepEqual(await failed.json(),{message:'저장하지 못했습니다.',code:'SAVE_FAILED'});
  } finally {
    fs.rmdirSync(file+'.tmp');
  }
  const current=(await (await request('bootstrap')).json()).data;
  assert.equal((await jsonRequest('jobs/two',{role:'둘째'},'PATCH',otherSession)).status,200);
  assert.equal((await jsonRequest('jobs/two',{role:'첫째'})).status,200);
  assert.deepEqual(current,original);
  const {users}=JSON.parse(fs.readFileSync(file));
  assert.deepEqual(users.u.workspace.jobs.map(j=>j.role),['기획','첫째']);
  assert.deepEqual(users.v.workspace.jobs.map(j=>j.role),['기획','둘째']);
});

test('저장 오류 응답은 경로 없이 화면과 MCP에 전달',async t=>{
  const db=twoAccounts();
  db.users.u.googleCalendar={refreshToken:'fixture',eventIds:{}};
  db.users.u.aiKeys[0].lastUsedAt='2099-01-01';
  const {file}=await fixture(t,JSON.stringify(db));
  const upload=()=>jsonRequest('files',{name:'모의.pdf',type:'application/pdf',data:Buffer.from('%PDF-local').toString('base64')},'POST');
  const uploadDir=path.join(path.dirname(file),'uploads');
  fs.writeFileSync(uploadDir,'');
  const failed=await upload();
  assert.equal(failed.status,500);
  assert.deepEqual(await failed.json(),{message:'저장하지 못했습니다.',code:'SAVE_FAILED'});
  fs.unlinkSync(uploadDir);
  fs.mkdirSync(file+'.tmp');
  for(const [route,data] of [
    ['discovery/postings',{title:'모의',url:'https://example.org/job'}],
    ['watch-companies',{name:'모의'}],['calendar/sync',{}],['auth/logout',{}]
  ]){
    const res=await jsonRequest(route,data,'POST');
    assert.equal(res.status,500,route);
    assert.deepEqual(await res.json(),{message:'저장하지 못했습니다.',code:'SAVE_FAILED'});
  }
  const res=await jsonRequest('mcp',{jsonrpc:'2.0',id:12,method:'tools/call',params:{
    name:'folio_add_career_fact',arguments:{title:'모의',category:'project'}
  }},'POST',bearer);
  assert.equal(res.status,500);
  assert.deepEqual(await res.json(),{jsonrpc:'2.0',id:12,error:{code:-32603,message:'저장하지 못했습니다.'}});
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),db);
  fs.rmdirSync(file+'.tmp');
  assert.equal((await upload()).status,201);
});

test('일부 항목만 유효한 요청을 거절하면 조회와 다음 저장에 반영되지 않음',async t=>{
  const {file}=await fixture(t,JSON.stringify(twoAccounts()));
  const {data}=await (await jsonRequest('discovery/postings',{
    title:'검색 기획',url:'https://example.org/job'
  },'POST')).json();
  const result=await jsonRequest('discovery/postings/'+data.id,{hidden:true,tags:'오류'});
  assert.equal(result.status,400);
  const workspace=(await (await request('bootstrap')).json()).data;
  const next=await jsonRequest('jobs/two',{role:'기록'},'PATCH',otherSession);
  assert.equal(next.status,200);
  assert.equal(workspace.discovery.items[0].hidden,false);
  assert.equal(JSON.parse(fs.readFileSync(file)).users.u.workspace.discovery.items[0].hidden,false);
});

test('원본과 연결 키는 저장 실패 뒤에도 사용 가능',async t=>{
  const {file}=await fixture(t,JSON.stringify(twoAccounts()));
  const pdf=Buffer.from('%PDF-local');
  const upload=await jsonRequest('files',{name:'예시.pdf',type:'application/pdf',data:pdf.toString('base64')},'POST');
  const {id}=(await upload.json()).data;
  const original=fs.readFileSync(file);
  fs.mkdirSync(file+'.tmp');
  try {
    for(const route of ['files/'+id,'ai-keys/fake','account']) {
      assert.ok((await request(route,cookie,'DELETE')).status>=400);
    }
    assert.ok((await jsonRequest('workspace/reset',{},'POST')).status>=400);
    assert.ok((await jsonRequest('ai-keys',{name:'미저장'},'POST')).status>=400);
  } finally {
    fs.rmdirSync(file+'.tmp');
  }
  assert.deepEqual(fs.readFileSync(file),original);
  assert.deepEqual(Buffer.from(await (await request('files/'+id)).arrayBuffer()),pdf);
  assert.deepEqual((await (await request('ai-keys')).json()).data.map(k=>k.id),['fake']);
  assert.equal((await jsonRequestForTool('folio_add_career_fact',{title:'확인',category:'project'})).structuredContent.status,'review');
});

test('기존 자료를 처음 열 때 저장이 실패하면 다음 조회에서 다시 반영',async t=>{
  const db=twoAccounts();
  delete db.users.u.workspace.careerVaultVersion;
  const {file}=await fixture(t,JSON.stringify(db));
  fs.mkdirSync(file+'.tmp');
  try {
    assert.ok((await request('bootstrap')).status>=400);
  } finally {
    fs.rmdirSync(file+'.tmp');
  }
  assert.equal((await jsonRequest('jobs/one',{role:'두 번째'},'PATCH',otherSession)).status,200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).users.u.workspace,db.users.u.workspace);
  assert.equal((await request('bootstrap')).status,200);
  assert.equal(JSON.parse(fs.readFileSync(file)).users.u.workspace.careerVaultVersion,1);
});

test('텍스트 이력서는 전체를 저장하고 한도를 넘기면 저장 전 안내',async t=>{
  await fixture(t,database());
  const rawText='가'.repeat(149_999)+'끝';
  const add=text=>jsonRequest('career-sources',{name:'문서',rawText:text},'POST');
  const rejected=await add(rawText+'장');
  assert.equal(rejected.status,400);
  assert.match((await rejected.json()).message,/150,000/);
  assert.equal((await add(rawText)).status,201);
  const {data}=await (await request('bootstrap')).json();
  assert.equal(data.careerSources.length,1);
  assert.equal(data.careerSources[0].rawText,rawText);
  assert.deepEqual(data.careerFacts,[]);
});

test('수정 시각과 단계 ID가 없는 지원도 처음 변경한 뒤 오래된 요청을 거절', async t => {
  const db = JSON.parse(database());
  const item = db.users.u.workspace.applications[0];
  item.processSteps = ['과제','면접'].map(name => ({name,status:'예정',date:'',dateTbd:true}));
  const {file} = await fixture(t, JSON.stringify(db));
  const path = 'applications/' + item.id;
  const first = await jsonRequest(path + '/advance?expectedUpdatedAt=', {}, 'POST');
  assert.equal(first.status, 200);
  const latest = (await first.json()).data.application;
  assert.equal(latest.nextProcess, '면접');
  const before = fs.readFileSync(file, 'utf8');
  for (const [url,method] of [[path,'PATCH'],[path+'/advance','POST']]) {
    const stale = await jsonRequest(url + '?expectedUpdatedAt=', {processSteps:item.processSteps,company:'다른 회사',memo:'이전 글'}, method);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'APPLICATION_CHANGED');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
  const saved = await jsonRequest(path + '?expectedUpdatedAt=' + encodeURIComponent(latest.updatedAt), {memo:'새 메모'});
  assert.equal(saved.status, 200);
  const stored = JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace.applications[0];
  assert.equal(stored.memo, '새 메모');
  assert.equal(stored.processSteps[0].status, '완료');
  assert.equal(Object.hasOwn(stored,'expectedUpdatedAt'), false);
});

test('서류 결과 포함 경로는 유효한 지원만 한 번에 저장하고 기존 경로도 유지', async t => {
  const {file} = await fixture(t, database());
  const original = fs.readFileSync(file, 'utf8');
  const path = 'applications/with-document-result';
  const form = {company:'가상서류',role:'테스트',status:'결과 대기',documentResult:'불합격'};
  assert.equal((await jsonRequest(path, form, 'POST', {})).status, 401);
  for (const [data,code] of [
    [{...form,documentResult:undefined},'INVALID_DOCUMENT_RESULT'],
    [{...form,documentResult:'오류'},'INVALID_DOCUMENT_RESULT'],
    [{...form,processSteps:[null]},'INVALID_PROCESS_STEPS']
  ]) {
    const response = await jsonRequest(path, data, 'POST');
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, code);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
  for (const [route,documentResult] of [[path,'불합격'],['applications','합격']]) {
    const response = await jsonRequest(route, {...form,documentResult}, 'POST');
    assert.equal(response.status, 201);
    const {data} = await response.json();
    assert.equal(data.documentResult, documentResult);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).users.u.workspace.applications;
    assert.deepEqual(saved.filter(row => row.id === data.id).map(row => row.documentResult), [documentResult]);
  }
});

test('면접 목록이 null인 옛 계정에 첫 면접을 추가해도 원래 공고는 유지', async t => {
  const db = JSON.parse(database());
  db.users.u.workspace.interviews = null;
  delete db.users.u.workspace.jobs[0].company;
  delete db.users.u.workspace.jobs[1].role;
  const {file} = await fixture(t, JSON.stringify(db));
  const form = {company:'가상면접', role:'개발', date:'2035-01-03', type:'직무 인터뷰'};
  assert.equal((await jsonRequest('interviews', form, 'POST')).status, 201);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).users.u.workspace;
  assert.deepEqual(saved.jobs, db.users.u.workspace.jobs);
  assert.deepEqual(saved.interviews.map(i => i.company), [form.company]);
});

test('두 계정이 같은 공고로 지원해도 초안, 진행 단계와 면접 메모는 각자에게만 표시', async t => {
  await fixture(t, JSON.stringify(twoAccounts()));
  const company = '가상공동공고', role = '기획';
  const writers = [
    { name: '첫째', status: '지원 준비', session: undefined },
    { name: '둘째', status: '전형 진행', session: otherSession }
  ];

  for (const { name, status, session } of writers) {
    const create = async (path, value) => {
      const response = await jsonRequest(path, value, 'POST', session);
      const result = await response.json();
      assert.equal(response.status, 201, path + ' ' + result.code + ' ' + result.message);
      return result.data;
    };
    const job = await create('jobs', { company, role, skills: [], description: name + ' 공고' });
    await create('applications', { jobId: job.id, company, role, status, memo: name + ' 초안' });
    await create('interviews', { company, role, type:'면접', date:'2035-03-15T14:00', memo: name + ' 면접' });
  }

  for (const { name, status, session } of writers) {
    const response = await request('bootstrap', session);
    assert.equal(response.status, 200);
    const {jobs, applications, interviews} = (await response.json()).data;
    const own = jobs.filter(job => job.company === company);
    assert.deepEqual(own.map(job => job.description), [name + ' 공고']);
    assert.deepEqual(applications.filter(app => app.jobId === own[0].id).map(app => [app.memo, app.status]),
      [[name + ' 초안', status]]);
    assert.deepEqual(interviews.filter(item => item.company === company).map(item => item.memo), [name + ' 면접']);
    const other = writers.find(writer => writer.name !== name);
    assert.ok(!applications.some(app => app.memo === other.name + ' 초안'));
  }
});

test('공고 삭제 · 보관·관심만 함께 삭제하고 문서와 면접은 보존, 다른 계정과 AI는 차단', async t => {
  const db = twoAccounts(), w = db.users.u.workspace;
  const job = { id:'unique', company:'가상연못', role:'설계', pageContent:'과거 메모' };
  w.jobs.push(job);
  w.applications.push({ id:'interest', jobId:job.id, status:'관심' });
  w.archivedApplications = [{ id:'old', jobId:job.id, status:'불합격' }, { id:'keep', jobId:'one' }];
  w.docs.push({ id:'draft', jobId:job.id, content:'원문' });
  w.interviews = [{ id:'meeting', company:job.company, role:job.role, date:'2099-02-10' }];
  const {file} = await fixture(t,JSON.stringify(db));
  const route = 'jobs/unique';
  assert.equal((await request(route,otherSession,'DELETE')).status,404);
  assert.equal((await request(route+'/deletion',otherSession)).status,404);
  assert.equal((await request(route,bearer,'DELETE')).status,403);
  assert.equal((await request(route,{...cookie,Origin:'https://example.invalid'},'DELETE')).status,403);
  const plan = (await (await request(route+'/deletion')).json()).data;
  assert.deepEqual([plan.interests,plan.archived,plan.documents,plan.notes],[1,1,1,true]);
  assert.equal((await jsonRequest(route,{version:plan.version},'DELETE')).status,204);
  const {users} = JSON.parse(fs.readFileSync(file,'utf8')), current = users.u.workspace;
  assert.deepEqual(users.v,db.users.v);
  assert.deepEqual(current.jobs,workspace.jobs);
  assert.deepEqual(current.applications,workspace.applications);
  assert.deepEqual(current.archivedApplications,[w.archivedApplications[1]]);
  assert.deepEqual(current.docs,[{id:'doc'},{id:'draft',content:'원문'}]);
  assert.deepEqual(current.interviews,w.interviews);
  assert.equal((await jsonRequest('applications',{jobId:job.id,company:job.company,role:job.role},'POST')).status,404);
  assert.equal((await request(route,cookie,'DELETE')).status,404);
});

test('공고 삭제 · 다른 전형과 첨부 파일, 이전 하위 페이지 첨부, 확인 뒤 변경을 보호', async t => {
  const db = JSON.parse(database()), w = db.users.u.workspace;
  w.applications[0].status='전형 진행';
  w.applications.push({id:'interest',jobId:'two',status:'관심'});
  w.jobs[0].pages[0].children=[{attachmentIds:['pdf']}];
  w.jobs.push({id:'linked',attachmentIds:['pdf']},{id:'editable',company:'가상별',role:'기획'});
  w.attachments=[{id:'pdf',name:'샘플.pdf'}];
  const {file}=await fixture(t,JSON.stringify(db));
  for(const [id,hint] of [['two',/보관함/],['one',/첨부/],['linked',/첨부/]]) {
    const result=await request('jobs/'+id,cookie,'DELETE');
    assert.equal(result.status,409);
    assert.match((await result.json()).message,hint);
  }
  const route='jobs/editable';
  const plan=(await (await request(route+'/deletion')).json()).data;
  assert.equal((await jsonRequest(route,{role:'변경'})).status,200);
  assert.equal((await jsonRequest(route,{version:plan.version},'DELETE')).status,409);
  const current=JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace;
  assert.deepEqual(current.jobs.slice(0,3),w.jobs.slice(0,3));
  assert.equal(current.jobs.at(-1).role,'변경');
  assert.deepEqual(current.applications,w.applications);
  assert.deepEqual(current.attachments,w.attachments);
});

test('공고 삭제 · 추천 원본과 관심 제거, 같은 출처와 URL 재수신 차단, 수동 추가 허용', async t => {
  await fixture(t,database());
  const route='discovery/postings';
  const post=(path,data)=>jsonRequest(path,data,'POST');
  const raw={company:'예시우주',title:'개발',url:'https://example.org/j/1',externalId:'test-id'};
  const item=(await (await post(route,raw)).json()).data;
  const decision=route+'/'+item.id+'/decision';
  const {job,application}=(await (await post(decision,{decision:'registered'})).json()).data;
  const path='jobs/'+job.id;
  const plan=(await (await request(path+'/deletion')).json()).data;
  assert.equal(plan.postings,1);
  const rpc=(method,params)=>jsonRequest('mcp',{jsonrpc:'2.0',id:1,method,params},'POST',bearer).then(r=>r.json());
  const listing=await rpc('tools/list',{});
  assert.ok(!listing.result.tools.some(tool=>/delete|remove/.test(tool.name)));
  assert.equal((await jsonRequest(path,{version:plan.version},'DELETE')).status,204);
  assert.equal((await post(decision,{decision:'registered'})).status,404);
  for(const payload of [{...raw,url:raw.url+'-new'},{...raw,externalId:'changed',url:raw.url+'?utm_source=test'}]){
    assert.equal((await post(route,payload)).status,409);
  }
  const data=(await (await request('bootstrap')).json()).data;
  assert.ok(!data.jobs.some(j=>j.id===job.id));
  assert.ok(!data.applications.some(a=>a.id===application.id));
  assert.ok(!data.discovery.items.some(p=>p.id===item.id));
  const replay=await rpc('tools/call',{name:'folio_add_recommendations',arguments:{postings:[{...raw,manualRestore:true}]}});
  assert.match(JSON.stringify(replay.result),/삭제한 추천 공고/);
  assert.equal((await post(route,{...raw,manualRestore:true})).status,201);
  assert.equal((await post('jobs',{company:raw.company,role:raw.title,url:raw.url})).status,201);
});


test('공고 삭제 · 저장 실패 시 공고, 추천과 보관 기록 모두 유지', async t => {
  const db=JSON.parse(database()), w=db.users.u.workspace;
  const posting={id:'original',savedJobId:'one',url:'https://example.org/original',sources:[]};
  w.discovery={items:[posting],deleted:[]};
  w.archivedApplications=[{id:'archive',jobId:'one',status:'지원 준비'}];
  const {file}=await fixture(t,JSON.stringify(db));
  const route='jobs/one', plan=(await (await request(route+'/deletion')).json()).data;
  fs.mkdirSync(file+'.tmp');
  assert.equal((await jsonRequest(route,{version:plan.version},'DELETE')).status,500);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace,w);
  const latest=(await (await request(route+'/deletion')).json()).data;
  assert.deepEqual(latest,plan);
});

test('추천 결정 · 구형 화면과 MCP가 같은 결정을 반복해도 빈 칸은 덮지 않는다', async t=>{
  assert.ok((await fixture(t,database())).ready);
  const path='discovery/postings';
  for(const decision of ['registered','rejected']){
    const {data:{id}}=await (await jsonRequest(path,{
      company:'가상'+decision,title:'설계',url:'https://example.org/'+decision
    },'POST')).json();
    const post=data=>jsonRequest(path+'/'+id+'/decision',{decision,...data},'POST');
    const read=()=>callTool('folio_get',{section:'recommendations',id});
    const first=(await (await post({reasons:['근무지'],note:'모의 의견'})).json()).data;
    for(const body of [{},{reasons:[],note:''},{reasons:[' ',''],note:'   '}]){
      const res=await post(body);
      assert.equal(res.status,200);
      assert.deepEqual((await res.json()).data.posting.decision,first.posting.decision);
    }
    const repeat=await callTool('folio_decide_recommendation',{id,decision});
    assert.equal(repeat.applicationId,first.application?.id||'');
    await callTool('folio_decide_recommendation',{id,decision,reasons:null,note:null});
    assert.deepEqual((await read()).decision,first.posting.decision);
    await post({reasons:[],note:'다른 의견'});
    assert.deepEqual((await read()).decision.reasons,['근무지']);
    await post({reasons:['거리'],note:''});
    assert.equal((await read()).decision.note,'다른 의견');
    const current=(await read()).decision;
    const change={decision,replaceDetails:true,reasons:[],note:''};
    assert.equal((await post(change)).status,400);
    assert.equal((await post({...change,expectedDecidedAt:first.posting.decision.decidedAt})).status,409);
    assert.deepEqual((await read()).decision,current);
    await callTool('folio_decide_recommendation',{id,...change,expectedDecidedAt:current.decidedAt});
    const cleared=(await read()).decision;
    assert.deepEqual([cleared.kind,cleared.reasons,cleared.note],[decision,[],'']);
    assert.notEqual(cleared.decidedAt,current.decidedAt);
    if(first.application)assert.equal((await callTool('folio_get',{section:'applications',id:first.application.id})).memo,'근무지 · 모의 의견');
  }
});

test('추천 결정 · 거절을 뒤집는 오래된 화면과 봇을 멈추고 확인한 변경만 반영한다', async t=>{
  const {file}=await fixture(t,database());
  const {data:{id}}=await (await jsonRequest('discovery/postings',{
    company:'모의숲',title:'편집',url:'https://example.org/forest'
  },'POST')).json();
  const path='discovery/postings/'+id;
  const post=change=>jsonRequest(path+'/decision',change,'POST');
  const reject={decision:'rejected',reasons:['근무 지역'],note:'거절한 곳'};
  const interest={decision:'registered',reasons:[],note:''};
  const {data:{posting}}=await (await post(reject)).json();
  const workspace=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace;
  const snapshot=workspace();
  for(const change of [interest,{...interest,expectedDecidedAt:''},{...interest,reasons:['경험']}]){
    const res=await post(change);
    assert.equal(res.status,409);
    assert.match((await res.json()).message,/다른 기기에서 거절했어요/);
  }
  const conflict=await jsonRequestForTool('folio_decide_recommendation',{id,decision:'registered'});
  assert.equal(conflict.isError,true);
  assert.match(conflict.content[0].text,/거절했어요/);
  assert.equal((await jsonRequest(path,{hidden:false,expectedDecidedAt:'old'})).status,409);
  assert.deepEqual(workspace(),snapshot);
  const ok=await callTool('folio_decide_recommendation',{id,decision:'registered',expectedDecidedAt:posting.decision.decidedAt});
  assert.ok(ok.applicationId);
  assert.equal((await callTool('folio_get',{section:'applications',id:ok.applicationId})).memo,'');
  assert.equal((await post(reject)).status,409);
  assert.equal((await post({...reject,expectedDecidedAt:posting.decision.decidedAt})).status,409);
  assert.equal((await callTool('folio_get',{section:'recommendations',id})).decision.kind,'registered');
});

test('추천 결정 · 같은 요청은 이미 저장된 결과를 반환하고 오래된 변경만 거부한다',async t=>{
  const {file,ready}=await fixture(t,database());
  assert.ok(ready);
  const workspace=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace;
  for(const decision of ['registered','rejected']){
    const {data:{id}}=await (await jsonRequest('discovery/postings',{
      company:'모의'+decision,title:'설계',url:'https://example.org/repeat-'+decision
    },'POST')).json();
    const post=data=>jsonRequest('discovery/postings/'+id+'/decision',{decision,expectedDecidedAt:'',...data},'POST');
    const details={reasons:['근무지'],note:'원래 의견'};
    const {data:first}=await (await post(details)).json();
    const snapshot=workspace();
    for(const body of [{},{reasons:[' '],note:'  '},{expectedDecidedAt:'old'},details,{reasons:[' 근무지 ','근무지']}]){
      const res=await post(body);
      assert.equal(res.status,200);
      assert.deepEqual((await res.json()).data,first);
    }
    const result=await callTool('folio_decide_recommendation',{id,decision,expectedDecidedAt:''});
    assert.equal(result.applicationId,first.application?.id||'');
    for(const body of [{note:'새 의견'},{reasons:['새 이유']},{decision:decision==='registered'?'rejected':'registered'},
      {replaceDetails:true,expectedDecidedAt:'old',reasons:[],note:''},
      {replaceDetails:true,expectedDecidedAt:'old',...details}]){
      assert.equal((await post(body)).status,409);
    }
    assert.deepEqual(workspace(),snapshot);
  }
});

test('추천 결정 · 화면과 봇의 null 옵션은 생략과 같고 잘못된 타입은 거부한다',async t=>{
  assert.ok((await fixture(t,database())).ready);
  const {data:{id}}=await (await jsonRequest('discovery/postings',{
    company:'모의단풍',title:'기획',url:'https://example.org/null-options'
  },'POST')).json();
  const path='discovery/postings/'+id;
  const options={expectedDecidedAt:null,replaceDetails:null};
  const post=data=>jsonRequest(path+'/decision',{decision:'rejected',...data},'POST');
  const first=await post({...options,reasons:['거리'],note:'남길 의견'});
  assert.equal(first.status,200);
  const {data:{posting}}=await first.json();
  await callTool('folio_decide_recommendation',{id,decision:'rejected',...options,reasons:null,note:null});
  assert.deepEqual((await callTool('folio_get',{section:'recommendations',id})).decision,posting.decision);
  assert.equal((await post({...options,decision:'registered'})).status,409);
  assert.equal((await post({...options,note:'새 의견'})).status,200);
  assert.equal((await callTool('folio_get',{section:'recommendations',id})).decision.note,'새 의견');
  assert.equal((await post({expectedDecidedAt:'',note:'덮기 시도'})).status,409);
  for(const body of [{expectedDecidedAt:false},{replaceDetails:0},{replaceDetails:'false'}]){
    assert.equal((await post(body)).status,400);
  }
  assert.equal((await jsonRequest(path,{hidden:false,expectedDecidedAt:null})).status,200);
  const listing=await (await jsonRequest('mcp',{jsonrpc:'2.0',id:1,method:'tools/list'},'POST',bearer)).json();
  const schema=listing.result.tools.find(x=>x.name==='folio_decide_recommendation').inputSchema.properties;
  assert.deepEqual(schema.expectedDecidedAt.type,['string','null']);
  assert.deepEqual(schema.replaceDetails.type,['boolean','null']);
});

test('추천 결정 · 이유를 지울 때 최신 결정 시각이 빠졌다면 필요한 칸을 알려 준다',async t=>{
  assert.ok((await fixture(t,database())).ready);
  const {data:{id}}=await (await jsonRequest('discovery/postings',{
    company:'가상바다',title:'개발',url:'https://example.org/clear'
  },'POST')).json();
  const path='discovery/postings/'+id+'/decision';
  const decision='registered';
  const {data:{posting}}=await (await jsonRequest(path,{decision,note:'남길 내용'},'POST')).json();
  for(const expectedDecidedAt of [undefined,null,'','  ']){
    const body={decision,replaceDetails:true,reasons:[],note:'',expectedDecidedAt};
    const res=await jsonRequest(path,body,'POST');
    assert.equal(res.status,400);
    assert.match((await res.json()).message,/최신.*expectedDecidedAt/);
    const error=await jsonRequestForTool('folio_decide_recommendation',{id,...body});
    assert.equal(error.isError,true);
    assert.match(error.content[0].text,/최신.*expectedDecidedAt/);
  }
  assert.deepEqual((await callTool('folio_get',{section:'recommendations',id})).decision,posting.decision);
});

test('추천 결정 · 등록만 한 옛 공고에 관심을 저장하면 지원 한 건이 남는다',async t=>{
  const db=JSON.parse(database());
  const decision={kind:'registered',reasons:['직무'],note:'기존 의견',decidedAt:'2026-11-25T00:00:00.000Z'};
  const item={id:'legacy',savedJobId:'one',company:'모의',title:'기획',url:'https://example.org/legacy',sources:[],decision};
  db.users.u.workspace.discovery={items:[item]};
  const {file,ready}=await fixture(t,JSON.stringify(db));
  assert.ok(ready);
  const saved=()=>JSON.parse(fs.readFileSync(file,'utf8')).users.u.workspace;
  const res=await jsonRequest('discovery/postings/legacy/decision',{decision:'registered',expectedDecidedAt:decision.decidedAt},'POST');
  assert.equal(res.status,200);
  const {data:{posting,application}}=await res.json();
  assert.ok(application?.id);
  assert.equal(posting.applicationId,application.id);
  assert.deepEqual([application.jobId,application.status,application.memo],['one','관심','직무 · 기존 의견']);
  assert.deepEqual(saved().applications.filter(a=>a.jobId==='one'),[application]);
  const retry=await callTool('folio_decide_recommendation',{id:item.id,decision:'registered'});
  assert.equal(retry.applicationId,application.id);
  assert.deepEqual(saved().discovery.items[0].decision,decision);
  assert.deepEqual(saved().applications.filter(a=>a.jobId==='one'),[application]);
});
