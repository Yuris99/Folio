import type { Application, Job, Profile, CareerFact, CareerStory } from '../types'
export type Kind = 'basic'|'school'|'work'|'training'|'project'|'activity'|'award'|'certificate'|'language'|'essay'
export type Group = Exclude<Kind,'training'|'language'>
export type Grant = 'contact'|'military'|'address'
export type Format=0|1|2
export type Entry = {
  id:string; kind:Kind; values:Record<string,string>; checked:string[]
  sourceIds?:string[]; factId?:string; private?:boolean; origin?:string; unmapped?:Record<string,unknown>; unmappedDone?:true
}
export type Plan = {
  id:string; name:string; ids:string[]; limit:string; format:Format
  order:string[]; auto?:string[]; caps:Partial<Record<Group,string>>; omit:string[]
}
export type Saved = {
  version:2; entries:Entry[]; none:Group[]; plans:Plan[]; format:Format; limit:string
  ignored?:string[]; pending?:{key:string;value:string}[]
  grants:Grant[]; until:number; grantFor?:{keyId:string;applicationId:string}
}
export type Target = Pick<Application,'id'|'status'> & Pick<Job,'company'|'role'>
export type Snapshot = { owner:string;blockedPlans?:string[];revision:string;represented?:string[];legacyChanged:boolean;book:Saved;stored:boolean;keys:{id:string;name:string}[];profile:Profile;stories:CareerStory[];facts:CareerFact[] }
export const groups: {id:Group; title:string; kinds:Kind[]}[] = [
  {id:'basic',title:'기본정보',kinds:['basic']},
  {id:'school',title:'학력',kinds:['school']},
  {id:'work',title:'경력·교육',kinds:['work','training']},
  {id:'project',title:'프로젝트',kinds:['project']},
  {id:'activity',title:'활동',kinds:['activity']},
  {id:'award',title:'수상',kinds:['award']},
  {id:'certificate',title:'자격증·어학',kinds:['certificate','language']},
  {id:'essay',title:'자소서 경험',kinds:['essay']}
]
export const titles: Record<Kind,string> = {basic:'기본정보',school:'학력',work:'경력',training:'교육',project:'프로젝트',activity:'활동',award:'수상',certificate:'자격증',language:'어학',essay:'자소서 경험'}
export const groupOf = (k:Kind) => groups.find(g=>g.kinds.includes(k))!
export const grants:Record<Grant,string> = {contact:'연락처 · 전화와 이메일',military:'병역 · 복무 정보',address:'주소 · 우편번호 포함'}
type Field = {key:string; label:string; type?:'date'|'long'|'proof'; optional?:boolean; private?:Grant|'self'}
type Desc = [string,string,Field['type']?,Field['private']?]
const define=(rows:Desc[],optional=false): Field[]=>rows.map(([key,label,type,privacy])=>({key,label,type,private:privacy,optional}))
const details:Record<Kind,Desc[]> = {
  basic:[['chinese','한자 성명'],['birthDate','생년월일','date','self'],['address','주소',,'address'],['zip','우편번호',,'address'],['nation','국적',,'self'],['gender','성별',,'self'],['military','병역 구분',,'military'],['branch','군별',,'military'],['rank','계급',,'military'],['duty','병과',,'military'],['enlisted','복무 시작일','date','military'],['released','복무 종료일','date','military'],['discharge','전역 사유',,'military'],['veteran','보훈 해당 여부',,'self'],['disability','장애 해당 여부',,'self'],['location','거주 지역',,'address'],['summary','커리어 요약','long'],['github','GitHub'],['blog','블로그'],['linkedin','LinkedIn'],['role','희망 직무'],['target','한 줄 소개'],['skills','보유 기술'],['techType','기술 구분'],['level','활용 수준'],['duration','기술 사용 기간'],['techRecord','관련 경험 번호'],['link','포트폴리오'],['version','이력서 버전'],['hobby','취미·특기'],['employmentType','희망 고용 형태'],['desiredLocation','희망 근무지'],['salary','희망 연봉',,'self'],['availableDate','입사 가능일','date']],
  school:[['schoolType','학교 구분'],['admission','입학 구분'],['status','졸업 구분'],['region','소재지'],['campus','본교·분교'],['classTime','주야간'],['majorGpa','전공 평점'],['credits','이수 학점'],['leave','휴학 기간'],['course','관련 과목'],['semester','학기'],['courseType','이수 구분'],['courseCredits','과목 학점'],['grade','성적']],
  work:[['department','부서'],['contract','고용 형태'],['place','근무지'],['hours','주당 근무 시간'],['reason','퇴사 사유'],['result','성과','long']],
  training:[['track','교육 구분'],['hours','총 교육 시간'],['status','수료 여부']],
  project:[['tech','사용 기술'],['team','팀 인원'],['contribution','내 기여','long'],['result','팀 성과','long'],['link','결과물']],
  activity:[['track','활동 구분'],['hours','누적 활동 시간'],['result','성과','long'],['tech','사용 기술']],
  award:[['event','대회명'],['host','주최'],['organizer','주관'],['team','개인·팀']],
  certificate:[['grade','등급'],['issued','발급일','date'],['end','만료일','date']],
  language:[['language','언어'],['grade','등급'],['credential','등록 번호',,'self'],['announced','성적 발표일','date'],['end','만료일','date']],
  essay:[['related','관련 기록 번호'],['team','팀이 한 일','long'],['why','그렇게 한 이유','long'],['lesson','배운 점','long'],['avoid','미확인 사실 · 쓰지 않을 내용','long','self'],['summary','경험 요약','long'],['role','역할'],['tech','사용 기술']]
}
const labels:Record<Exclude<Kind,'basic'|'essay'>,[string,string,string?]>={
  school:['전공·학과','학교'],work:['직무','회사'],training:['교육명','교육 기관'],project:['프로젝트명','기관'],activity:['활동명','소속 단체'],award:['상 이름','수여 기관','수상일'],certificate:['자격증명','발급 기관','취득일'],language:['시험명','주관 기관','응시일']
}
export function fields(kind:Kind) {
  const core:Desc[]=[], extra:Desc[]=[...details[kind]]
  if (kind==='basic') core.push(['name','한글 성명'],['englishName','영문 성명'],['phone','휴대전화',,'contact'],['email','이메일',,'contact'])
  else if(kind==='essay') core.push(['name','경험 제목'],['situation','상황','long'],['action','내가 한 일','long'],['result','결과','long'],['question','쓸 수 있는 문항','long'])
  else {
    const [name,org,instant]=labels[kind]
    core.push(['name',name],['org',org])
    if(kind==='school') core.push(['degree','학위'],['gpa','전체 평점'],['scale','만점'])
    if(kind==='award') core.push(['grade','수상 등급'])
    if(kind==='certificate')core.push(['credential','자격 번호',,'self'])
    if(kind==='language')core.push(['score','점수'])
    const role:Desc=['role',kind==='work'?'역할·직위':'역할']
    if(['work','activity','project','award'].includes(kind))core.push(role)
    else extra.push(role)
    core.push(['start',instant||'시작일','date'])
    if(!instant)core.push(['end','종료일','date'])
    const desc:Desc[]=[['short','짧은 설명','long'],['long','긴 설명','long']]
    if(['project','work','training','activity'].includes(kind))core.push(...desc)
    else extra.push(...desc)
  }
  if(kind!=='basic')extra.push(['proof','증빙 여부','proof','self'],['evidence','확인 근거',,'self'])
  return [...define(core),...define(extra,true)]
}
export function emptyFields(e:Entry) {return fields(e.kind).filter(f=>!f.optional&&!e.values[f.key]?.trim())}
export const lengthOf=(s:string)=>Array.from(s||'').length
export const fmtLabels=['2024.03','2024-03-01','20240301'] as const

