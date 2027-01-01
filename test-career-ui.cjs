// Build first, then run with Playwright on NODE_PATH. Optional FOLIO_TEST_PICTURES writes only synthetic records.
const {chromium}=require('playwright');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {start}=require('./test-career-fixture.cjs');

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const press=async(root,name)=>button(root,name).click();
const saved=p=>p.locator('.ci-sync').filter({hasText:'서버와 동기화됨'}).waitFor();
const first='모눈별 공방 · 정보 디자인', second='모눈별 공방 · 전시 디자인';
const cap=p=>p.getByLabel('수상 개수 제한',{exact:true});
const jobs=p=>p.locator('#ci-award');
const names=p=>jobs(p).locator('.ci-record .ci-rec-head .ci-check').allTextContents();
const pick=async(p,name)=>{
  await press(p,'회사별로 고르기');
  await p.getByRole('dialog').getByText(name,{exact:true}).click();
  await saved(p);
};
const shot=async(p,name)=>{
  if(!process.env.FOLIO_TEST_PICTURES)return;
  const file=path.join(process.env.FOLIO_TEST_PICTURES,name);
  await p.evaluate(()=>{document.activeElement.blur();return document.fonts.ready});
  await p.locator('.ci .toast.show').waitFor({state:'hidden'});
  for(const quality of [94,90,86,80]){
    const jpeg=await p.screenshot({quality,type:'jpeg',animations:'disabled'});
    if(jpeg.length<300000){fs.writeFileSync(file,jpeg);return;}
  }
  assert.fail('그림 용량 초과');
};

test('실제 화면 · 두 창, 재시도, 항목 순서와 지원별 제한, 복사 및 공개', {timeout:65000},async t=>{
  const server=await start(48039);
  const {origin,call,bot}=server;
  t.after(async()=>{await server.stop();fs.rmSync(server.dir,{recursive:true,force:true})});
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const errors=[];
  const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});
  await context.addCookies([{name:'folio_session',value:'first',url:origin}]);
  await context.route('**/*',r=>{
    if(new URL(r.request().url()).origin===origin)return r.continue();
    errors.push('external');return r.abort();
  });
  await context.routeWebSocket('**/*',s=>{errors.push('socket');s.close()});
  async function tab(){
    const p=await context.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(4500);
    await p.goto(origin+'/?view=career');await saved(p);return p;
  }
  const p=await tab(), other=await tab();
  const edit=async(page,value)=>{
    await page.locator('#ci-basic .ci-edit').click();
    const form=page.getByRole('dialog');
    await form.getByLabel('한글 성명',{exact:true}).fill(value);
    await form.getByLabel('한글 성명 확인함').check();
    await press(form,'저장');
  };
  await p.route('**/api/v1/career-book',r=>r.fulfill({status:503,json:{message:'저장하지 못했습니다.'}}),{times:1});
  await edit(p,'별토리 첫 창');
  await p.locator('.ci-problem').waitFor();
  assert.match(await p.locator('#ci-basic').innerText(),/별토리 첫 창/);
  assert.equal((await call()).book.entries[0].values.name,'별토리');
  assert.equal(await p.evaluate(()=>!dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
  await press(p,'다시 저장');await saved(p);
  await edit(other,'별토리 다른 창');
  await other.locator('.ci-problem summary').click();
  const both=await other.locator('.ci-problem').innerText();
  assert.ok(both.includes('한글 성명')&&!both.includes('"entries"'));
  assert.ok(both.includes('별토리 첫 창')&&both.includes('별토리 다른 창'));
  assert.equal((await call()).book.entries[0].values.name,'별토리 첫 창');
  other.once('dialog',d=>d.accept());
  await press(other,'겹친 기록은 내 초안으로 저장');await saved(other);
  assert.equal((await call()).book.entries[0].values.name,'별토리 다른 창');
  await other.close();
  await p.reload();await saved(p);
  await press(p,'프로젝트 추가');
  const dialog=p.getByRole('dialog');
  for(const [id,value] of Object.entries({name:'공원 안내도',org:'가상학교',role:'편집',start:'2092-05-16',end:'2092-08',
    short:'안내도 제작',long:'공원에서 길을 찾기 쉽도록 안내 지도를 그렸다.'})){
    await dialog.locator('#info-field-'+id).fill(value);
  }
  await dialog.getByLabel('공개 가능한 칸 모두 확인함').check();
  await press(dialog,'저장');await saved(p);await p.reload();await saved(p);
  await p.locator('#ci-project .ci-group-label').click();
  const example=p.locator('#ci-project .ci-record').filter({hasText:'공원 안내도'});
  for(const [format,value] of [['2024.03','2092.05'],['2024-03-01','2092-05-16'],['20240301','20920516']]){
    await press(p,format);await saved(p);
    await press(example,'시작일 복사');
    await p.waitForFunction(async v=>await navigator.clipboard.readText()===v,value);
    if(format!=='2024.03')assert.equal(await button(example,'종료일 복사').isDisabled(),true);
  }
  const limit=p.getByLabel('설명 글자 수',{exact:true});
  await limit.fill('10');await saved(p);assert.match(await example.locator('.ci-best').innerText(),/안내도 제작/);
  await limit.fill('50');await saved(p);assert.match(await example.locator('.ci-best').innerText(),/공원에서/);
  await limit.fill('3');await saved(p);assert.match(await example.innerText(),/3자 초과/);
  await limit.fill('300');await saved(p);
  await jobs(p).locator('.ci-group-label').click();
  const awards=(await call()).book.entries.filter(r=>r.kind==='award');
  for(const a of awards){
    await press(p,a.values.name+' 수정');
    await dialog.locator('#info-field-role').fill('기획');
    await dialog.locator('#info-field-grade').fill('우수상');
    await dialog.getByLabel('공개 가능한 칸 모두 확인함').check();
    await press(dialog,'저장');await saved(p);
  }
  const [a,b,c,d]=awards.map(r=>r.values.name);
  await button(p,b+' 위로').focus();await p.keyboard.press('Enter');await saved(p);
  assert.ok(await button(p,b+' 위로').evaluate(el=>document.activeElement===el));
  const order=async()=> (await call()).book.entries.filter(e=>e.kind==='award').map(e=>e.values.name);
  assert.deepEqual(await order(),[b,a,c,d]);
  await pick(p,first);await cap(p).fill('3');await saved(p);
  await cap(p).fill('');await saved(p);
  const cleared=(await call()).book.plans[0];
  assert.deepEqual(cleared.ids,[]);
  assert.equal(cleared.auto.length,3);
  assert.equal(await jobs(p).getByRole('checkbox',{checked:true}).count(),3);
  await cap(p).fill('2');await saved(p);
  for(let i=0;i<3;i++){await press(p,d+' 위로');await saved(p);}
  assert.deepEqual(await names(p),[d,b,a,c]);
  assert.deepEqual((await bot({format:'fields',applicationId:'a0'})).records.map(r=>r.fields.name),[d,b]);
  for(let i=0;i<3;i++){await press(p,d+' 아래로');await saved(p);}
  await cap(p).fill('3');await saved(p);
  await press(p,c+' 위로');await saved(p);
  assert.deepEqual(await names(p),[b,c,a,d]);
  assert.equal(await jobs(p).getByText('이번에 안 넣음',{exact:true}).count(),1);
  assert.deepEqual((await bot({format:'fields',applicationId:'a0'})).records.map(r=>[r.fields.name,r.priority]),[[b,1],[c,2],[a,3]]);
  await press(p,'고른 것만 보기 · 3건');
  assert.deepEqual(await jobs(p).locator('.ci-rec-name').allTextContents(),[b,c,a]);
  await press(p,'봇에게 보일 정보');
  await dialog.getByText('봇이 읽는 형식 보기').click();
  assert.deepEqual(JSON.parse(await dialog.locator('pre').textContent()),await bot({format:'fields',applicationId:'a0'}));
  await press(dialog,'닫기');
  await press(p,'고르기 종료');
  await pick(p,second);
  assert.deepEqual(await names(p),[b,a,c,d]);
  assert.equal(await cap(p).inputValue(),'');
  await p.getByLabel(d+' 선택').check();await saved(p);
  assert.deepEqual((await bot({format:'fields',applicationId:'a1'})).records.map(r=>r.fields.name),[d]);
  await p.reload();await saved(p);await pick(p,first);
  assert.equal(await cap(p).inputValue(),'3');
  assert.deepEqual(await names(p),[b,c,a,d]);
  for(const width of [1440,390]){
    for(const mode of ['light','dark']){
      await p.setViewportSize({width,height:width===1440?1040:876});
      await p.emulateMedia({colorScheme:mode});
      await p.evaluate(()=>document.fonts.ready);
      const overflow=await p.evaluate(()=>[...document.querySelectorAll('.ci button,.ci .ci-rec-head,.ci .ci-priority,.ci input,.ci .ci-group')].filter(el=>el.offsetWidth&&(el.getBoundingClientRect().right>innerWidth+1||el.scrollWidth>el.clientWidth+2)).map(el=>el.className));
      assert.deepEqual(overflow,[]);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(width===390){
        await press(p,d+' 위로');await saved(p);
        assert.deepEqual(await names(p),[b,c,d,a]);
        await press(p,d+' 아래로');await saved(p);
      }
      const labels=await jobs(p).locator('.ci-check').evaluateAll(items=>items.map(el=>[el.offsetWidth,el.offsetHeight]));
      assert.ok(labels.every(([w,h])=>h<=52 && (width!==390||w>=130)),JSON.stringify({width,labels}));
      await jobs(p).evaluate(e=>window.scrollBy(0,e.getBoundingClientRect().top-document.querySelector('.ci-picking').offsetHeight-76));
      if(width===1440&&mode==='light')await shot(p,'01-pc.jpg');
      if(width===390&&mode==='dark')await shot(p,'02-phone.jpg');
    }
  }
  await p.getByLabel(b+' 선택').uncheck();await saved(p);
  assert.deepEqual((await bot({format:'fields',applicationId:'a0'})).records.map(r=>r.fields.name),[c,a,d]);
  await cap(p).fill('');await saved(p);
  assert.equal(await jobs(p).getByRole('checkbox',{checked:true}).count(),3);
  assert.deepEqual(await order(),[b,a,c,d]);
  await press(p,'고르기 종료');
  await p.locator('#ci-basic .ci-edit').click();await dialog.getByLabel('이메일 확인함').check();
  await press(dialog,'저장');await saved(p);
  const email=async()=> (await bot({format:'fields',includeContact:true})).records.find(r=>r.kind==='basic')?.fields.email;
  assert.equal(await email(),undefined);
  await p.locator('.ci-tool-toggle').click();
  await press(p,'봇에게 보일 정보');await dialog.getByLabel('연결 키',{exact:true}).selectOption('demoa');
  await dialog.getByLabel('연락처 · 전화와 이메일').check();
  await press(dialog,'선택한 정보 1시간 허용');await saved(p);
  assert.equal(await email(),'star@example.org');
  await p.route('**/api/v1/career-book',r=>r.fulfill({status:503,json:{message:'저장하지 못했습니다.'}}),{times:1});
  await press(p,'봇에게 보일 정보');await press(dialog,'모두 해제');
  await p.locator('.ci-problem').waitFor();
  await press(p,'다시 저장');await saved(p);
  assert.equal(await email(),undefined);

  // Independent edits merge without replacing the other tab's record.
  const parallel=await tab();
  await edit(p,'첫째 창의 수정');
  await saved(p);
  await press(parallel,'2024.03');
  await press(parallel,'두 창의 변경 함께 저장');await saved(parallel);
  assert.equal((await call()).book.entries[0].values.name,'첫째 창의 수정');
  assert.equal((await call()).book.format,0);
  await parallel.close();
  await context.addCookies([{name:'folio_session',value:'second',url:origin}]);
  await edit(p,'전환 전 초안');
  await p.locator('.ci-problem').waitFor();
  assert.match(await p.locator('.ci-problem').innerText(),/계정/);
  assert.equal((await call()).book.entries[0].values.name,'첫째 창의 수정');
  assert.equal((await call(undefined,undefined,'second')).book.entries.length,0);
  await p.close();
  const empty=await tab();
  await empty.setViewportSize({width:390,height:844});
  assert.equal(await empty.locator('.ci-count').count(),0);
  await empty.getByLabel('한글 성명').fill('다른 사용자');
  await press(empty,'저장');await saved(empty);
  await empty.reload();await saved(empty);
  assert.match(await empty.locator('#ci-basic').innerText(),/다른 사용자/);
  assert.doesNotMatch(await empty.locator('.ci').innerText(),/첫째 창|별토리/);
  await press(empty,'회사별로 고르기');
  await empty.getByLabel('회사명 또는 지원 이름').fill('테스트 지원');
  await press(empty,'고르기 시작');await saved(empty);
  assert.equal((await call(undefined,undefined,'second')).book.plans[0].name,'테스트 지원');
  assert.deepEqual(errors,[]);
});

