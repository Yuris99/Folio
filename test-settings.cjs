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
  assert.doesNotMatch(render(),/기존 상담|기존 지원 문서/);
  const docs=render({docs:[{id:'d',title:'문서 제목',content:'지원서 내용 <strong>'}]});
  assert.match(docs,/기존 지원 문서/);
  assert.match(docs,/지원서 내용 &lt;strong&gt;/);
  assert.doesNotMatch(docs,/기존 상담|<textarea|contenteditable/i);
  const sessions=render({consultations:[{id:'c',title:'기존 상담 내용',summary:'요약',transcript:'전문',qna:[{question:'질문',answer:'답변'}]}]});
  for(const text of ['기존 상담','요약','전문','질문','답변']) assert.ok(sessions.includes(text),text);
  assert.doesNotMatch(sessions,/기존 지원 문서|<textarea|contenteditable/i);
});
