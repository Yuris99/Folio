const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {data,start}=require('./test-career-fixture.cjs');
const career=require('./lib/career');
const {tools}=require('./lib/folio-mcp');
const proposal=(s,book=s.book,share=false)=>({owner:s.owner,revision:s.revision,book,share});
const plan=(id,book)=>({id,name:'모눈별 공방',caps:{award:'2'},order:book.entries.map(e=>e.id).reverse(),ids:[],omit:[],format:0,limit:''});
async function fixture(t,options){
  const s=await start(48038,options);
  t.after(async()=>{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true});});
  return s;
}
test('원문과 파일 연결 보존, 중복 없는 변환과 되돌리기',()=>{
  const w=data(),old=JSON.stringify(w),book=career.migrate(w);
  assert.equal(book.entries.length,12);
  assert.equal(book.entries.filter(r=>r.kind==='award').length,4);
  assert.equal(book.entries.find(r=>r.kind==='project').values.start,'2093-01');
  assert.equal(book.entries.find(r=>r.kind==='project').values.end,undefined);
  assert.equal(book.entries.find(r=>r.kind==='work').values.start,undefined);
  assert.equal(book.entries.find(r=>r.kind==='language').values.score,'0');
  assert.ok(book.entries.every(r=>r.checked.length===0));
  assert.equal(JSON.stringify(w),old);
  const migrated={...w,careerBook:book,careerRevision:'v2'};
  assert.deepEqual(career.migrate(migrated),book);
  assert.equal(JSON.stringify(career.rollback(migrated)),old);
  book.entries[0].values.name='새 이름';
  assert.throws(()=>career.rollback(migrated),/보존/);
});
test('계정별 저장, 읽기, 전체 내보내기, 두 창 충돌, 실패 원복',async t=>{
  const {call,dir}=await fixture(t);
  const a=await call(),b=await call(undefined,undefined,'second');
  assert.equal(b.book.entries.length,0);
  await call('career-book',proposal(a),'second',403);
  const stale=structuredClone(a);
  a.book.entries[0].values.name='첫 창';
  a.book.plans.push(plan('a0',a.book));
  const first=await call('career-book',proposal(a));
  await call('career-book',proposal(stale),'first',409);
  assert.deepEqual(await call(),first);
  assert.deepEqual(await call(undefined,undefined,'second'),b);
  const out=(await call('account/export')).workspace;
  assert.deepEqual(out.careerBook,first.book);
  for(const k of ['profile','careerSources','careerFacts','stories'])assert.deepEqual(out[k],data()[k]);
  assert.equal(out.attachments[0].id,'pdf');
  const fail=structuredClone(first);
  fail.book.entries[0].values.name='실패 초안';
  const tmp=path.join(dir,'db.json.tmp');
  fs.mkdirSync(tmp);
  try{assert.equal((await call('career-book',proposal(fail),'first',500)).code,'SAVE_FAILED');}
  finally{fs.rmdirSync(tmp);}
  assert.deepEqual(await call(),first);
  assert.deepEqual((await call('career-book',proposal(fail))).book,fail.book);
});
test('기록과 순서 형식 검증, 원본 누락 거절, 계정 한도 적용',async t=>{
  const {call}=await fixture(t,{limit:40000});
  const before=await call();
  for(const edit of [r=>r.entries.pop(),r=>r.entries[1].values.start='2094-02-30',r=>r.entries[1].checked=['absent'],
    r=>r.entries[1].values.email='비공개',r=>r.plans.push(plan('bad id',r)),r=>r.plans.push({...plan('a0',r),order:['profile','profile']}),
    r=>r.plans.push({...plan('a0',r),caps:{award:'-1'}}),r=>r.grants=['contact']]){
    const b=structuredClone(before.book);edit(b);await call('career-book',proposal(before,b),'first',400);
  }
  const large=structuredClone(before.book);
  large.entries[0].values.summary='글'.repeat(20000);
  await call('career-book',proposal(before,large),'first',413);
  assert.deepEqual(await call(),before);
  await call('career-book',proposal(before));
});
test('MCP 기존 형식, 확인 여부, 개별 허용과 만료, 지원별 순서와 개수',async t=>{
  const {call,bot}=await fixture(t);
  assert.equal(tools.length,14);
  const initial=await call(),book=initial.book;
  const fields={format:'fields'};
  assert.deepEqual(await bot(fields),{version:2,records:[]});
  const basic=book.entries[0];
  basic.checked=['name','email','address','branch'];
  basic.values.target='미확인 목표';
  const awards=book.entries.filter(r=>r.kind==='award');
  for(const r of awards)r.checked=['name','start'];
  const first=plan('a0',book),second=plan('a1',book);
  second.order=book.entries.map(x=>x.id);second.caps={};second.ids=[awards[1].id,awards[0].id];
  book.plans.push(first,second);
  let saved=await call('career-book',proposal(initial));
  const old=await bot();
  assert.deepEqual(Object.keys(old),['profile','verifiedFacts','waitingForReview']);
  assert.deepEqual(old.profile,{name:'별토리'});
  assert.equal(old.waitingForReview,1);
  assert.deepEqual(Object.keys(old.verifiedFacts[0]),['id','category','title','organization','period','description','achievements','skills']);
  assert.deepEqual(old.verifiedFacts.map(f=>f.title),awards.map(x=>x.values.name));
  const selected=async id=>(await bot({...fields,applicationId:id})).records;
  assert.deepEqual((await selected('a0')).map(r=>[r.id,r.priority]),[[awards[3].id,1],[awards[2].id,2]]);
  assert.deepEqual((await selected('a1')).map(r=>r.id),[awards[0].id,awards[1].id]);
  assert.deepEqual((await bot({applicationId:'a0'})).profile,{});
  for(const id of ['','foreign',null])assert.equal((await bot({...fields,applicationId:id})).isError,true);
  const requested={...fields,includeContact:true,includeMilitary:true};
  const blocked=/example.org|별시|가상군|확인 전 원문|미확인 목표|생년|번호-비공개|봇 제안/;
  for(const r of [old,await bot(requested),await bot({includeContact:true}),await bot({},'folio_overview')])assert.doesNotMatch(JSON.stringify(r),blocked);
  saved.book.grants=['contact'];
  saved.book.grantFor={keyId:'demob',applicationId:''};
  await call('career-book',proposal(saved,saved.book,true),'first',400);
  saved.book.grantFor={keyId:'demoa',applicationId:''};
  saved=await call('career-book',proposal(saved,saved.book,true));
  assert.ok(saved.book.until>Date.now());
  assert.deepEqual((await bot(requested)).records[0].fields,{name:'별토리',email:'star@example.org'});
  assert.doesNotMatch(JSON.stringify(await bot({...requested,keyId:'demoa'},'folio_get_career',true)),blocked);
  saved.book.grantFor.applicationId='a0';
  saved.book.plans[0].ids.push('profile');
  await call('career-book',proposal(saved),'first',400);
  saved=await call('career-book',proposal(saved,saved.book,true));
  assert.doesNotMatch(JSON.stringify(await bot(requested)),blocked);
  assert.equal((await bot({...requested,applicationId:'a0'})).records[0].fields.email,'star@example.org');
  assert.doesNotMatch(JSON.stringify(await bot({...requested,applicationId:'a0'},'folio_get_career',true)),blocked);
  saved.book.plans[0].ids=[];
  saved.book.grantFor.applicationId='';
  saved.book.grants=['military','address'];
  saved=await call('career-book',proposal(saved,saved.book,true));
  assert.deepEqual((await bot(requested)).records[0].fields,{name:'별토리',branch:'가상군',address:'별시 종이길 1'});
  assert.doesNotMatch(JSON.stringify(await bot(fields)),blocked);
  assert.doesNotMatch(JSON.stringify(await bot({includeMilitary:true})),/가상군/);
  const expired={...saved.book,until:1};
  assert.doesNotMatch(JSON.stringify(career.fieldsResponse({careerBook:expired},undefined,requested,'demoa')),blocked);
  saved.book.entries.find(r=>r.id===awards[3].id).checked=[];
  saved=await call('career-book',proposal(saved));
  assert.deepEqual((await selected('a0')).map(r=>r.id),[awards[2].id]);
  saved.book.plans[0].caps.award='0';
  saved=await call('career-book',proposal(saved));
  assert.deepEqual(await selected('a0'),[]);
  saved.book.plans.shift();
  await call('career-book',proposal(saved),'first',400);
});
test('화면과 서버의 칸, 민감도, 기본 및 지원별 순서 일치',async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const ui=await vite.ssrLoadModule('/src/career/model.ts');
  const book=career.migrate(data());
  for(const key of Object.keys(ui.titles)){
    const fields=ui.fields(key);
    assert.deepEqual(fields.map(x=>x.key),career.columns[key].split(' '));
    for(const field of fields)assert.equal(field.private,Object.keys(career.access).find(k=>career.access[k].includes(field.key)));
  }
  for(const row of book.entries)row.checked=Object.keys(row.values).filter(k=>!career.access.self.includes(k));
  const p=plan('a0',book);
  p.omit.push('awards:2');p.ids.push('profile','projects:0');
  for(const selected of [undefined,p]){
    assert.deepEqual(ui.publish(book,selected),career.fieldsResponse({careerBook:book},selected));
  }
});
test('오래된 자동 후보와 옛 확인 기록은 칸별 확인 전에는 제외',async t=>{
  const workspace=data();
  delete workspace.careerVaultVersion;
  delete workspace.careerFacts;
  const {call,bot}=await fixture(t,{workspace});
  const s=await call();
  assert.ok(s.facts.length>0);
  assert.ok(s.facts.every(f=>f.status==='review'));
  assert.deepEqual((await bot()).verifiedFacts,[]);
  assert.deepEqual((await bot({format:'fields'})).records,[]);
  const book=s.book;
  const raw={...workspace,careerBook:book,careerFacts:[{id:'legacy',status:'verified',title:'검토 전 기록'}]};
  assert.deepEqual(career.fieldsResponse(raw).records,[]);
  assert.equal((await call('career-book',proposal(s))).stored,true);
  assert.deepEqual((await bot()).verifiedFacts,[]);
});
test('지원 보관과 복원, 관심 공고 삭제 후에도 기록과 지원별 순서 보존',async t=>{
  const workspace=data();
  workspace.applications[0].status='관심';
  const {call,bot,origin}=await fixture(t,{workspace});
  const s=await call(),book=s.book;
  const p=plan('a0',book),other=plan('a1',book);
  p.ids.push('profile');p.omit.push('awards:2');p.limit='80';
  book.plans.push(p,other);
  book.entries[0].checked=['email'];
  for(const r of book.entries.filter(r=>r.kind==='award'))r.checked=['name'];
  book.grants=['contact'];book.grantFor={applicationId:'a0',keyId:'demoa'};
  await call('career-book',proposal(s,book,true));
  const read=()=>bot({format:'fields',applicationId:'a0',includeContact:true});
  const rows=(await read()).records;
  assert.equal(rows[0].fields.email,'star@example.org');
  const mutate=async(route,method,body,status=204)=>{
    const res=await fetch(origin+'/api/v1/'+route,{method,headers:{cookie:'folio_session=first','Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,status,await res.text());
  };
  const retained=async()=>{
    const after=(await call()).book;
    assert.deepEqual(after.entries,book.entries);
    assert.deepEqual(after.plans,book.plans);
    assert.deepEqual(after.grants,[]);
    assert.equal(after.grantFor,undefined);
    assert.equal((await read()).isError,true);
    assert.deepEqual((await call('account/export')).workspace.careerBook,after);
    assert.deepEqual((await bot({format:'fields',applicationId:'a1'})).records.map(x=>x.id),['awards:3','awards:2']);
  };
  await mutate('applications/a0','DELETE',{});
  await retained();
  await mutate('applications/a0/restore','POST',{},200);
  assert.deepEqual((await read()).records,rows.slice(1));
  const restored=await call();
  await call('career-book',proposal(restored,book,true));
  const {version}=await call('jobs/j0/deletion');
  await mutate('jobs/j0','DELETE',{version});
  await retained();
  const w=await call('bootstrap');
  assert.equal(w.jobs.some(j=>j.id==='j0'),false);
  assert.equal(w.applications.some(a=>a.id==='a0'),false);
  const next=await call();
  next.book.entries[0].values.name='보존한 내 정보';
  assert.deepEqual((await call('career-book',proposal(next))).book.plans,book.plans);
});

async function request(origin,route,method,body,status=204){
  const res=await fetch(origin+'/api/v1/'+route,{method,headers:{cookie:'folio_session=first','Content-Type':'application/json'},body:JSON.stringify(body)});
  const text=await res.text();
  assert.equal(res.status,status,route+' '+text.slice(0,100));
  return text&&JSON.parse(text);
}
test('다른 창에서 지원 보관 또는 공고 삭제 후 수상 추가, 회사별 순서는 보존',async t=>{
  const w=data();w.applications[1].status='관심';
  const {origin,call}=await fixture(t,{workspace:w});
  let snap=await call();
  snap.book.plans=['a0','a1'].map(id=>plan(id,snap.book));
  snap=await call('career-book',proposal(snap));
  const savedPlans=structuredClone(snap.book.plans);
  await request(origin,'applications/a0','DELETE');
  await request(origin,'jobs/j1','DELETE',{version:(await call('jobs/j1/deletion')).version});
  snap.book.entries.push({id:'award-new',kind:'award',values:{name:'새 상'},checked:[]});
  for(const p of snap.book.plans)p.order.push('award-new');
  await call('career-book',proposal(snap));
  const result=await call();
  assert.equal(result.book.entries.at(-1).values.name,'새 상');
  assert.deepEqual(result.book.plans,savedPlans);
});

test('첫 저장 뒤 AI 가져오기, 옛 편집 요청 차단 및 중복 방지',async t=>{
  const {call,origin,bot}=await fixture(t);
  const before=await call();await call('career-book',proposal(before));
  const payload={format:'folio-career-import',version:1,profile:{role:'가져온 직무',skills:['가져온 기술']},
    activities:[{name:'가져온 활동',verified:true}],awards:[{name:'가져온 수상',verified:true}],militaryServices:[{branch:'추가 군별'}]};
  for(let i=0;i<2;i++)await request(origin,'career-import','POST',payload,200);
  const after=await call(),saved=(await call('account/export')).workspace;
  assert.deepEqual(saved.careerBook,after.book);
  for(const word of ['가져온 직무','가져온 기술','추가 군별','가져온 활동','가져온 수상']){
    assert.ok(JSON.stringify(after.book.entries).includes(word),word);
    assert.ok(!JSON.stringify(await bot({format:'fields'})).includes(word));
  }
  assert.equal(after.book.entries.filter(e=>e.values.name==='가져온 활동').length,1);
  assert.equal(after.book.entries.filter(e=>e.values.name==='가져온 수상').length,1);
  for(const [route,method] of [['profile','PUT'],['career-stories','POST'],['career-facts/f','PATCH']]){
    assert.match((await request(origin,route,method,{name:'다른 이름'},409)).message,/새로고침/);
  }
  assert.deepEqual(await call(),after);
});

test('옛 서버에서 바꾼 내용은 기존 값을 덮지 않고 확인할 후보로 한 번만 제시',async t=>{
  const a=await fixture(t);
  const s=await a.call();
  s.book.entries[0].values.role='새 화면에서 정한 직무';
  const saved=await a.call('career-book',proposal(s));
  const old=(await a.call('account/export')).workspace;
  await a.stop();
  old.profile.role='옛 서버의 직무';
  old.profile.activities.unshift({name:'뒤늦은 활동',verified:true});
  old.stories.unshift({title:'옛 서버 추가',summary:'새 요약'});
  const {call,bot}=await fixture(t,{workspace:old});
  const next=await call();
  assert.ok(next.legacyChanged);
  assert.equal(next.book.entries[0].values.role,'새 화면에서 정한 직무');
  assert.equal(next.book.pending.some(x=>x.value==='옛 서버의 직무'),true);
  assert.equal(next.book.entries.length,saved.book.entries.length+2);
  assert.equal(next.book.entries.find(e=>e.values.name==='길 안내 봉사').origin,'activities:1');
  assert.equal(next.book.entries.find(e=>e.values.name==='뒤늦은 활동').origin,'activities:0');
  assert.equal(next.book.entries.find(e=>e.values.name==='뒤늦은 활동').checked.length,0);
  assert.doesNotMatch(JSON.stringify(await bot({format:'fields'})),/뒤늦은 활동/);
  await call('career-book',proposal(next));
  assert.deepEqual((await call()).book,next.book);
  assert.equal((await call()).legacyChanged,false);
});

test('옛 확인 이력은 날짜 모양 첫 저장 전후 같은 칸만 전달하고 검토함과 기본정보는 제외',async t=>{
  const w=data(),p=w.profile;
  for(const key of ['educations','experiences','projects','certifications','languages','activities','awards','militaryServices'])p[key][0].verified=true;
  Object.assign(p.educations[0],{major:'',gpa:'숨김평점',degree:'학사',status:'졸업',startDate:'2090.3'});
  Object.assign(p.experiences[0],{position:'',department:'설계부',employmentType:'계약직',achievements:'업무 성과'});
  Object.assign(p.languages[0],{level:'초급',score:'88'});
  Object.assign(p.projects[0],{url:'숨김주소',achievements:'성과'});
  Object.assign(p.activities[0],{skills:['연필'],achievements:'활동 성과'});
  p.awards[1].verified='true';p.awards[2].verified=true;p.awards[2].sensitive=true;p.awards[3].verified=true;
  w.careerFacts.push({id:'h',status:'excluded',title:p.awards[3].name,sensitive:true},{id:'v',status:'verified',title:'옛 검토함'});
  const {call,bot}=await fixture(t,{workspace:w});
  async function read(){
    const legacy=await bot(),fields=await bot({format:'fields',includeContact:true,includeMilitary:true}),overview=await bot({},'folio_overview');
    assert.deepEqual(legacy.profile,{});
    assert.equal(legacy.verifiedFacts.length,7);
    assert.equal(fields.records.length,7);
    assert.equal(overview.counts.verifiedCareerFacts,7);
    assert.doesNotMatch(JSON.stringify([legacy,fields,overview]),/별토리|옛 검토함|가상군|별시|example.org|숨김|번호-비공개|캠퍼스 디자인전|지역 아이디어톤|공공데이터 활용 대회|2090-02-02/);
    for(const v of ['종이달학교','별 공방','학사','졸업','설계부','계약직','업무 성과','연필','활동 성과','초급','88','2090-03'])assert.ok(JSON.stringify(legacy).includes(v),v);
    return [legacy,fields,overview.counts.verifiedCareerFacts];
  }
  const before=await read();
  const s=await call();s.book.format=1;await call('career-book',proposal(s));
  assert.deepEqual(await read(),before);
});

test('기록을 명시적으로 지우면 모든 회사 목록 정리, 원본 삭제 후 연결 기록 보존',async t=>{
  const {origin,call,dir}=await fixture(t);
  let snap=await call();
  const item=snap.book.entries.find(e=>e.kind==='award');
  snap.book.entries[0].sourceIds=['s'];
  snap.book.plans=['a0','a1'].map(id=>({...plan(id,snap.book),ids:[item.id],omit:[item.id]}));
  snap=await call('career-book',proposal(snap));
  await request(origin,'applications/a1','DELETE');
  snap.book.entries=snap.book.entries.filter(e=>e.id!==item.id);
  await call('career-book',{...proposal(snap),deleted:[item.id]});
  await request(origin,'career-sources/s','DELETE');
  const end=await call();
  assert.ok(!JSON.stringify(end.book.plans).includes(item.id));
  assert.ok(!end.book.entries.some(e=>e.id===item.id));
  assert.equal(end.book.entries[0].values.name,'별토리');
  assert.deepEqual(end.book.entries[0].sourceIds,[]);
  assert.equal(end.facts[0].title,'봇 제안');
  assert.deepEqual(end.facts[0].sourceIds,[]);
  assert.equal(end.profile.awards.length,4);
  assert.ok(!fs.existsSync(path.join(dir,'uploads','a','file.pdf')));
});
test('월과 진행 중 표기, 성과와 요약, 불명확한 값과 원문 보존',()=>{
  const w=data(),p=w.profile,dates=['2024-03','2024-03-01','2024.03','2024.3','2024/03','2024-3','2024년 3월','2024년 봄','2024-02-30'];
  p.experiences=dates.map((startDate,i)=>({company:'모눈별',startDate,endDate:i%2?'현재':'재직중',achievements:'경력 성과'}));
  Object.assign(p,{employmentType:'고용',salary:'협의',desiredLocation:'희망지',availableDate:'2095-03'});
  p.militaryServices.push({branch:'둘째 복무'});
  Object.assign(p.activities[0],{skills:['지도 기술'],achievements:'활동 성과'});
  const old=JSON.stringify(w);
  const book=career.migrate(w);
  const work=book.entries.filter(e=>e.kind==='work');
  assert.deepEqual(work.map(e=>e.values.start),dates.map((_,i)=>i===1?'2024-03-01':i>6?undefined:'2024-03'));
  assert.ok(work.every(e=>e.values.end==='진행 중'));
  assert.match(JSON.stringify(work[7].unmapped),/2024년 봄/);
  for(const v of ['경력 성과','활동 성과','지도 기술','확인 전 원문','지리','희망지','고용','협의','2095-03','둘째 복무'])assert.ok(JSON.stringify(book.entries).includes(v),v);
  assert.ok(career.valid(book,book,w));
  assert.equal(JSON.stringify(w),old);
});

test('기본정보 충돌 후보와 옛 서버에서 고친 연결 제안은 원래의 확인 표시를 쓰지 않음',async t=>{
  const workspace=data();
  workspace.profile.role='직접 작성';
  const {call,origin,bot}=await fixture(t,{workspace});
  const s=await call();
  s.book.entries[0].checked=['role'];
  s.book.entries.push({id:'linked',kind:'activity',values:{name:'옛 제안에서 확인'},checked:['name'],factId:'f'});
  await call('career-book',proposal(s));
  const payload={format:'folio-career-import',version:1,profile:{role:'가져온 다른 값'}};
  for(let n=0;n<2;n++)await request(origin,'career-import','POST',payload,200);
  const saved=await call();
  assert.equal(saved.book.entries[0].values.role,'직접 작성');
  assert.deepEqual(saved.book.pending,[{key:'role',value:'가져온 다른 값'}]);
  assert.equal((await bot()).profile.role,'직접 작성');
  const old=(await call('account/export')).workspace;
  old.careerFacts[0].title='옛 버전에서 바뀐 제목';
  const candidate=career.snapshot(old,{id:'a'});
  assert.equal(candidate.legacyChanged,true);
  assert.match(JSON.stringify(candidate.book.entries.at(-1).unmapped),/옛 버전에서 바뀐 제목/);
  assert.doesNotMatch(JSON.stringify(career.fieldsResponse(old)),/옛 버전에서 바뀐 제목|가져온 다른 값/);
});

test('정식 이력 반영으로 제외한 제안은 동명의 확인 기록을 숨기지 않는다',async t=>{
  const workspace=data();
  const name='확정한 수상',issuer='별길재단',date='2093.05';
  Object.assign(workspace.careerFacts[0],{title:name,organization:issuer,period:date});
  workspace.careerFacts.push({id:'sensitive',title:'민감 제안',status:'excluded',sensitive:true});
  const {call,origin,bot}=await fixture(t,{workspace});
  // The previous UI promoted a fact by writing the profile, then excluding the suggestion.
  const profile=(await call('bootstrap')).profile;
  profile.awards.push({name,issuer,date,description:'',verified:true},{name:'민감 제안',verified:true});
  await call('profile',profile);
  await request(origin,'career-facts/f','PATCH',{status:'excluded'},200);
  const titles=async()=> (await bot()).verifiedFacts.map(f=>f.title);
  const before=await titles(),snap=await call();
  const row=snap.book.entries.find(e=>e.values.name===name);
  const inherited=row.checked;
  row.checked=['name','org','start'];
  const saved=await call('career-book',proposal(snap));
  const after=await titles();
  saved.book.entries.push({id:'again',kind:'award',values:{name},checked:['name']},
    {id:'confidential',kind:'award',values:{name:'민감 제안'},checked:['name']});
  await call('career-book',proposal(saved));
  assert.deepEqual([before,after,await titles()],[[name],[name],[name,name]]);
  assert.deepEqual(inherited,['name','org','start']);
  assert.equal((await bot()).waitingForReview,0);
});

test('옮긴 수상 삭제와 다른 창의 수정이 겹치면 초안을 새 기록으로 저장하고 비공개 확인은 초기화',async t=>{
  const workspace=data();
  Object.assign(workspace.profile.awards[0],{sensitive:true,date:'봄'});
  const {call,bot}=await fixture(t,{workspace});
  const a=await call('career-book',proposal(await call())),b=structuredClone(a);
  const row=b.book.entries.find(e=>e.id==='awards:0');
  assert.ok(row.private&&row.unmapped&&row.origin);
  row.values.long='다른 창에서 쓴 긴 설명';row.checked=['name','long'];
  a.book.entries=a.book.entries.filter(e=>e.id!==row.id);
  const deleted=await call('career-book',{...proposal(a),deleted:[row.id]});
  await call('career-book',proposal(b),'first',409);
  const retry=await call('career-book',proposal(deleted,b.book));
  const restored=retry.book.entries.find(e=>e.id===row.id);
  assert.deepEqual(restored,{id:row.id,kind:row.kind,values:row.values,checked:[],private:true,unmapped:row.unmapped});
  // The next draft can already be queued while the first response is in flight.
  b.book.format=1;
  const queued=await call('career-book',proposal(retry,b.book));
  assert.equal(queued.book.format,1);
  assert.deepEqual(queued.book.entries.find(e=>e.id===row.id),restored);
  assert.equal((await bot({format:'fields'})).records.length,0);
  assert.deepEqual((await call()).profile,workspace.profile);
});

test('다른 창의 원본 삭제와 수상 설명 수정이 겹쳐도 연결만 풀고 저장',async t=>{
  const {call,origin}=await fixture(t);
  const s=await call();
  s.book.entries.find(e=>e.id==='awards:0').sourceIds=['s'];
  const b=await call('career-book',proposal(s));
  const award=snap=>snap.book.entries.find(e=>e.id==='awards:0');
  award(b).values.long='창에 남아 있던 긴 설명';
  await request(origin,'career-sources/s','DELETE');
  await call('career-book',proposal(b),'first',409);
  const again=await call('career-book',proposal(await call(),b.book));
  assert.deepEqual(award(again),{...award(b),sourceIds:[]});
  assert.deepEqual(await call(),again);
});

test('다른 창에서 이미 보관한 지원을 처음 고른 뒤에도 이어서 쓴 수상을 저장',async t=>{
  const {call,origin}=await fixture(t);
  const stale=await call();
  await request(origin,'applications/a0','DELETE');
  stale.book.plans.push(plan('a0',stale.book));
  const selected=await call('career-book',proposal(stale));
  assert.deepEqual(selected.book.plans,[]);
  stale.book.entries.push({id:'draft',kind:'award',values:{name:'새 수상'},checked:[]});
  const next=await call('career-book',proposal(selected,stale.book));
  assert.equal(next.book.entries.at(-1).values.name,'새 수상');
  assert.deepEqual(next.book.plans,[]);
});

test('로그인 표시 이름만 바뀐 경우 이전 화면에서 쓴 이름으로 오인하지 않는다',()=>{
  const w=data(),user={id:'a',name:'테스터',email:'a@example.org'};
  w.profile={name:user.name,email:user.email};
  w.careerBook=career.migrate(w,user);
  w.careerBook.entries.push({id:'basic',kind:'basic',values:{name:'직접 정한 이름'},checked:[]});
  career.remember(w,user);
  user.name='바뀐 로그인 이름';
  const current=career.snapshot(w,user);
  assert.equal(current.legacyChanged,false);
  assert.deepEqual(current.book.entries,w.careerBook.entries.map(r=>r.kind==='basic'?{...r,id:'profile'}:r));
  assert.equal(w.careerBook.entries.at(-1).id,'basic');
  w.profile.name='옛 화면에서 고친 이름';
  assert.deepEqual(career.snapshot(w,user).book.pending,[{key:'name',value:w.profile.name}]);
});

test('두 창 동시 편집 표 · 모든 조합에서 초안 저장과 다음 저장까지 가능', {timeout:100000},async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const {merge}=await vite.ssrLoadModule('/src/career/useCareer.ts');
  const award=b=>b.entries.find(row=>row.id==='awards:0');
  const existing=b=>b.plans.find(p=>p.id==='a1');
  const ui=await vite.ssrLoadModule('/src/career/Dialogs.tsx');
  const first=['기록 삭제','원본 삭제','제안 숨김','지원 보관','공고 삭제','회사 순서','개수 변경','순서와 개수',
    '기록 수정','기본정보','후보 제외','제안 옮기기','AI 가져오기','봇 제안 추가','확인 표시','날짜 모양','글자 수','기본정보 삭제','회사 고르기','새 기록'];
  const second=['기록 수정','새 기록','회사 고르기','회사 순서','원본 연결','기본 순서',
    '기록 삭제','기본정보','후보 채택','제안 옮기기','확인 표시','날짜 모양','글자 수','기본정보 삭제','개수 변경','회사 날짜','회사 글자 수'];
  const cases=first.flatMap(action=>second.map(draft=>({action,draft})));
  const clear=(book,id)=>{
    book.entries=book.entries.filter(r=>r.id!==id);
    for(const p of book.plans)for(const key of ['ids','order','omit','auto'])if(p[key])p[key]=p[key].filter(v=>id!==v);
  };
  const deleted=(from,to)=>from.entries.filter(r=>!to.entries.some(e=>e.id===r.id)).map(r=>r.id);
  const baseProfile=book=>book.entries.find(e=>e.kind==='basic');
  async function run({action,draft},port){
    const w=data();
    w.applications[0].status='관심';
    w.careerBook=career.migrate(w);
    w.careerBook.pending=[{key:'role',value:'새 직무'},{key:'phone',value:'가상 연락처'}];
    career.remember(w,{});
    const s=await start(port,{workspace:w});
    const {call,origin}=s;
    const name=action+' × '+draft;
    try{
      const snap=await call();
      if(draft!=='원본 연결')award(snap.book).sourceIds=['s'];
      snap.book.plans.push(plan('a1',snap.book));
      const base=await call('career-book',proposal(snap));
      const a=structuredClone(base.book),b=structuredClone(base.book);
      if(draft==='기록 수정')award(b).values.long=name;
      if(draft==='새 기록'){
        b.entries.push({id:'added',kind:'award',values:{name},checked:[]});
        existing(b).order.push('added');
      }
      if(draft==='회사 고르기')b.plans.push({...plan('a0',b),ids:['awards:0']});
      if(draft==='회사 순서')existing(b).order.reverse();
      if(draft==='원본 연결')award(b).sourceIds=['s'];
      if(draft==='기본 순서')b.entries.reverse();
      if(draft==='기록 삭제')clear(b,'awards:0');
      if(draft==='기본정보 삭제')clear(b,'profile');
      if(draft==='기본정보')baseProfile(b).values.summary=name;
      if(draft==='후보 채택')baseProfile(b).values.phone=b.pending.pop().value;
      if(draft==='제안 옮기기'){
        const row=ui.proposal(base.facts[0],w.careerSources);
        row.values.long=name;
        b.entries.push(row);existing(b).order.push(row.id);
      }
      if(draft==='확인 표시')award(b).checked=['name'];
      if(draft==='날짜 모양')b.format=1;
      if(draft==='글자 수')b.limit='132';
      if(draft==='개수 변경')existing(b).caps.award='3';
      if(draft==='회사 날짜')existing(b).format=2;
      if(draft==='회사 글자 수')existing(b).limit='75';

      if(action==='지원 보관')await request(origin,'applications/a0','DELETE');
      else if(action==='공고 삭제')await request(origin,'jobs/j0','DELETE',{version:(await call('jobs/j0/deletion')).version});
      else if(action==='원본 삭제')await request(origin,'career-sources/s','DELETE');
      else if(action==='AI 가져오기')await request(origin,'career-import','POST',{format:'folio-career-import',version:1,
        profile:{target:'가져온 소개'},awards:[{name:'가져온 수상'}],militaryServices:[{branch:'새 복무'}]},200);
      else if(action==='봇 제안 추가')assert.equal((await s.bot({category:'project',title:'미확인 제안'},'folio_add_career_fact')).status,'review');
      else{
        if(action==='기록 삭제')clear(a,'awards:0');
        if(action==='기본정보 삭제')clear(a,'profile');
        if(action==='제안 숨김')a.ignored=['f'];
        if(action.includes('순서'))existing(a).order.unshift(existing(a).order.pop());
        if(action.includes('개수'))existing(a).caps.award='1';
        if(action==='기록 수정')award(a).values.long='앞창의 기록';
        if(action==='기본정보')baseProfile(a).values.summary='앞창의 기본정보';
        if(action==='후보 제외')a.pending.shift();
        if(action==='제안 옮기기'){
          const row=ui.proposal(base.facts[0],w.careerSources);
          a.entries.push(row);existing(a).order.push(row.id);
        }
        if(action==='확인 표시')award(a).checked=['org'];
        if(action==='날짜 모양')a.format=2;
        if(action==='글자 수')a.limit='99';
        if(action==='회사 고르기')a.plans.push({...plan('a0',a),ids:['awards:1']});
        if(action==='새 기록'){
          a.entries.push({id:'other',kind:'award',values:{name:'앞창의 수상'},checked:[]});
          existing(a).order.push('other');
        }
        await call('career-book',{...proposal(base,a),deleted:deleted(base.book,a)});
      }

      const latest=await call();
      const stale=latest.revision!==base.revision;
      assert.equal(stale,!['지원 보관','공고 삭제'].includes(action));
      let next=b,details='바로';
      if(stale){
        await call('career-book',{...proposal(base,b),deleted:deleted(base.book,b)},'first',409);
        const result=merge(base.book,b,latest.book,latest.facts);
        if(action==='개수 변경'&&['새 기록','회사 순서'].includes(draft))assert.deepEqual(result.conflicts,[]);
        if(action===draft&&['기록 수정','기본정보','제안 옮기기','확인 표시','회사 순서','개수 변경','날짜 모양','글자 수'].includes(action))assert.ok(result.conflicts.length);
        next=result.merged;
        details=result.conflicts.length?'내 초안':'함께';
      }
      const saved=await call('career-book',{...proposal(latest,next),deleted:deleted(latest.book,next)});
      const book=saved.book;
      assert.deepEqual((await call()).book,book);
      if(draft==='기록 수정')assert.equal(award(book).values.long,name);
      if(draft==='새 기록')assert.equal(book.entries.find(e=>e.id==='added').values.name,name);
      if(draft==='회사 고르기'){
        const selected=book.plans.find(p=>p.id==='a0');
        if(['지원 보관','공고 삭제'].includes(action))assert.equal(selected,undefined);
        else assert.deepEqual(selected.ids,action==='기록 삭제'?[]:action==='회사 고르기'?['awards:0','awards:1']:['awards:0']);
      }
      const ids=book.entries.map(r=>r.id); // Check the surviving rows in their chosen order.
      const original=new Set(base.book.entries.map(r=>r.id));
      if(draft==='회사 순서')assert.deepEqual(existing(book).order.filter(id=>original.has(id)),existing(b).order.filter(id=>ids.includes(id)));
      if(draft==='기본 순서')assert.deepEqual(ids.filter(id=>original.has(id)),b.entries.map(r=>r.id).filter(id=>ids.includes(id)));
      if(draft==='원본 연결')assert.deepEqual(award(book).sourceIds,action==='원본 삭제'?[]:['s']);
      if(action==='기록 삭제'&&!['기록 수정','원본 연결','확인 표시'].includes(draft))assert.ok(!award(book));
      if(draft==='기록 삭제')assert.ok(!award(book));
      if(draft==='기본정보 삭제')assert.ok(!baseProfile(book));
      if(draft==='기본정보')assert.equal(baseProfile(book).values.summary,name);
      if(draft==='후보 채택'){
        assert.equal(baseProfile(book).values.phone,'가상 연락처');
        assert.ok(!book.pending.some(v=>v.key==='phone'));
      }
      if(action==='후보 제외')assert.ok(!book.pending.some(v=>v.key==='role'));
      if(draft==='제안 옮기기')assert.deepEqual(book.entries.filter(e=>e.factId==='f').map(e=>e.values.long),[name]);
      if(action==='AI 가져오기')assert.ok(book.entries.some(r=>r.values.name==='가져온 수상'));
      if(action==='봇 제안 추가')assert.ok(saved.facts.some(r=>r.title==='미확인 제안'));
      if(action==='새 기록')assert.ok(ids.includes('other'));
      if(draft==='확인 표시')assert.deepEqual(award(book).checked,['name']);
      if(draft==='날짜 모양'||action==='날짜 모양')assert.equal(book.format,draft==='날짜 모양'?1:2);
      if(draft==='글자 수'||action==='글자 수')assert.equal(book.limit,draft==='글자 수'?'132':'99');
      if(draft==='회사 날짜')assert.equal(existing(book).format,2);
      if(draft==='회사 글자 수')assert.equal(existing(book).limit,'75');
      if(action==='원본 삭제')assert.ok(!book.entries.some(e=>e.sourceIds?.includes('s')));
      if(action==='제안 숨김')assert.deepEqual(book.ignored,['f']);
      assert.equal(existing(book).caps.award,draft==='개수 변경'?'3':action.includes('개수')?'1':'2');
      if(action.includes('순서')&&draft!=='회사 순서')assert.deepEqual(existing(book).order.filter(id=>original.has(id)),existing(a).order.filter(id=>ids.includes(id)));
      for(const p of book.plans)assert.ok([...p.order,...p.ids,...p.omit,...(p.auto||[])].every(id=>ids.includes(id)));
      saved.book.entries[0].values.name='후속 저장 '+name;
      await call('career-book',proposal(saved));
      assert.equal((await call()).book.entries[0].values.name,'후속 저장 '+name);
      return details;
    }catch(e){e.message=name+' '+e.message;throw e;}
    finally{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true});}
  }
  const results=[];
  async function batch(offset){
    for(let i=offset;i<cases.length;i+=2)results[i]=await run(cases[i],48045+offset);
  }
  const batches=await Promise.allSettled([batch(0),batch(1)]);
  for(const result of batches)if(result.status==='rejected')throw result.reason;
  assert.equal(results.filter(Boolean).length,first.length*second.length);
  t.diagnostic('앞창 | '+second.join(' | '));
  for(const [i,row] of first.entries())t.diagnostic(row+' | '+results.slice(i*second.length,(i+1)*second.length).join(' | '));
});