async function combine(context,left,right){
  if(!process.env.FOLIO_TEST_PICTURES)return;
  const p=await context.newPage();
  const urls=[left,right].map(b=>'data:image/png;base64,'+b.toString('base64'));
  await p.setViewportSize({width:1480,height:920});
  await p.setContent('<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:26px;padding:32px;background:white;color:#1a1a1a;font:600 26px "Malgun Gothic",sans-serif}img{margin-top:24px;display:block;border:1px solid #dedee4;border-radius:16px;max-width:100%;max-height:776px}</style>'+urls.map((url,i)=>'<section>'+(i?'기록 지우기':'공개할 칸 확인')+'<img src="'+url+'"></section>').join(''));
  await p.evaluate(()=>Promise.all([...document.images].map(im=>im.decode())));
  await shot(p,'03-confirm.jpg');await p.close();
}
test('다른 창의 보관, 가져오기, 공개할 칸 확인, 원본·기록 삭제, 제안 빼기', {timeout:55000},async t=>{
  const workspace=require('./test-career-fixture.cjs').data();
  workspace.profile.role='정보 설계';
  workspace.profile.educations[0].verified=true;
  workspace.careerFacts.push({id:'checked',title:'전시실 동선 개선',category:'project',organization:'가상 전시관',description:'방문자와 함께 안내 지도를 점검했어요.',skills:['자료 정리'],sourceIds:[],status:'verified'});
  workspace.careerFacts.push({id:'same',title:workspace.profile.awards[0].name,category:'activity',skills:[],status:'review'});
  const server=await start(48041,{workspace});
  const {origin,call,bot}=server;
  t.after(async()=>{await server.stop();fs.rmSync(server.dir,{recursive:true,force:true})});
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const issues=[];
  await ctx.addCookies([{name:'folio_session',value:'first',url:origin}]);
  await ctx.route('**/*',r=>{
    if(new URL(r.request().url()).origin===origin||r.request().url().startsWith('data:'))return r.continue();
    issues.push('external');return r.abort();
  });
  await ctx.routeWebSocket('**/*',s=>{issues.push('socket');s.close()});
  const p=await ctx.newPage(),dialog=p.getByRole('dialog');
  p.on('pageerror',e=>issues.push(e.message));
  p.setDefaultTimeout(4200);
  const open=async()=>{await p.goto(origin+'/?view=career');await saved(p)};
  await open();
  const old=await bot();
  assert.equal(old.verifiedFacts.length,1);
  assert.match(await p.locator('.ci').innerText(),/확인하면 봇이 다시 읽어요/);
  await press(p,'2024-03-01');await saved(p);
  assert.deepEqual(await bot(),old);
  await press(p,'내용 보고 한 번에 확인');
  const show=await dialog.innerText();
  assert.match(show,/별토리/);assert.match(show,/전시실 동선 개선/);
  assert.doesNotMatch(show,/example.org|010-0000|별시|가상군|2090-02-02|번호-비공개/);
  const left=await dialog.screenshot({animations:'disabled'});
  assert.deepEqual(await bot(),old);
  await dialog.getByRole('button',{name:/칸 확인하고 저장/}).click();await saved(p);
  const after=await bot();
  assert.equal(after.profile.name,'별토리');
  assert.ok(after.verifiedFacts.some(f=>f.title==='전시실 동선 개선'));
  assert.doesNotMatch(JSON.stringify(after),/example.org|010-0000|별시|가상군|2090-02-02|번호-비공개/);
  await p.locator('.ci-review summary').first().click();
  const duplicate=p.locator('.ci-review .ci-document').filter({hasText:'산책길 지도 공모전'});
  assert.match(await duplicate.innerText(),/같은 이름/);
  await press(duplicate,'안 쓸래요');await saved(p);
  await p.reload();await saved(p);
  assert.equal(await duplicate.count(),0);
  await pick(p,first);
  await press(p,'봇에게 보일 정보');
  await dialog.getByLabel('연결 키',{exact:true}).selectOption('demoa');
  await dialog.getByLabel('연락처 · 전화와 이메일').check();
  await press(dialog,'선택한 정보 1시간 허용');await saved(p);
  assert.equal((await call()).book.grantFor.applicationId,'a0');
  await press(p,'고르기 종료');
  const order=(await call()).book.plans[0].order;
  const other=await ctx.newPage();
  const archive=await other.request.delete(origin+'/api/v1/applications/a0');
  assert.equal(archive.status(),204);await other.close();
  await press(p,'수상 추가');await dialog.locator('#info-field-name').fill('오래 적은 새 기록');
  let warning='';
  p.once('dialog',async d=>{warning=d.message();await d.dismiss()});
  await dialog.getByRole('combobox',{name:'종류'}).selectOption('work');
  assert.match(warning,/마지막/);
  assert.equal(await dialog.locator('#info-field-name').inputValue(),'오래 적은 새 기록');
  await press(dialog,'저장');await saved(p);
  const live=await call();
  assert.deepEqual(live.book.plans[0].order,order);
  assert.deepEqual(live.book.grants,[]);
  assert.equal(live.book.entries.at(-1).values.name,'오래 적은 새 기록');
  await p.reload();await saved(p);
  await pick(p,second);
  const [a,,,d]=workspace.profile.awards.map(x=>x.name);
  const box=n=>p.getByLabel(n+' 선택',{exact:true});
  await box(d).check();await saved(p);
  for(const n of ['3','','2']){
    await cap(p).fill(n);await saved(p);assert.ok(await box(d).isChecked());
  }
  await box(a).uncheck();await saved(p);
  await cap(p).fill('3');await saved(p);
  assert.equal(await box(a).isChecked(),false);
  await press(p,'고르기 종료');
  await press(p,'회사별로 고르기');
  await dialog.getByLabel('회사명 또는 지원 이름').fill('별지도 · 기획');
  await press(dialog,'고르기 시작');await saved(p);await press(p,'고르기 종료');
  await jobs(p).locator('.ci-group-label').click();
  await press(p,'오래 적은 새 기록 수정');
  await press(dialog,'기록 지우기');await dialog.getByText('이 기록을 지울까요?').waitFor();
  assert.match(await dialog.innerText(),/지우면 되돌릴 수 없어요/);
  assert.doesNotMatch(await dialog.innerText(),/이전 자료는 남아요/);
  const right=await dialog.screenshot({animations:'disabled'});
  await press(dialog,'취소');await press(dialog,'기록 지우기');
  await press(dialog,'모든 목록에서 지우기');await saved(p);
  const gone=await call();
  assert.ok(!gone.book.entries.some(r=>r.values.name==='오래 적은 새 기록'));
  assert.ok(!JSON.stringify(gone.book.plans).includes(live.book.entries.at(-1).id));
  await combine(ctx,left,right);

  await press(p,'이전 자료와 원문 보기');
  await dialog.locator('input[type=file]').setInputFiles({name:'시험 이력서.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nsample\n%%EOF')});
  const pdf=dialog.locator('.ci-document').filter({hasText:'시험 이력서.pdf'});
  await press(pdf,'원본 지우기');
  assert.match(await dialog.innerText(),/첨부 파일도 함께/);
  await press(dialog,'원본 지우기');await pdf.waitFor({state:'detached'});
  await press(dialog,'텍스트 붙여넣기');
  await dialog.getByLabel('자료 이름').fill('임시 문서');
  await dialog.getByLabel('전체 내용').fill('검토용 메모');
  await press(dialog,'원본 저장');
  const note=dialog.locator('.ci-document').filter({hasText:'임시 문서'});
  await press(note,'원본 지우기');await press(dialog,'원본 지우기');
  await note.waitFor({state:'detached'});
  await press(dialog,'닫기');
  const data=await call('bootstrap');
  assert.equal(data.careerSources.length,1);assert.equal(data.attachments.length,1);
  await p.goto(origin+'/?view=imports');
  const payload={format:'folio-career-import',version:1,profile:{target:'지도 디자이너',skills:['가져온 기술']},
    activities:[{name:'가져온 활동',startDate:'2093년 3월',endDate:'현재'}],awards:[{name:'가져온 수상'}],militaryServices:[{branch:'추가 복무'}]};
  await p.locator('.import-page textarea').last().fill(JSON.stringify(payload));
  const done=p.waitForResponse(r=>r.url()===origin+'/api/v1/career-import');
  await press(p,'Folio에 가져오기');assert.ok((await done).ok());
  await open();
  assert.match(await p.locator('#ci-basic').innerText(),/가져온 기술/);
  assert.equal(await p.locator('.ci-review .ci-document').filter({hasText:'가져온 수상'}).count(),0);
  await p.locator('#ci-basic .ci-unmapped summary').click();
  await p.locator('#ci-activity .ci-group-label').click();
  await jobs(p).locator('.ci-group-label').click();
  const body=await p.locator('.ci').innerText();
  for(const v of ['지도 디자이너','가져온 기술','가져온 활동','가져온 수상','추가 복무','옮기지 못한 값이 있어요','2093.03','진행 중'])assert.ok(body.includes(v),v);
  assert.doesNotMatch(JSON.stringify(await bot({format:'fields'})),/가져온|지도 디자이너|추가 복무/);
  await press(p.locator('#ci-basic'),'옮겨 적었어요');await saved(p);
  await p.reload();await saved(p);
  assert.equal(await p.locator('#ci-basic .ci-unmapped').count(),0);
  const retained=(await call()).book.entries.find(e=>e.kind==='basic');
  assert.ok(retained.unmappedDone&&JSON.stringify(retained.unmapped).includes('추가 복무'));
  for(const width of [1440,390,320]){
    for(const colorScheme of ['light','dark']){
      await p.setViewportSize({width,height:900});await p.emulateMedia({colorScheme});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(width<=390&&!await button(p,'내용 보고 한 번에 확인').isVisible())await p.locator('.ci-tool-toggle').click();
      await press(p,'내용 보고 한 번에 확인');
      assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await press(dialog,'취소');
    }
  }
  assert.deepEqual(issues,[]);
});

