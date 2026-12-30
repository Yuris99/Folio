const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createElement} = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

test('설정에 저장된 상담과 문서만 읽기 전용으로 표시',async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const {SettingsPage}=await vite.ssrLoadModule('/src/pages/SettingsPage.tsx');
  const render=extra=>renderToStaticMarkup(createElement(SettingsPage,{workspace:{
    preferences:{scoring:'off',stages:'simple'},vaultNotes:[],docs:[],consultations:[],attachments:[],jobs:[],...extra
  }}));
  assert.doesNotMatch(render(),/기존 상담|기존 지원 문서|기존 메모/);
  assert.match(render(),/채팅 가져오기로 복원할 수 없어요/);
  assert.match(render(),/db.json과 uploads/);
  assert.match(render({vaultNotes:[{id:'old',title:'보관한 내용',content:'이전 기록'}]}),/이전 기록/);
  const docs=render({docs:[{id:'d',title:'문서 제목',content:'지원서 내용 <strong>'}]});
  assert.match(docs,/기존 지원 문서/);
  assert.match(docs,/지원서 내용 &lt;strong&gt;/);
  assert.doesNotMatch(docs,/기존 상담|<textarea|contenteditable/i);
  const sessions=render({consultations:[{id:'c',title:'기존 상담 내용',summary:'요약',transcript:'전문',qna:[{question:'질문',answer:'답변'}]}]});
  for(const text of ['기존 상담','요약','전문','질문','답변']) assert.ok(sessions.includes(text),text);
  assert.doesNotMatch(sessions,/기존 지원 문서|<textarea|contenteditable/i);
});

test('회사별 작성창에는 선택한 공개 가능 값만 표시하고 빈 선택에는 검색을 권하지 않는다',async t=>{
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
  t.after(()=>vite.close());
  const {CareerFinder}=await vite.ssrLoadModule('/src/career/CareerFinder.tsx');
  const entries=[
    {id:'a',kind:'award',values:{name:'표시할 상',start:'2026-09-12',evidence:'숨긴 근거',short:'test@example.invalid',role:'확인 전 역할'},checked:['name','start','short','evidence']},
    {id:'b',kind:'award',values:{name:'다른 지원의 상'},checked:['name']},
    {id:'c',kind:'award',values:{name:'개인 전용'},checked:['name'],private:true},
  ];
  const book={entries,none:[],format:0,limit:''};
  const render=ids=>renderToStaticMarkup(createElement(CareerFinder,{book,facts:[],insert:()=>{},
    plan:{id:'first',ids,order:['a','b','c'],caps:{},omit:[],format:2,limit:''}}));
  const empty=render([]);
  assert.match(empty,/회사별로 고르기/);
  assert.doesNotMatch(empty,/다른 단어|type="search"|초안에 넣기/);
  const one=render(['a','c']);
  assert.match(one,/표시할 상/);
  assert.match(one,/20260912/);
  assert.match(one,/연결한 봇도/);
  assert.match(one,/짧은 설명 · 연락처 의심/);
  assert.doesNotMatch(one,/다른 지원의 상|숨긴 근거|개인 전용|확인 전 역할|test@example/);
});