// 직접 입력한 날짜만 정리한다. 원본 자료나 이미 저장한 값은 바꾸지 않는다.
export function inputDate(raw:string) {
  const value=raw.trim()
  const parts=/^(\d{4})([./-]?)(\d{2})(?:\2(\d{2}))?$/.exec(value)
  if(!parts)return value
  const normalized=[parts[1],parts[3],parts[4]].filter(Boolean).join('-')
  return validDate(normalized)?normalized:value
}
export function validDate(v:string) {
  if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])(-\d{2})?$/.test(v))return false
  const [y,m,d]=v.split('-').map(Number)
  if(y<1900||y>2100)return false
  return v.length===7 || (d>0 && d<=new Date(Date.UTC(y,m,0)).getUTCDate())
}
export function dateText(v:string,fmt:Format):string {
  if(!v||v==='진행 중')return v
  if(!validDate(v))return ''
  if(fmt===0)return v.slice(0,7).replace('-','.')
  if(v.length===7)return ''
  return fmt===1?v:v.replaceAll('-','')
}
export function recommend(e:Entry,limit:string,allowed:(key:string)=>boolean=()=>true) {
  const list=['short','long'].filter(k=>e.values[k]?.trim()&&allowed(k)).sort((a,b)=>lengthOf(e.values[b])-lengthOf(e.values[a]))
  return list.find(k=>!limit||lengthOf(e.values[k])<=Number(limit))||list.at(-1)
}
// 배열 순서가 사용자가 지정한 우선순위다. 지원을 새로 만들 때 기본 순서를 복사한다.
export function ordered(book:Saved,plan?:Plan) {
  if (!plan) return book.entries
  const rank=new Map(plan.order.map((id,i)=>[id,i]))
  const last=rank.size
  return [...book.entries].sort((a,b)=>(rank.get(a.id)??last)-(rank.get(b.id)??last))
}