test('원문 알림을 닫아도 원문은 유지하고 새 후보의 알림은 다시 표시',async t=>{
  const {call}=await fixture(t);
  const s=await call(),row=s.book.entries.find(r=>r.kind==='work');
  row.unmappedDone=true;
  await call('career-book',proposal(s));
  const again=await call();
  assert.deepEqual(again.book.entries.find(r=>r.kind==='work'),row);
  assert.equal(again.profile.experiences[0].startDate,'여름');
  const invalid=structuredClone(again.book);
  delete invalid.entries.find(r=>r.kind==='work').unmapped;
  const retained=await call('career-book',proposal(again,invalid));
  const original=retained.book.entries.find(r=>r.kind==='work');
  assert.deepEqual(original.unmapped,row.unmapped);
  assert.equal(original.unmappedDone,undefined);
  const w=(await call('account/export')).workspace;
  w.profile.customNote='첫 원문';
  w.careerBook=career.migrate(w);
  const basic=w.careerBook.entries.find(e=>e.kind==='basic');
  basic.unmappedDone=true;
  career.remember(w,{});
  w.profile.customNote='달라진 원문';
  const changed=career.migrate(w).entries.find(e=>e.kind==='basic');
  assert.equal(changed.unmappedDone,undefined);
  assert.equal(changed.unmapped.customNote,'달라진 원문');
});