test('정식 반영 후 봇 미리보기와 두 창에서 삭제·원본·지원 보관이 겹친 실제 편집', {timeout:45000},async t=>{
  const workspace=require('./test-career-fixture.cjs').data();
  const name=workspace.profile.awards[0].name;
  workspace.profile.awards[0].verified=true;
  workspace.profile.awards[0].legacyNote='먼저 옮길 원문';
  workspace.careerFacts.push({id:'old',title:name,status:'excluded',skills:[],sourceIds:[],category:'activity'},
    {id:'also',title:'제안 제목',status:'excluded',skills:[],sourceIds:[],category:'project'},
    {id:'shown',title:'제안 제목',status:'verified',skills:[],sourceIds:[],category:'project'});
  const s=await start(48043,{workspace});
  t.after(async()=>{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true});});
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:1440,height:960},serviceWorkers:'block'});
  const problems=[];
  await ctx.addCookies([{name:'folio_session',value:'first',url:s.origin}]);
  await ctx.route('**/*',r=>{
    if(new URL(r.request().url()).origin===s.origin)return r.continue();
    problems.push('external');return r.abort();
  });
  await ctx.routeWebSocket('**/*',r=>{problems.push('socket');r.close()});
  const a=await ctx.newPage(),b=await ctx.newPage();
  const editor=p=>p.getByRole('dialog');
  const open=async p=>{await p.goto(s.origin+'/?view=career');await saved(p);await jobs(p).locator('.ci-group-label').click();};
  const edit=async p=>{await press(p,name+' 수정');return editor(p);};
  for(const p of [a,b]){
    p.setDefaultTimeout(4300);
    p.on('pageerror',e=>problems.push(e.message));
    p.on('response',r=>{if(r.url().endsWith('/career-book')&&r.status()===400)problems.push('400');});
  }
  await open(a);
  await press(a,'내용 보고 한 번에 확인');
  assert.match(await editor(a).innerText(),/제안 제목/);
  await press(editor(a),'취소');
  await press(a,'봇에게 보일 정보');
  await editor(a).getByText('봇이 읽는 형식 보기').click();
  const preview=JSON.parse(await editor(a).locator('pre').textContent());
  assert.equal(preview.records[0].fields.name,name);
  assert.deepEqual(preview,await s.bot({format:'fields'}));
  await press(editor(a),'닫기');
  const form=await edit(a);
  assert.ok(await form.getByLabel('공개 가능한 칸 모두 확인함').isEnabled());
  await form.getByText(/근거 자료 연결/).click();
  await form.getByLabel('가상 원본').check();
  await press(form,'저장');await saved(a);

  for(const action of ['원본 삭제','기록 삭제']){
    await open(b);
    const draft=await edit(b);
    await draft.getByText('추가 정보와 증빙',{exact:false}).click();
    await draft.locator('#info-field-long').fill(action+' 중에 쓴 설명');
    if(action==='원본 삭제'){
      await press(a,'이전 자료와 원문 보기');
      await press(form.locator('.ci-document').filter({hasText:'가상 원본'}),'원본 지우기');
      await press(form,'원본 지우기');
      await form.getByText('가상 원본',{exact:true}).waitFor({state:'detached'});
      await press(form,'닫기');
    }else{
      await open(a);
      await edit(a);await press(form,'기록 지우기');
      assert.match(await form.innerText(),/이전 자료는 남아요/);
      await press(form,'모든 목록에서 지우기');await saved(a);
    }
    await press(draft,'저장');
    b.once('dialog',d=>d.accept());
    await press(b,'겹친 기록은 내 초안으로 저장');await saved(b);
    const row=(await s.call()).book.entries.find(e=>e.values.name===name);
    assert.equal(row.values.long,action+' 중에 쓴 설명');
    assert.deepEqual(row.sourceIds,[]);
    if(action==='기록 삭제'){
      assert.equal(row.origin,undefined);
      await jobs(b).locator('.ci-unmapped summary').filter({hasText:'옮기지 못한 값이 있어요'}).first().click();
      assert.match(await jobs(b).innerText(),/먼저 옮길 원문/);
    }
  }
  await open(b);
  assert.equal((await a.request.delete(s.origin+'/api/v1/applications/a0')).status(),204);
  await pick(b,first);
  await b.locator('.ci-picking').waitFor({state:'hidden'});
  await b.getByRole('alert').filter({hasText:'다른 창에서 보관한 지원'}).waitFor();
  await press(b,'수상 추가');
  await editor(b).locator('#info-field-name').fill('보관 뒤의 초안');
  await press(editor(b),'저장');await saved(b);
  const book=(await s.call()).book;
  assert.equal(book.plans.length,0);
  assert.equal(book.entries.at(-1).values.name,'보관 뒤의 초안');
  await pick(b,second);
  await open(a);
  await cap(b).fill('2');await saved(b);
  await press(a,'수상 추가');
  await editor(a).locator('#info-field-name').fill('한도와 함께 남을 수상');
  await press(editor(a),'저장');
  await press(a,'두 창의 변경 함께 저장');await saved(a);
  const concurrent=(await s.call()).book;
  assert.equal(concurrent.plans[0].caps.award,'2');
  assert.equal(concurrent.entries.at(-1).values.name,'한도와 함께 남을 수상');
  assert.equal((await a.request.delete(s.origin+'/api/v1/applications/a1')).status(),204);
  await b.setViewportSize({width:390,height:876});
  await cap(b).fill('3');
  await press(b,'두 창의 변경 함께 저장');await saved(b);
  const warning=b.locator('.ci-picking').getByRole('alert').filter({hasText:'다른 창에서 보관한 지원'});
  await warning.waitFor();
  assert.equal(await cap(b).inputValue(),'2');
  await b.getByLabel('공공데이터 활용 대회 선택',{exact:true}).click();await saved(b);
  await warning.waitFor();
  assert.ok(await warning.evaluate(el=>el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().bottom<=innerHeight));
  assert.deepEqual((await s.call()).book.plans,concurrent.plans);
  await b.setViewportSize({width:1440,height:960});
  await b.goto(s.origin+'/?view=imports');
  const payload={format:'folio-career-import',version:1,awards:[workspace.profile.awards[0]]};
  await b.locator('.import-page textarea').last().fill(JSON.stringify(payload));
  await press(b,'Folio에 가져오기');
  await b.getByText(/지운 기록은 자동으로 돌아오지 않아요/).waitFor();
  assert.deepEqual(problems,[]);
});

