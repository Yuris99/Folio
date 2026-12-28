const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const assert=require('node:assert/strict');

function data(){
  const profile={name:'별토리',email:'star@example.org',phone:'010-0000-0000',address:'별시 종이길 1',birthDate:'2090-02-02',
    skills:['지도'],militaryServices:[{branch:'가상군',startDate:'2092-04',endDate:'2093-04-09'}],
    educations:[{school:'종이달학교',major:'정보디자인',startDate:'2090-03',courses:[{name:'지리',grade:'A'}]}],
    experiences:[{company:'별 공방',position:'편집',startDate:'여름',description:'표지판 점검'}],
    projects:[{name:'산책길 지도',organization:'종이달학교',tech:'연필',attachmentIds:['pdf'],startDate:'2093-01',endDate:'2093-02-31'}],
    activities:[{name:'길 안내 봉사',description:'  안내 활동\n길잡이상을 받았다.  '}],
    certifications:[{name:'지도 제작사',credentialId:'번호-비공개'}], languages:[{name:'별어',score:0}],
    awards:['산책길 지도 공모전','공공데이터 활용 대회','캠퍼스 디자인전','지역 아이디어톤'].map((name,i)=>({name,issuer:['별길재단','모눈시청','종이달학교','새벽연구소'][i],date:'2093-0'+(i+1)+'-12'}))};
  return {profile,stories:[{id:'story',title:'숲길 안내',summary:'확인 전 원문'}],
    jobs:['정보 디자인','전시 디자인'].map((role,i)=>({id:'j'+i,role,company:'모눈별 공방',skills:[]})),
    applications:[0,1].map(i=>({id:'a'+i,jobId:'j'+i,status:'지원 준비',processSteps:[]})),
    careerSources:[{id:'s',name:'가상 원본',rawText:' 원본\n',attachmentId:'pdf'}],
    attachments:[{id:'pdf',name:'자료.pdf',type:'application/pdf',storageName:'file.pdf'}],
    careerVaultVersion:1,careerFacts:[{id:'f',title:'봇 제안',period:'작년 가을',status:'review',sourceIds:['s'],skills:[],category:'activity'}]};
}
async function start(port,{limit=20000000,workspace=data(),root=__dirname,dir}={}){
  const key='folio_'+randomBytes(32).toString('base64url');
  const spare='folio_'+randomBytes(32).toString('base64url');
  const user=(id,w)=>({id,name:'테스터',providerId:id,email:id+'@example.org',workspace:w,
    aiKeys:[{id:'demo'+id,name:'샘플',hash:createHash('sha256').update(id==='a'?key:'other').digest('hex')},
      {id:'second'+id,name:'다른 키',hash:createHash('sha256').update(id==='a'?spare:'other2').digest('hex')}]});
  const session=userId=>({userId,expiresAt:'2099-01-01'});
  const origin='http://127.0.0.1:'+port;
  if(!dir){
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'folio-career-'));
    const db={users:{a:user('a',workspace),b:user('b',{profile:{},careerVaultVersion:1,careerFacts:[],careerSources:[],applications:[],jobs:[]})},
      sessions:{first:session('a'),second:session('b')}};
    fs.writeFileSync(path.join(dir,'db.json'),JSON.stringify(db));
    fs.mkdirSync(path.join(dir,'uploads','a'),{recursive:true});
    fs.writeFileSync(path.join(dir,'uploads','a','file.pdf'),'%PDF-1.4\nexample\n%%EOF');
  }
  const server=spawn(process.execPath,['server.js'],{cwd:root,stdio:['ignore','pipe','inherit'],env:{...process.env,
    FOLIO_TEST:'1',FOLIO_DATA_DIR:dir,APP_ORIGIN:origin,PORT:String(port),NODE_ENV:'production',GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',
    FOLIO_ALLOWED_EMAILS:'',FOLIO_WORKSPACE_LIMIT_BYTES:String(limit)}});
  async function stop(){
    if(server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit');server.kill();await done;
    }
  }
  try{
    const [msg]=await once(server.stdout,'data',{signal:AbortSignal.timeout(10000)});
    assert.match(String(msg),/Folio is running/);
  }catch(e){await stop();throw e;}
  async function call(route='career-book',value,account='first',expected=200){
    const res=await fetch(origin+'/api/v1/'+route,{method:value?'PUT':'GET',headers:{cookie:'folio_session='+account,'Content-Type':'application/json'},body:JSON.stringify(value)});
    const response=await res.json();
    assert.equal(res.status,expected,route+' '+JSON.stringify(response).slice(0,180));
    return response.data??response;
  }
  async function bot(args={},name='folio_get_career',secondary=false){
    const res=await fetch(origin+'/api/v1/mcp',{method:'POST',headers:{Authorization:'Bearer '+(secondary?spare:key),'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
    const rpc=await res.json();
    assert.equal(res.status,200);
    return rpc.result.structuredContent||rpc.result;
  }
  return {dir,origin,call,bot,stop};
}
const collisions=['한 번에 확인','같은 제안','첫 이름','병역 가져오기','기본정보 후보'];
function scenario(label){
  const workspace=data();
  const incoming={format:'folio-career-import',version:1,profile:{name:'새 이름',role:'새 직무',phone:'가상 연락처'}};
  if(label==='한 번에 확인')workspace.careerFacts[0].status='verified';
  if(label==='첫 이름'){
    workspace.profile={name:'테스터',email:'a@example.org'};
    workspace.stories=[];workspace.careerFacts=[];
  }
  if(label==='병역 가져오기'){
    incoming.profile={};
    incoming.militaryServices=[{branch:'추가 복무'}];
  }
  if(label==='기본정보 후보'){
    workspace.profile.role='첫 직무';
    delete incoming.profile.name;
  }
  return {workspace,incoming};
}
function verifyCollision(label,book){
  const basic=book.entries.filter(e=>e.kind==='basic');
  assert.equal(basic.length,1);
  const row=basic[0];
  if(label==='한 번에 확인'||label==='같은 제안'){
    const proposals=book.entries.filter(e=>e.factId==='f');
    assert.equal(proposals.length,1);
    if(label==='한 번에 확인')assert.ok(proposals[0].checked.includes('name'));
    else assert.equal(proposals[0].values.long,'둘째 창의 설명');
  }
  if(label==='첫 이름')assert.equal(row.values.name,'직접 쓴 이름');
  if(label==='병역 가져오기'){
    assert.equal(row.values.summary,'길게 쓴 자기소개');
    assert.equal(row.unmapped.militaryServices.length,2);
  }
  if(label==='기본정보 후보'){
    assert.equal(row.values.phone,'가상 연락처');
    assert.equal(row.values.role,'첫 직무');
    assert.deepEqual(book.pending,[]);
  }
}
module.exports={data,start,collisions,scenario,verifyCollision};