test('공개 미리보기와 서버는 제외한 제안, 민감한 제목, 자동 선택과 직접 선택을 구분',async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const ui=await vite.ssrLoadModule('/src/career/model.ts');
  const w=data(),book=career.migrate(w),p=plan('a0',book);
  w.careerBook=book;
  const rows=book.entries.filter(r=>r.kind==='award');
  for(const r of rows)r.checked=['name'];
  w.careerFacts.push({id:'x',status:'excluded',title:rows[0].values.name},
    {id:'s',sensitive:true,status:'review',title:rows[2].values.name});
  rows[1].factId='x';
  p.auto=rows.map(r=>r.id);p.caps={};
  for(const cap of ['','1']){
    p.caps.award=cap;
    const result=career.fieldsResponse(w,p);
    assert.deepEqual(ui.publish(book,p,[],w.careerFacts),result);
    assert.deepEqual(result.records.map(e=>e.id),cap?['awards:3']:['awards:3','awards:0']);
  }
});

test('가져온 이력의 자동 제안만 접고 따로 쓴 동명 제안과 원문은 보존',async t=>{
  const {origin,bot,call}=await fixture(t);
  const payload={format:'folio-career-import',version:1,awards:[{name:'새 수상',issuer:'주최',date:'2093.07'}]};
  const first=await request(origin,'career-import','POST',payload,200);
  assert.equal(first.data.imported.facts,0);
  const before=await call(),row=before.book.entries.find(e=>e.values.name==='새 수상');
  const generated=before.facts.find(f=>f.title==='새 수상');
  assert.ok(before.represented.includes(generated.id));
  const old=(await call('account/export')).workspace;
  delete old.careerFacts.find(f=>f.id===generated.id).fromProfile;
  assert.ok(career.represented(old).has(generated.id));
  old.careerFacts.find(f=>f.id===generated.id).description='검토할 다른 설명';
  assert.ok(!career.represented(old).has(generated.id));
  assert.equal((await bot()).waitingForReview,1);
  const saved=await call('career-book',proposal(before));
  saved.book.entries=saved.book.entries.filter(r=>r.id!==row.id);
  await call('career-book',{...proposal(saved),deleted:[row.id]});
  await request(origin,'career-import','POST',payload,200);
  assert.ok(!(await call()).book.entries.some(e=>e.values.name==='새 수상'));
  const extra={...payload,careerFacts:[{category:'activity',title:'새 수상',description:'메모가 다른 제안'}]};
  await request(origin,'career-import','POST',extra,200);
  assert.equal((await bot()).waitingForReview,2);
  assert.equal((await call()).profile.awards.length,5);
});