const {collisions,scenario,verifyCollision}=require('./test-career-fixture.cjs');
test('지원 보관 후 다시 열어 한 번에 확인하면 보관 안내 없이 저장된다', {timeout:20000},async t=>{
  const s=await start(48047,scenario('한 번에 확인'));
  t.after(async()=>{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true});});
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({serviceWorkers:'block'});
  p.setDefaultTimeout(4000);
  await p.context().addCookies([{name:'folio_session',value:'first',url:s.origin}]);
  await p.route('**/*',r=>new URL(r.request().url()).origin===s.origin?r.continue():r.abort());
  await p.routeWebSocket('**/*',r=>r.close());
  await p.goto(s.origin+'/?view=career');await saved(p);
  await pick(p,second);await press(p,'고르기 종료');
  await pick(p,first);
  const before=(await s.call()).book.plans;
  const plan=(plans,id)=>plans.find(x=>x.id===id);
  assert.ok(plan(before,'a0'));
  assert.equal((await p.request.delete(s.origin+'/api/v1/applications/a0')).status(),204);
  await p.reload();await saved(p);
  await press(p,'내용 보고 한 번에 확인');
  const dialog=p.getByRole('dialog');
  assert.match(await dialog.innerText(),/봇 제안/);
  await dialog.getByRole('button',{name:/칸 확인하고 저장/}).click();await saved(p);
  assert.doesNotMatch(await p.locator('.ci').innerText(),/다른 창에서 보관한 지원/);
  const {book}=await s.call();
  verifyCollision('한 번에 확인',book);
  const fresh=book.entries.find(r=>r.factId==='f');
  assert.deepEqual(plan(book.plans,'a0'),plan(before,'a0'));
  assert.deepEqual(plan(book.plans,'a1').order,[...plan(before,'a1').order,fresh.id]);
});

