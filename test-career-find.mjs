import { test } from 'node:test'
import assert from 'node:assert/strict'
import { careerSnippets, matchesSnippet, appendSnippet, selectedText } from './src/career/model.ts'

const award={id:'40',kind:'award',checked:[],values:{name:'별빛 데이터톤',org:'달빛재단',grade:'최우수상',role:'시각화 설계',start:'2026-09-12',evidence:'가짜 원문'}}
const book={entries:[...Array.from({length:39},(_,i)=>({...award,id:String(i),values:{name:'참가상 '+i}})),award],none:[],format:1,limit:''}
test('40건에서 한 건을 찾고 보이는 다섯 값만 이어 붙인다',()=>{
  const rows=careerSnippets(book,[]).filter(r=>matchesSnippet(r.keywords,'202609 별빛데이터톤 재단'))
  assert.equal(rows.length,1)
  const text='상 이름  별빛 데이터톤\n수여 기관  달빛재단\n수상 등급  최우수상\n역할  시각화 설계\n수상일  2026-09-12'
  assert.equal(rows[0].text,text)
  assert.equal(rows[0].unchecked,true)
  assert.equal(appendSnippet('내 초안',text),'내 초안\n'+text)
  assert.equal(appendSnippet('',text),text)
})
test('민감, 제외, 개인 전용, 미선택, 숨긴 그룹을 검색과 복사에서 뺀다',()=>{
  const entries=[{...award,private:true},{...award,factId:'s'},{...award,factId:'x'},
    {kind:'basic',values:{phone:'010',email:'q',birthDate:'2026-02-01',address:'가상',military:'군',salary:'1',techRecord:'내부'},checked:[]},
    {kind:'certificate',values:{credential:'비공개',proof:'있음'},checked:[]}]
  assert.deepEqual(careerSnippets({...book,entries},[{id:'s',sensitive:true},{id:'x',status:'excluded'}]),[])
  assert.deepEqual(careerSnippets({...book,none:['award']},[]),[])
  const plan={order:['40'],ids:['40'],omit:[],caps:{},format:2,limit:''}
  const rows=careerSnippets(book,[],plan)
  assert.deepEqual(rows.map(r=>r.id),['40'])
  assert.match(rows[0].text,/20260912/)
})
test('날짜와 분량을 추측하지 않는다. 본문 연락처를 경고한다',()=>{
  const entries=[{...award,values:{start:'2026-03',short:'123',long:'12345',name:'연락처 test@example.invalid'}}]
  const [row]=careerSnippets({...book,limit:'2',entries},[])
  assert.equal(row.contact,true)
  assert.deepEqual(row.skipped,['수상일 · 2026.03','짧은 설명 · 글자 수 초과'])
  assert.doesNotMatch(row.text,/2026|123/)
  assert.match(careerSnippets({...book,limit:'4',entries},[])[0].text,/123$/)
})

test('묶음은 화면의 순서를 따르고 수정되거나 선택 범위를 벗어난 문구를 다시 담지 않는다',()=>{
  const rows=careerSnippets(book,[])
  const marked=[rows[39],rows[1],rows[2],rows[3]]
  const allowed=[rows[2],rows[39],{...rows[3],text:'다른 창이 고친 값'}]
  assert.deepEqual(selectedText(allowed,marked),[rows[2],rows[39]])
  assert.deepEqual(selectedText(rows,[]),[])
})

test('초안은 확인한 공개 칸만 찾고 묶으며, 허용 중인 개인 칸과 본문 연락처도 뺀다',()=>{
  const entries=[
    {kind:'basic',id:'basic',checked:['name','phone','address','military','birthDate','email'],
      values:{name:'가상 인물',phone:'비공개전화',address:'비공개주소',military:'비공개군',birthDate:'1999-01',email:'비공개메일'}},
    {kind:'activity',id:'a',checked:['name','short','result'],values:{name:'봉사단',role:'미확인역할',short:'길 안내',long:'미확인 긴 설명',result:'문의 (02)123-4567'}},
    {...award,private:true,checked:['name']}, {...award,id:'only-unchecked'}
  ]
  const rows=careerSnippets({...book,entries,grants:['contact','address','military'],until:Date.now()+3600000},[],undefined,'draft')
  assert.deepEqual(rows.map(r=>r.text),['한글 성명  가상 인물','활동명  봉사단\n짧은 설명  길 안내'])
  assert.doesNotMatch(JSON.stringify(rows),/미확인역할|비공개전화|비공개주소|비공개군|1999|비공개메일|별빛|긴 설명|4567/)
  assert.deepEqual(selectedText(rows,[...rows].reverse()),rows)
  assert.deepEqual(careerSnippets({...book,entries},[],{ids:['only-unchecked'],order:[],omit:[],caps:{},limit:'',format:1},'draft'),[])
  assert.equal(careerSnippets({...book,entries},[])[1].unchecked,true)
})