test('현재 계정에 없는 지원의 새 목록은 남기지 않고 함께 쓴 글만 저장',async t=>{
  const {call}=await fixture(t);
  const snap=await call();
  snap.book.plans.push(plan('foreign',snap.book));
  snap.book.entries[0].values.name='진행 중인 글';
  const saved=await call('career-book',proposal(snap));
  assert.deepEqual(saved.book.plans,[]);
  assert.equal(saved.book.entries[0].values.name,'진행 중인 글');
});

const {collisions,scenario,verifyCollision}=require('./test-career-fixture.cjs');
test('두 창에서 검토와 가져오기가 겹쳐도 저장',async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const {merge}=await vite.ssrLoadModule('/src/career/useCareer.ts');
  const ui=await vite.ssrLoadModule('/src/career/Dialogs.tsx');
  for(const label of collisions)await t.test(label,async t=>{
    const {workspace,incoming}=scenario(label);
    const {call,origin}=await fixture(t,{workspace});
    const upload=()=>request(origin,'career-import','POST',incoming,200);
    if(label==='기본정보 후보'){
      await call('career-book',proposal(await call()));
      await upload();
    }
    const s=await call(),a=structuredClone(s.book),b=structuredClone(s.book);
    if(label==='한 번에 확인'||label==='같은 제안'){
      for(const book of [a,b]){
        const row=ui.proposal(s.facts[0],workspace.careerSources);
        book.entries.push(row);
        if(label==='한 번에 확인'){
          for(const r of [book.entries[0],row])r.checked=ui.reviewFields(r).map(f=>f.key);
        }else if(book===b)row.values.long='둘째 창의 설명';
      }
      await call('career-book',proposal(s,a));
    }else if(label==='기본정보 후보'){
      assert.equal(a.pending.length,2);
      a.pending=a.pending.filter(v=>v.key!=='role');
      b.entries[0].values.phone=b.pending.find(v=>v.key==='phone').value;
      b.pending=b.pending.filter(v=>v.key!=='phone');
      await call('career-book',proposal(s,a));
    }else{
      if(label==='첫 이름')b.entries.push({kind:'basic',id:'basic',values:{name:'직접 쓴 이름'},checked:[]});
      else b.entries[0].values.summary='길게 쓴 자기소개';
      await upload();
    }
    await call('career-book',proposal(s,b),'first',409);
    const current=await call();
    const {merged}=merge(s.book,b,current.book);
    const saved=await call('career-book',proposal(current,merged));
    verifyCollision(label,saved.book);
    assert.deepEqual((await call()).book,saved.book);
  });
});