test('두 창에서 검토와 가져오기가 겹쳐도 저장', {timeout:45000}, async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  for(const label of collisions)await t.test(label,async t=>{
    const {workspace,incoming}=scenario(label);
    const s=await start(48044,{workspace});
    t.after(async()=>{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true});});
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960}});
    t.after(()=>ctx.close());
    await ctx.addCookies([{name:'folio_session',value:'first',url:s.origin}]);
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===s.origin?r.continue():r.abort());
    await ctx.routeWebSocket('**/*',r=>r.close());
    const a=await ctx.newPage(),b=await ctx.newPage(),errors=[],statuses=[];
    for(const p of [a,b]){
      p.setDefaultTimeout(4000);
      p.on('dialog',d=>d.accept());
      p.on('pageerror',e=>errors.push(e.message));
      p.on('response',r=>{if(p===b&&r.request().method()==='PUT'&&r.url().endsWith('/career-book'))statuses.push(r.status());});
    }
    const open=async p=>{await p.goto(s.origin+'/?view=career');await saved(p);};
    async function upload(){
      await a.goto(s.origin+'/?view=imports');
      await a.locator('.import-page textarea').last().fill(JSON.stringify(incoming));
      const done=a.waitForResponse(r=>r.url().endsWith('/career-import'));
      await press(a,'Folio에 가져오기');
      assert.equal((await done).status(),200);
    }
    async function edit(p,id,text){
      const form=p.getByRole('dialog'),input=form.locator('#info-field-'+id);
      if(!await input.isVisible())await form.locator('details').filter({has:p.locator('#info-field-'+id)}).locator('summary').click();
      await input.fill(text);
    }
    if(label==='기본정보 후보'){
      const {owner,revision,book}=await s.call();
      await s.call('career-book',{owner,revision,book});
      await upload();
    }
    await Promise.all([open(a),open(b)]);
    if(label==='한 번에 확인'||label==='같은 제안'){
      for(const p of [a,b]){
        if(label==='한 번에 확인')await press(p,'내용 보고 한 번에 확인');
        else{
          await p.locator('.ci-review summary').filter({hasText:'확인할 제안'}).click();
          await press(p,'종류와 내용 확인');
        }
      }
      for(const p of [a,b]){
        if(label==='한 번에 확인')await p.getByRole('button',{name:/칸 확인하고 저장/}).click();
        else{
          if(p===b)await edit(p,'long','둘째 창의 설명');
          await press(p.getByRole('dialog'),'저장');
        }
        if(p===a)await saved(a);
      }
    }else if(label==='기본정보 후보'){
      await press(a.locator('section.ci-review').filter({hasText:'새 직무'}),'안 쓸래요');await saved(a);
      await press(b.locator('section.ci-review').filter({hasText:'가상 연락처'}),'후보로 바꾸기');
    }else if(label==='첫 이름'){
      await upload();
      await b.locator('#ci-first-name').fill('직접 쓴 이름');
      await press(b.locator('.ci-first'),'저장');
    }else{
      await b.locator('#ci-basic').getByRole('button',{name:/수정/}).first().click();
      await edit(b,'summary','길게 쓴 자기소개');
      await upload();
      await press(b.getByRole('dialog'),'저장');
    }
    await b.locator('.ci-problem summary').or(b.locator('.ci-sync').filter({hasText:'서버와 동기화됨'})).waitFor();
    const resolve=b.getByRole('button',{name:/^(두 창의 변경 함께 저장|겹친 기록은 내 초안으로 저장)$/});
    if(await resolve.count()){
      const done=b.waitForResponse(r=>r.url().endsWith('/career-book')&&r.request().method()==='PUT');
      await resolve.click();
      assert.equal((await done).status(),200);
    }
    await saved(b);
    assert.equal(statuses[0],409);
    assert.deepEqual(errors,[]);
    await open(b);
    verifyCollision(label,(await s.call()).book);
  });
});

async function bulkPage(t,workspace) {
  const s=await start(48055,{workspace});
  t.after(async()=>{await s.stop();fs.rmSync(s.dir,{recursive:true,force:true})});
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:1440,height:960},serviceWorkers:'block'});
  p.setDefaultTimeout(4500);
  await p.context().addCookies([{name:'folio_session',value:'first',url:s.origin}]);
  await p.route('**/*',r=>new URL(r.request().url()).origin===s.origin?r.continue():r.abort());
  await p.routeWebSocket('**/*',r=>r.close());
  const open=async()=>{await p.goto(s.origin+'/?view=career');await saved(p)};
  const dialog=p.getByRole('dialog');
  const review=button(p,'내용 보고 한 번에 확인');
  const save=dialog.getByRole('button',{name:/칸 확인하고 저장/});
  const records=async()=>(await s.bot({format:'fields'})).records;
  return {...s,p,open,dialog,review,save,records};
}