export function chosen(book:Saved,plan?:Plan) {
  const omit=new Set(plan?.omit), picked=new Set(plan?.ids), auto=new Set(plan?.auto)
  return groups.flatMap(g=>{
    if(book.none.includes(g.id)) return []
    const rows=ordered(book,plan).filter(row=>g.kinds.includes(row.kind))
    if(!plan) return rows
    const cap=plan.caps[g.id]
    if(cap===undefined || cap==='') return rows.filter(row=>picked.has(row.id)||auto.has(row.id)&&!omit.has(row.id))
    const available=rows.filter(row=>!omit.has(row.id))
    const include=new Set([...available.filter(r=>picked.has(r.id)),...available.filter(r=>!picked.has(r.id))].slice(0,Number(cap)))
    return available.filter(r=>include.has(r))
  })
}

export const sensitiveTitles=(facts:CareerFact[])=>new Set(facts.filter(f=>f.sensitive&&f.title).map(f=>f.title))

// 확인창과 봇 미리보기에서 같은 공개 제한을 적용한다.
export function publicRecord(facts:CareerFact[]) {
  const hidden=sensitiveTitles(facts)
  const linked=new Map(facts.map(f=>[f.id,f]))
  return (row:Entry)=>{
    const fact=row.factId?linked.get(row.factId):undefined
    return !row.private&&!hidden.has(row.values.name)&&
      !(['school','work'].includes(row.kind)&&hidden.has(row.values.org))&&
      (!row.factId||!!fact&&!fact.sensitive&&fact.status!=='excluded')
  }
}

// 먼저 개수 제한을 적용한다. 공개할 수 없는 기록이 있어도 다른 기록을 대신 보내지 않는다.
export function publish(book:Saved,plan?:Plan,allow:Grant[]=[],facts:CareerFact[]=[]) {
  const visible=publicRecord(facts)
  const position=new Map<Group,number>()
  const records=chosen(book,plan).flatMap(row=>{
    const group=groupOf(row.kind).id
    const priority=(position.get(group)||0)+1
    position.set(group,priority)
    if(!visible(row))return []
    const values:Entry['values']={}
    for(const f of fields(row.kind)){
      const value=row.values[f.key]
      if(!row.checked.includes(f.key)||!value?.trim()||value.trim()==='확인 필요')continue
      if(f.private&&(f.private==='self'||!allow.includes(f.private)))continue
      if(f.type==='date'&&!validDate(value)&&value!=='진행 중')continue
      values[f.key]=value
    }
    return Object.keys(values).length?[{id:row.id,kind:row.kind,group,priority,fields:values}]:[]
  })
  return {version:2,records}
}