test('옛 기본정보 번호를 바꿀 때 지원별 선택과 봇의 순서도 같은 번호를 쓴다',async t=>{
  const workspace=data();
  const stored=workspace.careerBook=career.migrate(workspace);
  const row=stored.entries[0];
  row.id='earlier';row.checked=['name'];
  stored.plans.push({...plan('a1',stored),ids:[row.id],auto:[row.id]},{...plan('a0',stored),omit:[row.id]});
  const {call,bot}=await fixture(t,{workspace});
  const current=await call();
  const [include,exclude]=current.book.plans;
  assert.ok(include.order.includes('profile')&&!include.order.includes('earlier'));
  assert.deepEqual(include.ids,['profile']);
  assert.deepEqual(include.auto,['profile']);
  assert.deepEqual(exclude.omit,['profile']);
  assert.equal((await bot({format:'fields',applicationId:'a1'})).records[0].id,'profile');
  assert.equal((await call('account/export')).workspace.careerBook.entries[0].id,'earlier');
  const next=await call('career-book',proposal(current));
  assert.deepEqual(next.book,current.book);
});

test('서버 원문과 비공개를 우선하고 이미 처리된 후보만 걸러 낸다',async t=>{
  const workspace=data();
  workspace.profile.experiences[0].sensitive=true;
  workspace.careerBook=career.migrate(workspace);
  workspace.careerBook.pending=[{key:'role',value:'남은 직무'}];
  const {call,bot}=await fixture(t,{workspace});
  const s=await call();
  const work=b=>b.entries.find(r=>r.kind==='work');
  const original=structuredClone(work(s.book));
  Object.assign(work(s.book),{private:false,origin:'awards:0',unmapped:{wrong:'예전 내용'},unmappedDone:true,checked:['name']});
  s.book.pending.push({key:'phone',value:'정리된 후보'});
  const saved=await call('career-book',proposal(s));
  assert.deepEqual(work(saved.book),{...original,checked:['name']});
  assert.deepEqual(saved.book.pending,workspace.careerBook.pending);
  assert.deepEqual((await bot({format:'fields'})).records,[]);
  for(const bad of [b=>b.pending=[null],b=>b.pending=[{key:'wrong',value:2}],b=>work(b).private='yes',
      b=>work(b).unmapped=[],b=>work(b).origin=1,b=>work(b).checked=['wrong'],b=>work(b).kind='activity',
      b=>b.entries.push({...b.entries[0],id:'extra'}),b=>b.entries.push({id:'other',kind:'work',factId:'unknown',values:{},checked:[]})]){
    const attempt=structuredClone(saved.book);
    bad(attempt);
    await call('career-book',proposal(saved,attempt),'first',400);
  }
  assert.deepEqual(await call(),saved);
});