test('묶음 확인 · 7건 확인 후 남은 30건, 선택 해제와 실패 후 재시도, 봇 응답',async t=>{
  const workspace=require('./test-career-fixture.cjs').data();
  const list=(n,make)=>Array.from({length:n},(_,i)=>make(i+1));
  workspace.stories=[];
  workspace.careerFacts=list(6,i=>({id:'old'+i,title:'이전 활동 '+i,status:'verified',category:'activity',period:'2080-01 ~ 2080-12'}));
  Object.assign(workspace.profile,{
    experiences:[],activities:[],
    educations:list(2,i=>({school:'가상누리대학교 '+i,major:['정보디자인','도시계획'][i-1],degree:'학사',startDate:'2081-03',endDate:'2085-02'})),
    projects:list(10,i=>({name:'산책길 지도 '+i,role:'기획',description:'보행자와 함께 길을 점검했어요.'})),
    awards:list(9,i=>({name:'지도 공모전 '+i,issuer:'가상재단'})),
    certifications:list(5,i=>({name:'길찾기 자격 '+i,credentialId:'번호-비공개'})),
    languages:list(4,i=>({name:'별어 '+i,score:'900'}))
  });
  const {p,call,open,dialog,review,save,records}=await bulkPage(t,workspace);
  const {owner,revision,book}=await call();
  const basic=book.entries.find(r=>r.kind==='basic');
  basic.checked=['name','skills'];
  const old=workspace.careerFacts.map(f=>({id:'fact-'+f.id,kind:'activity',factId:f.id,
    values:{name:f.title,start:'2080-02',end:'2080-11',evidence:f.period},checked:['name','start','end']}));
  book.entries.push(...old);
  await call('career-book',{owner,revision,book});
  await open();
  assert.equal((await records()).length,7);
  assert.ok(await review.isVisible());
  await review.click();
  const boxes=dialog.getByRole('checkbox');
  assert.equal(await boxes.count(),30);
  const text=await dialog.innerText();
  for(const v of ['학력','프로젝트','수상','자격증·어학','가상누리대학교 1','2085-02','보행자와 함께 길을 점검했어요.','제외'])assert.ok(text.includes(v),v);
  assert.doesNotMatch(text,/example.org|010-0000|별시|가상군|2090-02-02|번호-비공개|이전 활동/);
  assert.ok((await save.boundingBox()).y>p.viewportSize().height);
  for(const width of [1440,390]){
    await p.setViewportSize({width,height:width===390?844:960});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot(p,'bulk-'+width+'.jpg');
  }
  await dialog.getByRole('checkbox',{name:/산책길 지도 3$/}).uncheck();
  await p.route('**/api/v1/career-book',r=>r.fulfill({status:503,json:{message:'저장 실패'}}),{times:1});
  await save.click();await p.locator('.ci-problem').waitFor();
  assert.equal((await records()).length,7);
  await press(p,'다시 저장');await saved(p);
  const partial=await records();
  assert.equal(partial.length,36);
  assert.equal(partial.filter(r=>r.kind==='school').length,2);
  assert.equal(partial.filter(r=>r.kind==='project').length,9);
  assert.ok(!partial.some(r=>r.fields.name==='산책길 지도 3'));
  await p.reload();await saved(p);
  await p.locator('#ci-project .ci-group-label').click();
  assert.match(await p.locator('#ci-project .ci-record').nth(2).locator('.ci-flag').innerText(),/확인 필요/);
  await p.locator('.ci-tool-toggle').click();
  await review.click();
  assert.equal(await boxes.count(),1);
  assert.match(await dialog.innerText(),/산책길 지도 3/);
  await save.click();await saved(p);
  assert.equal(await review.count(),0);
  const final=await records();
  assert.equal(final.length,37);
  assert.equal(final.filter(r=>r.kind==='project').length,10);
  assert.doesNotMatch(JSON.stringify(final),/example.org|010-0000|별시|가상군|2090-02-02|번호-비공개/);
  const result=(await call()).book.entries;
  assert.deepEqual(result.filter(r=>r.factId),old);
  assert.deepEqual(result.find(r=>r.kind==='basic').checked,basic.checked);
  assert.ok(!result.some(r=>r.checked.includes('credential')));
});

test('묶음 확인 · 다른 창이 먼저 바꾼 기록은 이전 내용으로 확인하지 않음',async t=>{
  const workspace=require('./test-career-fixture.cjs').data();
  workspace.profile={projects:[{name:'처음 지도',description:'초안'}]};
  workspace.stories=[];
  const {p,call,open,dialog,review,save,records}=await bulkPage(t,workspace);
  await open();await review.click();
  assert.match(await dialog.innerText(),/처음 지도/);
  const {owner,revision,book}=await call();
  book.entries[0].values.name='최신 지도';
  await call('career-book',{owner,revision,book});
  const response=p.waitForResponse(r=>r.url().endsWith('/career-book')&&r.request().method()==='PUT');
  await save.click();
  assert.equal((await response).status(),409);
  await p.locator('.ci-problem summary').waitFor();
  assert.equal((await call()).book.entries[0].values.name,'최신 지도');
  assert.deepEqual(await records(),[]);
  p.once('dialog',d=>d.accept());
  await press(p,'초안 버리고 최신 기록 열기');await saved(p);
  await review.click();assert.match(await dialog.innerText(),/최신 지도/);
});

test('묶음 확인 · 명확한 새 기간만 분리하고 이미 연결된 기록은 한 번만 갱신',async t=>{
  const workspace=require('./test-career-fixture.cjs').data();
  workspace.profile={};workspace.stories=[];
  workspace.careerFacts=['2080.3 ~ 2081.04','2080-02-29 – 2080-10-02','2080-03 ~ 현재',
    '2080-10 ~ 2080-02','2081-02-29 ~ 2081-03','작년 가을','2080-02 ~ 2081-04','2080-01 ~ 2081-01']
    .map((period,i)=>({id:'item'+i,title:'기간 예시 '+i,category:i===6?'certification':'project',status:'verified',period}));
  const {call,open,dialog,review,save,p}=await bulkPage(t,workspace);
  const {owner,revision,book}=await call();
  book.entries.push({id:'fact-item7',factId:'item7',kind:'project',values:{name:'기존 제목',role:'설계'},checked:['name']});
  await call('career-book',{owner,revision,book});
  await open();await review.click();
  assert.match(await dialog.innerText(),/2080-03/);
  assert.match(await dialog.innerText(),/설계/);
  await save.click();await saved(p);
  const entries=(await call()).book.entries;
  const values=i=>entries.find(r=>r.factId==='item'+i).values;
  assert.equal(entries.length,8);
  assert.equal(values(0).start,'2080-03');assert.equal(values(0).end,'2081-04');
  assert.equal(values(1).start,'2080-02-29');assert.equal(values(1).end,'2080-10-02');
  assert.equal(values(2).end,'진행 중');
  for(const i of [3,4,5,6,7])assert.ok(!values(i).start&&!values(i).end);
  for(let i=0;i<7;i++)assert.ok(values(i).evidence.includes(workspace.careerFacts[i].period));
  assert.deepEqual(values(7),{name:'기존 제목',role:'설계'});
  assert.ok(entries.find(r=>r.factId==='item7').checked.includes('role'));
});

function reviewData(periods=[],profile={}){
  const workspace=require('./test-career-fixture.cjs').data();
  workspace.profile=profile;
  workspace.stories=[];
  workspace.careerFacts=periods.map((period,i)=>({id:'term'+i,title:'활동 '+i,period,category:'activity',status:'verified'}));
  return workspace;
}