test('초안의 본문에서 여러 형식의 연락처를 제외하되 날짜는 유지한다',()=>{
  for(const s of ['010-1234-5678','+82 10 1234 5678','(02)123-4567','02) 123-4567','1588-1234','kakao: hello','카톡 ID: test','a@b.co','０１０－１２３４－５６７８']){
    const entries=[{...award,checked:['name','short','start'],values:{name:'샘플',short:s,start:'2026-03-01'}}]
    const [row]=careerSnippets({...book,entries},[],undefined,'draft')
    assert.equal(row.text,'상 이름  샘플\n수상일  2026-03-01',s)
    assert.equal(careerSnippets({...book,entries},[])[0].contact,true,s)
  }
})

test('참가자 수나 메신저 개발 설명은 남기고 실제 번호와 아이디는 초안과 검색에서 뺀다',()=>{
  const draft=short=>careerSnippets({...book,entries:[{...award,checked:['name','short'],values:{name:'모의',short}}]},[],undefined,'draft')[0]
  for(const s of ['참가자 1500-2000명','1500-2000년 자료','카카오톡: 알림 기능 개발','telegram: 봇 제작']){
    const row=draft(s)
    assert.equal(row.text,'상 이름  모의\n짧은 설명  '+s,s)
    assert.equal(row.contact,false,s)
  }
  for(const s of ['1500-2000','전화 1588-1234 명동점','1666 1234','18001234','전화 1500-2000명',
    '참가자 1500-2000명 / 1588-0000','참가자 1500-2000명, 010-0000-0000','카카오톡: project.dev',
    'telegram: @fake_bot','telegram: helper_bot 제작','카톡: 테스트123','카톡 아이디: 모의','카카오톡：ｄｅｖ１２３',
    '카톡@sample','텔레그램 ID: id_24','카카오톡: 알림 기능 개발, 카톡: real_id','telegram: 봇 제작 @fake_bot','telegram: 봇 제작\n@fake_bot']){
    const row=draft(s)
    assert.equal(row.text,'상 이름  모의',s)
    assert.ok(!row.keywords.includes(s),s)
    assert.deepEqual(row.skipped,['짧은 설명 · 연락처 의심'],s)
  }
})

test('메신저 설명 다음 줄이 아이디면 초안과 검색에서 빼고 일반 문장은 보존한다',()=>{
  const draft=short=>careerSnippets({...book,entries:[{...award,checked:['name','short'],values:{name:'모의',short}}]},[],undefined,'draft')[0]
  for(const s of ['telegram: 봇 제작\nhelper_bot','telegram: 봇 제작\n아이디 helper_bot',
    '카카오톡: 알림 기능 개발.\r\n  ID: Test.42 \r\n후속 작업','카톡: 기능 구현\nｈｅｌｐｅｒ＿ｂｏｔ',
    '텔레그램: 서비스 운영\n아이디 별토리','kakao: 도구 설계\n_dev-02\n추가 설명']){
    const row=draft(s)
    assert.equal(row.text,'상 이름  모의',s)
    assert.equal(row.keywords.includes(s.split('\n')[1].trim()),false,s)
    assert.deepEqual(row.skipped,['짧은 설명 · 연락처 의심'])
  }
  for(const s of ['telegram: 봇 제작\n알림을 개발했습니다.','카카오톡: 기능 개발\r\nAPI 요청을 처리했습니다.',
    'telegram: 봇 제작\n아이디 입력 기능을 추가했습니다.','telegram: 봇 제작\nBuilt a notification service.']){
    assert.equal(draft(s).text,'상 이름  모의\n짧은 설명  '+s,s)
  }
})