// 공개 칸에 직접 적은 연락처에 대한 보조 검사. 비공개 칸은 내용과 관계없이 제외한다.
export function hasContact(raw:string){
  const text=raw.normalize('NFKC')
  if(/[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,}/i.test(text)||
    /(?:^|\D)(?:0|\+82[ .-]?)(?:1[016789]|2|[3-6]\d|70)\)?[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/.test(text))return true

  // 대표번호와 모양이 같은 인원·연도 범위만 건너뛴다. 같은 칸의 다른 번호도 계속 검사한다.
  for(const m of text.matchAll(/(?<!\d)1[568]\d{2}[ .-]?\d{4}(?!\d)/g)){
    const before=text.slice(Math.max(0,m.index-24),m.index)
    const after=text.slice(m.index+m[0].length)
    const range=m[0].includes('-')&&/^(?:명|년)(?=$|[\s.,·/()])/.test(after)
    if(!range||/(?:전화|문의|연락|대표|고객센터|콜센터|tel|fax)/i.test(before))return true
  }
  // ID·@ 표기와 불확실한 값은 계속 가린다. 콜론 뒤 한글 작업 설명만 예외다.
  for(const m of text.matchAll(/(?:카카오톡|카톡|kakao(?:talk)?|telegram|텔레그램)\s*(id|아이디)?\s*([:@])\s*(?=\S)/gi)){
    if(m[1]||m[2]==='@')return true
    const value=text.slice(m.index+m[0].length)
    if(/(?:^|\s)@[a-z\d_]/i.test(value))return true
    const description=/^[가-힣]+(?:[ \t]+[가-힣]+)*[ \t]+(?:개발|제작|구현|설계|운영)\.?[ \t]*(?:\r?\n|$)/.exec(value)
    if(!description)return true
    // 허용한 설명 바로 뒤에 아이디만 따로 쓴 경우도 같은 칸에서 제외한다.
    const next=value.slice(description[0].length).trimStart().split(/\r?\n/,1)[0].trimEnd()
    if(/^(?=[\w.-]*[a-z])[\w.-]+$/i.test(next)||/^(?:아이디|id)(?:\s*[:=]\s*|\s+)[\w가-힣.-]+$/i.test(next))return true
  }
  return false
}

// 확인 전 값은 개인 복사에만 쓴다. 초안은 검색·미리보기·묶음 선택 전부터 같은 범위를 적용한다.
export function careerSnippets(book:Saved, facts:CareerFact[], plan?:Plan, target:'copy'|'draft'='copy') {
  const visible=publicRecord(facts)
  const {format,limit}=plan||book
  return chosen(book,plan).filter(visible).flatMap(row=>{
    const skipped:string[]=[]
    const draft=target==='draft'
    const confirmed=(key:string)=>!draft||row.checked.includes(key)
    const containsContact=(key:string)=>draft&&hasContact(row.values[key])
    const description=recommend(row,limit,key=>confirmed(key)&&!containsContact(key))
    const parts=fields(row.kind).flatMap(field=>{
      const {key,label}=field
      if(field.private||['techRecord','related'].includes(key))return []
      const raw=row.values[key]?.trim()
      if(!raw||raw==='확인 필요'||!confirmed(key))return []
      if(containsContact(key)){
        skipped.push(label+' · 연락처 의심')
        return []
      }
      if(['short','long'].includes(key)&&description!==key)return []
      const value=field.type==='date'?dateText(raw,format):raw
      if(!value||key===description&&limit&&lengthOf(value)>Number(limit)){
        skipped.push(field.type==='date'?label+' · '+(dateText(raw,0)||'날짜 확인 필요'):label+' · 글자 수 초과')
        return []
      }
      return [{label,value,checked:row.checked.includes(key)}]
    })
    if(!parts.length)return []
    const title=titles[row.kind]
    const text=parts.map(p=>p.label+'  '+p.value).join('\n')
    const keywords=[title,row.kind==='activity'?'대외활동':'',text].join(' ')
    return [{id:row.id,title,text,keywords,skipped,unchecked:parts.some(p=>!p.checked),
      contact:hasContact(text)}]
  })
}
export function matchesSnippet(keywords:string,query:string){
  const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s./-]/g,'')
  const haystack=normalize(keywords)
  return query.trim().split(/\s+/).every(term=>haystack.includes(normalize(term)))
}
export function appendSnippet(draft:string,text:string){
  return draft+(draft&&!draft.endsWith('\n')?'\n':'')+text
}

type Excerpt = {id:string;text:string}
// 선택 당시 미리 본 값과 같은 항목만 남긴다. 현재 지원의 순서로 조합한다.
export function selectedText(rows:Excerpt[], marked:Excerpt[]){
  const seen=new Map(marked.map(row=>[row.id,row.text]))
  return rows.filter(row=>seen.get(row.id)===row.text)
}