test('커리어 보완 · 학기일 수 있는 기간은 날짜를 비우고 원문만 보존',async t=>{
  const periods=['2080-1 ~ 2081-2','2080-01 ~ 2081-2','2080-1 ~ 현재','2080년 1학기 ~ 2081년 2학기',
    '2080.03-2081.02.29','2080년 3월 ~ 2080년 2월','2080.3. ~','2080.3. ~ 2081.4. 예정'];
  const {open,review,save,p,call}=await bulkPage(t,reviewData(periods));
  await open();await review.click();await save.click();await saved(p);
  const {book}=await call();
  assert.equal(book.entries.length,periods.length);
  for(const [i,r] of book.entries.entries()){
    assert.equal(r.values.evidence,'이전 기간 · '+periods[i]);
    assert.ok(!r.values.start&&!r.values.end,periods[i]);
  }
});

test('커리어 보완 · 한글 연월일, 마지막 점, 붙여 쓴 범위와 명시한 1월',async t=>{
  const cases=[
    ['2080년 3월 ~ 2081년 4월','2080-03','2081-04'],
    ['2080년2월29일 ~ 2081년 1월 2일','2080-02-29','2081-01-02'],
    ['2080.3. ~ 2081.4.','2080-03','2081-04'],
    ['2080. 3. 1. ~ 2081. 4. 2.','2080-03-01','2081-04-02'],
    ['2080.03-2081.04','2080-03','2081-04'],
    ['2080-01 ~ 2081-02','2080-01','2081-02'],
    ['2080년 1월 ~ 현재','2080-01','진행 중']
  ];
  const {open,review,save,p,call}=await bulkPage(t,reviewData(cases.map(c=>c[0])));
  await open();await review.click();await save.click();await saved(p);
  const {book}=await call();
  assert.deepEqual(book.entries.map(r=>[r.values.start,r.values.end]),cases.map(c=>c.slice(1)));
});

test('커리어 보완 · 새 기간 원문과 확인 필요 이유, 기존 근거 비공개',async t=>{
  const w=reviewData(['2080-1 ~ 2081-2','2080년 3월 ~ 현재','2080.4 ~ 2080.9'],{
    name:'가상 별',phone:'010-0000-0000',projects:[{name:'숲 지도',startDate:'그해 봄'}]});
  const {open,review,dialog,save,p,call,records}=await bulkPage(t,w);
  const {owner,revision,book}=await call();
  const values={name:'기존 활동',evidence:'비공개 근거',start:'2080-05'};
  book.entries.push({id:'fact-term2',factId:'term2',kind:'activity',checked:[],values});
  await call('career-book',{owner,revision,book});
  await open();await review.click();
  const text=await dialog.innerText();
  assert.ok(text.includes('2080-1 ~ 2081-2')&&text.includes('2080년 3월 ~ 현재'));
  assert.doesNotMatch(text,/010-0000|비공개 근거|2080\.4 ~ 2080\.9/);
  await save.click();await saved(p);
  assert.match(await p.locator('#ci-basic .ci-record').innerText(),/따로 확인/);
  await p.locator('#ci-project .ci-group-label').click();
  assert.match(await p.locator('#ci-project .ci-record').innerText(),/원문을 확인/);
  assert.deepEqual((await call()).book.entries.find(r=>r.factId==='term2').values,values);
  assert.doesNotMatch(JSON.stringify(await records()),/근거|2080-1 ~|010-0000/);
});

test('커리어 보완 · 폰에서 확인창을 닫았다 다시 열면 체크를 뺀 기록이 유지됨',async t=>{
  const {open,review,dialog,save,p,call}=await bulkPage(t,reviewData(['지난봄','지난여름']));
  await p.setViewportSize({width:390,height:844});
  await open();await review.click();
  const boxes=dialog.getByRole('checkbox');
  await boxes.first().uncheck();
  for(const close of [()=>press(dialog,'닫기'),()=>p.keyboard.press('Escape'),()=>press(dialog,'취소'),
    ()=>p.locator('.modal-backdrop').click({position:{x:2,y:2}})]){
    await close();await dialog.waitFor({state:'detached'});await review.click();
    assert.equal(await boxes.first().isChecked(),false);
    assert.equal(await boxes.last().isChecked(),true);
  }
  assert.equal((await call()).book.entries.length,0);
  await save.click();await saved(p);
  assert.deepEqual((await call()).book.entries.map(r=>r.factId),['term1']);
  await p.locator('.ci-tool-toggle').click();
  await review.click();assert.equal(await boxes.count(),1);
  assert.equal(await boxes.first().isChecked(),true);
});

test('커리어 보완 · 설명의 연락처만 기록별로 알리고 저장 허용',async t=>{
  const w=reviewData(['2080-1 ~ 2081-2','2080년 3월 ~ 2081년 4월','2080.03-2081.04']);
  const descriptions=['안내 지도를 만들었어요. 문의 010-0000-0000','전시를 기획했어요. map@example.org','참가자 120명과 2080-03-01에 출발했어요.'];
  w.careerFacts.forEach((f,i)=>{
    f.title=['산책길 안내','가상 마을 전시','봄맞이 걷기'][i];
    f.description=descriptions[i];
  });
  const {open,review,dialog,save,p,call}=await bulkPage(t,w);
  await open();await review.click();
  const cards=dialog.locator('.ci-summary');
  const warning=/연락처가 있을 수 있어요/;
  assert.match(await cards.nth(0).innerText(),warning);
  assert.match(await cards.nth(1).innerText(),warning);
  assert.doesNotMatch(await cards.nth(2).innerText(),warning);
  for(const width of [1440,390]){
    await p.setViewportSize({width,height:width===390?844:960});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot(p,'career-'+width+'.jpg');
  }
  await save.click();await saved(p);
  assert.deepEqual((await call()).book.entries.map(r=>r.values.long),descriptions);
  await p.locator('#ci-activity .ci-group-label').click();await press(p,'산책길 안내 수정');
  assert.match(await dialog.innerText(),warning);
  for(const value of ['문의 0200000000','연락처 +82 10 0000 0000','문의 01000000000','help+map@example.org']){
    await dialog.locator('#info-field-long').fill(value);
    assert.match(await dialog.innerText(),warning);
  }
  await dialog.locator('#info-field-long').fill('안내 지도를 만들었어요.');
  assert.doesNotMatch(await dialog.innerText(),warning);
});

test('검수 보완 · 빗금 학기와 혼합 범위는 비우고 점 표기, 두 자리 월, 일까지 쓴 날짜는 유지',async t=>{
  const ambiguous=['2080/1 ~ 2081/2','2080/1-2080/2','2080/1 ~ 현재','2080.03 – 2081/2','2080-1 ～ 2081/02','2080:1 ~ 2081:2'];
  const clear=[
    ['2080.3 ~ 2081.4','2080-03','2081-04'],
    ['2080.1-2080.2','2080-01','2080-02'],
    ['2080/01 ~ 2081/02','2080-01','2081-02'],
    ['2080/1/3 ~ 2081/2/4','2080-01-03','2081-02-04']
  ];
  const periods=[...ambiguous,...clear.map(c=>c[0])];
  const {open,review,save,p,call}=await bulkPage(t,reviewData(periods));
  await open();await review.click();await save.click();await saved(p);
  const {book}=await call();
  assert.deepEqual(book.entries.map(r=>r.values.evidence),periods.map(v=>'이전 기간 · '+v));
  assert.deepEqual(book.entries.map(r=>[r.values.start,r.values.end]),[
    ...ambiguous.map(()=>[undefined,undefined]),...clear.map(c=>c.slice(1))
  ]);
});