test('공개 직전에 보관한 지원과 폐기한 키는 다시 허용하지 않고 글은 저장',async t=>{
  const {call,origin,bot}=await fixture(t);
  const init=await call();
  init.book.plans.push(plan('a0',init.book));
  const s=await call('career-book',proposal(init));
  const b=structuredClone(s.book);
  b.grants=['contact'];b.grantFor={keyId:'demoa',applicationId:'a0'};
  await request(origin,'applications/a0','DELETE');
  await call('career-book',proposal(s,b,true),'first',409);
  b.grantFor.applicationId='';
  await request(origin,'ai-keys/demoa','DELETE');
  await call('career-book',proposal(s,b,true),'first',409);
  const fresh=await call();
  fresh.book.entries[0].values.summary='허용 없이 보존할 글';
  const result=await call('career-book',proposal(fresh));
  assert.deepEqual(result.book.grants,[]);
  assert.equal(result.book.entries[0].values.summary,'허용 없이 보존할 글');
  assert.deepEqual((await bot({format:'fields',includeContact:true},'folio_get_career',true)).records,[]);
});

test('같은 제안의 다른 분류를 내 초안으로 골라도 제안은 하나만 연결',async t=>{
  const {call}=await fixture(t);
  const initial=await call();
  const row={id:'fact-f',kind:'work',factId:'f',values:{name:'먼저 고른 경력'},checked:[]};
  initial.book.entries.push(row);
  const first=await call('career-book',proposal(initial));
  Object.assign(row,{kind:'essay',values:{name:'자소서 경험',action:'나중에 쓴 내용'}});
  await call('career-book',proposal(initial),'first',409);
  const result=await call('career-book',proposal(first,initial.book));
  assert.deepEqual(result.book.entries.filter(r=>r.factId==='f'),[row]);
  result.book.entries.push({...row,id:'duplicate'});
  await call('career-book',proposal(result),'first',400);
});