test('검수 보완 · 저장 충돌 후 최신 기록을 열어도 뺀 체크는 유지하고 저장 성공 후 초기화',async t=>{
  const w=reviewData([],{projects:[{name:'초안 지도'},{name:'개인 지도',description:'가상 연락처 test@example.org'}]});
  const {p,call,open,dialog,review,save,records}=await bulkPage(t,w);
  await open();await review.click();
  const skipped=dialog.getByRole('checkbox',{name:'개인 지도'});
  await skipped.uncheck();
  const {owner,revision,book}=await call();
  book.entries.find(r=>r.values.name==='초안 지도').values.name='최신 지도';
  await call('career-book',{owner,revision,book});
  const response=p.waitForResponse(r=>r.url().endsWith('/career-book')&&r.request().method()==='PUT');
  await save.click();assert.equal((await response).status(),409);
  await p.locator('.ci-problem summary').waitFor();
  p.once('dialog',d=>d.accept());
  await press(p,'초안 버리고 최신 기록 열기');await saved(p);
  await review.click();
  assert.equal(await skipped.isChecked(),false);
  assert.equal(await dialog.getByRole('checkbox',{name:'최신 지도'}).isChecked(),true);
  await save.click();await saved(p);
  assert.deepEqual((await records()).map(r=>r.fields.name),['최신 지도']);
  await review.click();assert.equal(await skipped.isChecked(),true);
});

test('수상일을 추측하지 않고 이름을 다시 쓸 수 있으며 폰의 빠른 양식은 도구에 접힌다', async t=>{
  const {p,call,open,dialog}=await bulkPage(t,reviewData());
  await p.setViewportSize({width:390,height:844});
  await open();
  const name=p.locator('#ci-first-name');
  await name.fill('가');
  const templates=p.getByRole('group',{name:'이력서 항목 바로 입력'});
  await press(templates,'수상');
  await dialog.getByLabel('상 이름',{exact:true}).fill('별빛상');
  const date=dialog.getByLabel('수상일',{exact:true});
  for(const [value,height] of [['260301',844],['251201',480]]){
    await p.setViewportSize({width:390,height});
    await date.fill(value);
    await press(dialog,'저장');
    await dialog.getByRole('alert').filter({hasText:'1900~2100'}).waitFor();
    await p.waitForFunction(()=>document.activeElement?.id==='info-field-start');
    const bounds=await date.evaluate(el=>{
      const field=el.getBoundingClientRect(),footer=el.closest('form').querySelector('.ci-foot').getBoundingClientRect();
      return {top:field.top,bottom:field.bottom,limit:Math.min(innerHeight,footer.top),
        exposed:document.elementFromPoint(field.left+8,field.bottom-3)===el};
    });
    assert.ok(bounds.exposed && bounds.top>=0 && bounds.bottom<=bounds.limit,JSON.stringify(bounds));
    assert.equal(await date.inputValue(),value);
    assert.equal(await date.getAttribute('aria-invalid'),'true');
    assert.equal((await call()).book.entries.length,0);
  }
  await p.setViewportSize({width:390,height:844});
  await date.fill('200301');
  await date.press('Tab');
  assert.equal(await date.getAttribute('aria-invalid'),null);
  await dialog.getByText(/2003년 1월로 읽었어요/).waitFor();
  await press(dialog,'저장');await saved(p);
  assert.equal((await call()).book.entries[0].values.start,'2003-01');
  assert.equal(await name.inputValue(),'가');
  await name.fill('');
  await name.fill('가상 지원자');
  await press(p.locator('.ci-first'),'저장');await saved(p);
  assert.equal((await call()).book.entries.find(e=>e.kind==='basic').values.name,'가상 지원자');
  for(const width of [320,390,760]){
    await p.setViewportSize({width,height:844});
    assert.equal(await p.locator('.ci-head button:visible').count(),1);
    assert.ok(!await button(p,'내용 보고 한 번에 확인').isVisible());
    assert.match(await p.locator('.ci-tool-toggle').innerText(),/확인할 기록/);
    assert.ok((await p.locator('#ci-basic').boundingBox()).y<300);
    assert.ok(await button(p,'회사별로 고르기').isVisible());
    assert.equal(await p.locator('.ci-templates:visible').count(),0);
    assert.ok(await p.getByLabel('커리어 기록 검색').isVisible());
    await p.locator('.ci-tool-toggle').click();
    assert.ok(await button(templates,'수상').isVisible());
    assert.ok(await button(p,'봇에게 보일 정보').isVisible());
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.locator('.ci-tool-toggle').click();
  }
  await p.setViewportSize({width:1440,height:960});
  assert.ok(await button(templates,'수상').isVisible());
});

test('초안에 넣기 전에 봇이 읽을 문구를 보여 주고 단건·묶음 모두 확인한 공개 값만 저장',async t=>{
  const w=reviewData();
  w.applications[0].memo='첫 문단';
  w.careerBook={version:2,entries:[
    {id:'profile',kind:'basic',checked:['name','phone','address','military'],values:{name:'별이',phone:'비공개번호',address:'비공개주소',military:'비공개병역'}},
    {id:'activity1',kind:'activity',checked:['name','result','org','long'],values:{name:'별빛 봉사',
      org:'telegram: 봇 제작\nhelper_bot',long:'카카오톡: 알림 개발\n아이디 helper_02',role:'미확인역할',short:'문의 010-0000-0000',result:'문의 (02)123-4567'}},
    {id:'hide',kind:'award',private:true,checked:['name'],values:{name:'비공개상'}}
  ],plans:[],none:[],grants:[],until:0,format:1,limit:''};
  const {p,origin,bot}=await bulkPage(t,w);
  const readDraft=async()=> (await bot({section:'applications',id:'a0'},'folio_get')).memo;
  await p.goto(origin+'/?view=applications');
  await press(p.locator('.app-card[data-application=a0]'),'지원서 작성');
  const form=p.locator('.application-form'), finder=form.locator('.career-find');
  const memo=form.locator('[name=memo]');
  await press(form,'커리어에서 가져오기');
  await finder.locator('article').first().waitFor();
  assert.doesNotMatch(await finder.innerText(),/비공개번호|비공개주소|비공개병역|비공개상|미확인역할|0000|4567|helper_bot|helper_02/);
  const row=finder.locator('article').filter({hasText:'별빛 봉사'});
  assert.match(await row.innerText(),/연결한 봇도/);
  await press(row,'초안에 넣기');
  const single='첫 문단\n활동명  별빛 봉사';
  assert.equal(await memo.inputValue(),single);
  await press(form,'커리어에서 가져오기');
  await finder.getByLabel('커리어 기록 검색').fill('미확인역할');
  await finder.getByText(/검색 결과가 없어요/).waitFor();
  await press(finder,'지우기');
  await press(row,'같이 담기');
  await press(finder.locator('article').filter({hasText:'별이'}),'같이 담기');
  const bundle=finder.locator('.snippet-bundle');
  assert.match(await bundle.innerText(),/연결한 봇도/);
  const text='한글 성명  별이\n\n활동명  별빛 봉사';
  assert.equal(await bundle.locator('p').textContent(),text);
  await press(bundle,'2건 초안에 넣기');
  assert.equal(await readDraft(),'첫 문단');
  await press(form,'저장');await form.waitFor({state:'detached'});
  assert.equal(await readDraft(),single+'\n'+text);
});
