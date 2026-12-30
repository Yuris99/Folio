import { useEffect, useRef, useState } from 'react'
import type { Workspace, CareerFact } from '../types'
import type { Mutation } from '../hooks/useFolio'
import { useCareer, type LeaveGuard } from '../career/useCareer'
import { Sources } from '../career/Sources'
import { Icon, type IconName } from '../components/Icon'
import { Modal } from '../components/Modal'
import { Bot, Companies, Editor, Confirm, Comparison, reviewFields, proposal, duplicate } from '../career/Dialogs'
import { dateText, fields, fmtLabels, groupOf, groups, emptyFields, recommend, lengthOf, ordered, chosen, publicRecord, type Plan, titles, type Entry, type Format, type Group, type Kind, type Saved } from '../career/model'
import { CareerFinder } from '../career/CareerFinder'
import '../career/career.css'

const icons:Record<Group,IconName>={basic:'user',school:'bookmark',work:'briefcase',project:'archive',activity:'calendar',award:'star',certificate:'link',essay:'message'}
const hints:Record<Group,string>={
 basic:'한글 성명, 영문 성명, 연락처',school:'학교, 전공, 학점',work:'회사, 직무, 교육 과정',
 project:'프로젝트명, 역할, 사용 기술',activity:'단체, 활동 기간, 역할',award:'상 이름, 등급, 수상일',
 certificate:'자격 번호, 취득일, 어학 점수',essay:'상황, 내가 한 일, 결과'
}
function createEntry(kind:Kind):Entry {
 return {kind,id:kind==='basic'?'profile':crypto.randomUUID(),values:{},checked:[]}
}
type Copy=(name:string,v:string)=>void
function Cell({row,f,fmt,copy,edit,limit}:{row:Entry; f:ReturnType<typeof fields>[number];fmt:Format;copy:Copy;edit:(key:string)=>void;limit:string}) {
 const v=row.values[f.key]||''
 const date=f.type==='date'&&v&&v!=='진행 중'
 const display=date?dateText(v,fmt):v
 const unknownDay=date&&!display
 const month=unknownDay?dateText(v,0):''
 const desc=['short','long'].includes(f.key)
 const excess=desc&&limit?lengthOf(v)-Number(limit):0
 const best=desc&&recommend(row,limit)===f.key&&excess<=0
 return <div className={'ci-cell'+(f.type==='long'?' ci-wide':'')+(best?' ci-best':'')} data-field={f.key}>
   <div className="ci-cell-title">{f.label}
     {v&&desc&&<span className={excess>0?'ci-red':''}>{lengthOf(v)}자{excess>0?' · '+excess+'자 초과':''}</span>}
     {best&&<b>추천</b>}
     {v&&!row.checked.includes(f.key)&&f.private!=='self'&&<small>확인 필요</small>}
   </div>
   {v?<div className="ci-line"><span className="ci-value">{unknownDay?month||v:display}</span>
     <button type="button" className="ci-copy" aria-label={f.label+' 복사'} disabled={!!unknownDay} onClick={()=>copy(f.label,display)}>복사</button>
   </div>:<button className="ci-missing" onClick={()=>edit(f.key)}>입력하기</button>}
   {date&&v.length===7&&!unknownDay&&<div className="ci-reason">월까지만 확인됨 · 일자 복사 불가</div>}
   {unknownDay&&<div className="ci-reason">{month?<>일자를 몰라 일까지 복사할 수 없어요. <button onClick={()=>copy(f.label,month)}>월만 복사</button></>:'수정에서 날짜를 확인해 주세요.'}</div>}
 </div>
}
function reviewReason(row:Entry){
 const remaining=fields(row.kind).filter(f=>row.values[f.key]&&f.private!=='self'&&!row.checked.includes(f.key))
 const personal=[...new Set(remaining.map(f=>f.private).filter(Boolean).map(v=>v==='contact'?'연락처':v==='address'?'주소':'병역'))].join('·')
 const original=row.unmapped&&!row.unmappedDone
 if(personal&&original)return '개인정보는 따로 확인하고 옮기지 못한 원문을 확인해 주세요.'
 if(personal)return '‘수정’을 눌러 '+personal+' 항목을 따로 확인해 주세요.'
 if(original)return '옮기지 못한 원문을 확인해 주세요.'
 if(remaining.length)return '아직 확인하지 않은 칸이 있어요.'
 return ''
}
function RecordFields({row,fmt,limit,copy,edit,done}:{row:Entry;done:()=>void;fmt:Format;limit:string;copy:Copy;edit:(key:string)=>void}) {
 const list=fields(row.kind)
 const [more,setMore]=useState(false)
 const recommended=recommend(row,limit)
 const core=list.filter(f=>!f.optional)
 const extra=list.filter(f=>f.optional&&row.values[f.key])
 const main=core.filter(f=>f.key!=='short'&&f.key!=='long')
 const descriptions=list.filter(f=>[ 'short','long' ].includes(f.key)&&(!f.optional||row.values[f.key]))
 const alongsideRole=extra.find(f=>(row.kind==='project'&&f.key==='team')||(row.kind==='work'&&f.key==='department'))
 if(alongsideRole)main.splice(3,0,alongsideRole)
 if(row.kind==='basic')main.push(...extra.filter(f=>['role','target','skills'].includes(f.key)))
 const rest=extra.filter(f=>!descriptions.includes(f)&&!main.includes(f))
 const alt=row.values[recommended==='short'?'long':'short']
 const overflow=limit?lengthOf(alt)-Number(limit):0
 const cell=(f:typeof list[number])=><Cell key={f.key} {...{row,f,fmt,copy,edit,limit}}/>
 return <>
   {row.unmapped&&!row.unmappedDone&&<details className="ci-extra ci-unmapped"><summary>옮기지 못한 값이 있어요</summary>
     <p>아래 원문을 보고 필요한 내용을 직접 입력해 주세요.</p><pre>{JSON.stringify(row.unmapped,null,2)}</pre>
     <button className="button small" onClick={done}>옮겨 적었어요</button></details>}
   <div className="ci-grid">{main.map(cell)}</div>
   {descriptions.length>0&&<div className="ci-texts">
    {descriptions.filter(f=>more||!recommended||f.key===recommended).map(cell)}
    {descriptions.length>1&&recommended&&<button className="ci-link" aria-expanded={more} onClick={()=>setMore(!more)}>{more?'다른 설명 접기':(recommended==='short'?'긴':'짧은')+' 설명도 보기'+(alt?' · '+lengthOf(alt)+'자'+(overflow>0?' ('+overflow+'자 초과)':''):' · 입력하기')}</button>}
   </div>}
   {rest.length>0&&<details className="ci-rest"><summary>추가 정보 {rest.length}칸</summary><div className="ci-grid">{rest.map(cell)}</div></details>}
 </>
}
const initialOpen:Group[]=['basic']
type Panel='bot'|'company'|'source'|'fallback'|null
type Props={workspace:Workspace;mutate:Mutation;owner:string;leaveGuard:LeaveGuard}
export function ProfilePage({workspace,mutate,owner,leaveGuard}:Props){
 const career=useCareer(owner,leaveGuard)
 if(!career.state||!career.snapshot)return <section className="card"><h1>내 커리어</h1>
   {career.error?<p role="alert">{career.error} <button className="button" onClick={()=>window.location.reload()}>다시 열기</button></p>:'기록을 불러오고 있어요.'}</section>
 return <Book {...{workspace,mutate,career,state:career.state,snapshot:career.snapshot}}/>
}
type Store=ReturnType<typeof useCareer>
function Book({workspace,mutate,career,state,snapshot}:Pick<Props,'workspace'|'mutate'>&{career:Store;state:Saved;snapshot:NonNullable<Store['snapshot']>}){
 const {persist,error,comparison,conflict}=career
 const [current,setCurrent]=useState('')
 const [notice,setNotice]=useState('')
 const [panel,setPanel]=useState<Panel>(null)
 const [editing,setEditing]=useState<{row:Entry;key?:string;fromList?:boolean;fact?:CareerFact}>()
 const [review,setReview]=useState<Entry[]>()
 const [skipped,setSkipped]=useState<string[]>([])
 const [firstName,setFirstName]=useState('')
 const starting=state.entries.length===0
 // 첫 입력 중 다른 종류를 먼저 저장해도 이름을 지우고 다시 쓸 수 있게 한다.
 const [writingName,setWritingName]=useState(false)
 const showName=starting||writingName&&!state.entries.some(row=>row.kind==='basic')
 const [only,setOnly]=useState(false)
 const [opened,setOpened]=useState(initialOpen)
 const [tools,setTools]=useState(false)
 const [fallback,setFallback]=useState('')
 const timer=useRef(0)
 useEffect(()=>()=>window.clearTimeout(timer.current),[])
 useEffect(()=>career.setEditing(!!editing||!!firstName.trim()||panel==='source'),[editing,firstName,panel,career.setEditing])
 const applications=workspace.applications.map(a=>{
   const job=workspace.jobs.find(j=>j.id===a.jobId)
   return {id:a.id,status:a.status,company:job?.company||'회사 확인 필요',role:job?.role||'직무 확인 필요'}
 })
 const plan=state.plans.find(p=>p.id===current)
 const blocked=!!plan&&snapshot.blockedPlans?.includes(plan.id)
 const archivedNotice='다른 창에서 보관한 지원이라 바꿀 수 없어요.'
 const options=plan||state
 const sequence=ordered(state,plan)
 const selected=plan?chosen(state,plan):[]
 const unlinked=snapshot.facts.filter(f=>!state.ignored?.includes(f.id)&&!state.entries.some(e=>e.factId===f.id))
 const waiting=unlinked.filter(f=>f.status==='review'&&!snapshot.represented?.includes(f.id))
 const previous=unlinked.filter(f=>f.status==='verified')
 const basic=state.entries.find(e=>e.kind==='basic')
 const visible=publicRecord(snapshot.facts)
 const pending=chosen(state).filter(visible).filter(r=>reviewFields(r).some(f=>!r.checked.includes(f.key)))
 const eligible=previous.filter(f=>f.title?.trim()&&f.title.trim()!=='확인 필요')
   .map(f=>proposal(f,workspace.careerSources)).filter(visible)
   .filter(r=>!state.none.includes(groupOf(r.kind).id))
 const reviewCount=pending.length+eligible.length
 function confirm(rows:Entry[],skip:string[]){
   const existing=new Set(state.entries.map(e=>e.id))
   const fresh=rows.filter(r=>!existing.has(r.id))
   const updates=new Map(rows.map(r=>[r.id,r.checked]))
   const entries=state.entries.map(e=>updates.has(e.id)?{...e,checked:updates.get(e.id)!}:e).concat(fresh)
   const plans=state.plans.map(p=>applications.some(a=>a.id===p.id)||p.id.startsWith('manual-')
     ?{...p,order:[...p.order,...fresh.map(r=>r.id)]}:p)
   setSkipped(skip)
   const next={...state,entries,plans,none:state.none.filter(id=>!fresh.some(r=>groupOf(r.kind).id===id))}
   persist(next,false,()=>setSkipped([]))
   setReview(undefined)
 }
 function remove(row:Entry){
   const omit=(ids:string[])=>ids.filter(id=>id!==row.id)
   const plans=state.plans.map(p=>({...p,ids:omit(p.ids),order:omit(p.order),omit:omit(p.omit),auto:p.auto&&omit(p.auto)}))
   const next={...state,entries:state.entries.filter(r=>r.id!==row.id),plans}
   if(row.factId&&!state.ignored?.includes(row.factId))next.ignored=[...(state.ignored||[]),row.factId]
   persist(next)
   setEditing(undefined)
   if(!next.entries.length){setCurrent('');setOnly(false);setOpened(initialOpen)}
 }
 function resolvePending(index:number,accept:boolean){
   const pending=[...(state.pending||[])]
   const [change]=pending.splice(index,1)
   const entries=state.entries.map(r=>r.kind!=='basic'||!accept?r:{
     ...r,values:{...r.values,[change.key]:change.value},checked:r.checked.filter(k=>k!==change.key)
   })
   persist({...state,entries,pending})
 }
 function original(row:Entry){
   if(row.factId)return snapshot.facts.find(f=>f.id===row.factId)
   if(!row.origin)return
   const [key,n]=row.origin.split(':')
   if(key==='stories')return snapshot.stories[Number(n)]
   const v=snapshot.profile[key as keyof typeof snapshot.profile]
   return Array.isArray(v)?v[Number(n)]:snapshot.profile
 }
 const grouped=groups.map(g=>{
    const all=sequence.filter(x=>g.kinds.includes(x.kind)), none=state.none.includes(g.id)
    const rows=only?all.filter(x=>selected.includes(x)):all
    const gaps=none?[]:rows.flatMap(row=>emptyFields(row).map(field=>({row,field})))
    return {...g,rows,none,gaps}
 }).filter(g=>!only||g.rows.length)
 const incomplete=grouped.filter(g=>g.gaps.length>0)
 const blanks=incomplete.reduce((n,g)=>n+g.gaps.length,0)
 function notify(msg:string) {
   setNotice(msg); window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>setNotice(''),2000)
 }
 function settings(change:Partial<Pick<Saved,'limit'|'format'>>){
   if(!plan)persist({...state,...change})
   else persist({...state,plans:state.plans.map(p=>p===plan?{...p,...change}:p)})
 }
 function focusGroup(id:Group){
   setOpened(old=>old.includes(id)?old:[...old,id])
   setTools(false)
   requestAnimationFrame(()=>document.getElementById('ci-'+id)?.scrollIntoView({block:'start'}))
 }
 function edit(kind:Kind){
   const existing=kind==='basic'&&state.entries.find(e=>e.kind==='basic')
   const row=existing||createEntry(kind)
   if(kind==='basic'&&!existing&&firstName.trim())row.values.name=firstName.trim()
   setEditing({row})
 }
 function save(entry:Entry){
   const fresh=!state.entries.some(x=>x.id===entry.id)
   if(fresh&&entry.kind==='basic'&&state.entries.some(x=>x.kind==='basic'))return false
   const row=fresh?{...entry,id:entry.kind==='basic'?'profile':entry.id==='profile'?crypto.randomUUID():entry.id}:entry
   const rows=state.entries.map(x=>x.id===row.id?row:x)
   if(!rows.some(x=>x.id===row.id))rows.push(row)
   const id=groupOf(row.kind).id
   const plans=fresh?state.plans.map(p=>applications.some(a=>a.id===p.id)||p.id.startsWith('manual-')?{...p,order:[...p.order,row.id]}:p):state.plans
   if(!persist({...state,entries:rows,plans,none:state.none.filter(g=>g!==id)}))return false
   setEditing(undefined);if(fresh)setOnly(false)
   if(row.kind==='basic'){setFirstName('');setWritingName(false)}
   if(!editing?.fromList)focusGroup(id)
   return true
 }
 async function copy(name:string,value:string){
   try{await navigator.clipboard.writeText(value);notify(name+' 복사 완료')}
   catch{setFallback(value);setPanel('fallback')}
 }
 function begin(id:string,name:string){
   if(!state.plans.some(p=>p.id===id)){
     const next={id,name,ids:[],order:state.entries.map(r=>r.id),omit:[],caps:{},format:state.format,limit:state.limit}
     persist({...state,plans:[...state.plans,next]})
   }
   setCurrent(id);setOnly(false);setPanel(null);setTools(false);setOpened([]);window.scrollTo(0,0)
 }
 function updatePlan(change:Partial<Plan>){
   persist({...state,plans:state.plans.map(p=>p===plan?{...p,...change}:p)})
 }
 function move(r:Entry,adjacent:Entry){
   const rows=[...sequence],i=rows.indexOf(r),j=rows.indexOf(adjacent)
   if(i<0||j<0)return
   ;[rows[i],rows[j]]=[rows[j],rows[i]]
   if(plan)updatePlan({order:rows.map(x=>x.id)})
   else persist({...state,entries:rows})
 }
 function pick(r:Entry,g:Group){
   if(!plan)return
   const ids=plan.ids.filter(id=>id!==r.id)
   const omit=plan.omit.filter(id=>id!==r.id)
   const auto=plan.auto?.filter(id=>id!==r.id)
   if(selected.includes(r))return updatePlan({ids,auto,omit:[...omit,r.id]})
   const cap=Number(plan.caps[g])
   const picked=selected.filter(x=>groupOf(x.kind).id===g)
   const order=sequence.map(x=>x.id)
   const last=picked.at(-1)
   if(cap&&last&&picked.length>=cap&&picked.every(x=>ids.includes(x.id))&&order.indexOf(r.id)>order.indexOf(last.id)){
     order.splice(order.indexOf(r.id),1)
     order.splice(order.indexOf(last.id),0,r.id)
   }
   updatePlan({ids:[...ids,r.id],auto,omit,order})
 }
 function changeCap(g:Group,n:string){
   if(!plan||!/^\d{0,6}$/.test(n))return
   const same=new Set(sequence.filter(r=>groupOf(r.kind).id===g).map(r=>r.id))
   // Keep a cleared limit's choices visible without pinning them on the next limit.
   const auto=(plan.auto||[]).filter(id=>!same.has(id))
   if(!n&&!plan.ids.some(id=>same.has(id)))auto.push(...selected.filter(x=>same.has(x.id)).map(x=>x.id))
   updatePlan({caps:{...plan.caps,[g]:n},auto})
 }
 const close=()=>setPanel(null)
 const jump=(id:Group)=>setOpened(opened.includes(id)?opened.filter(k=>k!==id):[...opened,id])
 const emptyGroup=(id:Group,none:boolean)=>{
   const next=none?state.none.filter(n=>n!==id):[...state.none,id]
   if(persist({...state,none:next})){
     if(!none)setOpened(opened.filter(n=>n!==id))
     notify(none?'다시 표시했어요.':'기록은 남기고 빈칸과 봇 응답에서 뺐어요.')
   }
 }
 const reviewAction=!plan&&reviewCount>0&&<div className="ci-line ci-migration">
     <p>확인할 기록 {reviewCount}건 · 내용을 확인하면 봇이 다시 읽어요.</p>
     <button className="button small" disabled={career.dirty||career.busy} onClick={()=>setReview([...pending,...eligible])}>내용 보고 한 번에 확인</button>
   </div>
 const botButton=<button className="button ci-bot-button" disabled={career.dirty||career.busy} onClick={()=>setPanel('bot')}><Icon name="sliders" size={16}/>봇에게 보일 정보</button>
 const templates=!plan&&<div className="ci-templates" role="group" aria-label="이력서 항목 바로 입력">
     <button type="button" className="button small" onClick={()=>edit('basic')}><Icon name="user" size={16}/>이력서 기본정보</button>
     <button type="button" className="button small" onClick={()=>edit('activity')}><Icon name="plus" size={15}/>대외활동</button>
     <button type="button" className="button small" onClick={()=>edit('award')}><Icon name="plus" size={15}/>수상</button>
   </div>
 return <div className={starting?'ci ci-starting':'ci'}>
   <div className="page-head ci-head"><div>
     <div className="ci-line"><h1>내 커리어</h1>
       <small role="status" className="ci-sync">{error?'저장 확인 필요':career.dirty||career.busy?'저장 중…':'서버와 동기화됨'}</small></div>
     <p>{starting?'원하는 양식부터 골라 아는 칸만 채워 보세요.':'지원서에 필요한 칸을 바로 복사하세요.'}</p>
   </div><div className="ci-actions">
     {starting?<button className="button" onClick={()=>setPanel('source')}><Icon name="archive" size={16}/>이전 자료와 원문</button>:<>
     {botButton}
     <button className="button primary" onClick={()=>setPanel('company')}><Icon name="briefcase" size={17}/>{plan?'회사 바꾸기':'회사별로 고르기'}</button>
     </>}
   </div></div>
   {templates}
   {!starting&&(!plan||only)&&<div style={{marginBottom:14}}>
     <CareerFinder key={plan?.id||'all'} book={state} facts={snapshot.facts} plan={plan} copy={copy}/>
   </div>}
   {reviewAction}
   {!blocked&&!!snapshot.blockedPlans?.length&&<p role="alert" className="ci-raw">{archivedNotice} 다른 기록은 그대로 저장했어요.</p>}
   {snapshot.legacyChanged&&<p className="ci-raw">이전 버전에서 바뀐 자료가 있어요. 추가되거나 달라진 내용은 확인이 필요한 후보로 옮겼어요. 기존 기록은 그대로 남아요.</p>}
   {!plan&&state.pending?.map((item,i)=><section className="card ci-review" key={i}>
     <b>{fields('basic').find(f=>f.key===item.key)?.label} · 다른 값이 있어요</b>
     <p>현재 값　{basic?.values[item.key]||'빈칸'}</p><p>새 후보　{item.value}</p>
     <div className="ci-actions"><button className="button small" disabled={!basic} onClick={()=>resolvePending(i,true)}>후보로 바꾸기</button>
     <button className="button small" onClick={()=>resolvePending(i,false)}>안 쓸래요</button></div>
   </section>)}
   {error&&<div role="alert" className="card ci-problem">
      <strong>{error}</strong><p>이 창에 초안이 남아 있어요. 저장하기 전에는 창을 닫지 마세요. 민감한 정보 허용은 다시 확인해 주세요.</p>
      {comparison&&conflict?<><details><summary>내 초안과 서버 기록 비교 · 겹친 항목 {comparison.conflicts.length}개</summary>
       <div className="ci-grid"><Comparison title="내 초안" book={state} other={conflict.book}/><Comparison title="서버 기록" book={conflict.book} other={state}/></div>
      </details>
      <div className="ci-actions">
        <button className="button small" onClick={()=>career.resolve(false)}>초안 버리고 최신 기록 열기</button>
        <button className="button primary small" onClick={()=>career.resolve(true)}>{comparison.conflicts.length?'겹친 기록은 내 초안으로 저장':'두 창의 변경 함께 저장'}</button>
      </div></>:<div className="ci-actions"><button className="button small" onClick={()=>void career.compare()}>최신 기록 확인</button><button className="button small" onClick={career.retry}>다시 저장</button></div>}
   </div>}
   {!plan&&[waiting,previous].map((items,i)=>items.length>0&&<details key={i} className="card ci-review">
     <summary>{i?'이전 검토함에서 옮길 기록':'확인할 제안'} {items.length}건</summary>
     {items.map(f=><div key={f.id} className="ci-document">
       <b>{f.title}</b><p>{[f.organization,f.period,f.description].filter(Boolean).join(' · ')}</p>
       {duplicate(state.entries,{kind:'work',id:'',values:{name:f.title},checked:[]})&&<small>같은 이름의 기록이 이미 있어요.</small>}
       {f.sensitive?<small>나만 보기 · 민감한 기록은 봇과 공유하지 않습니다.</small>:
        <button className="button small" onClick={()=>setEditing({row:proposal(f,workspace.careerSources),fact:f})}>종류와 내용 확인</button>}
       <button className="button small" onClick={()=>persist({...state,ignored:[...(state.ignored||[]),f.id]})}>안 쓸래요</button>
     </div>)}
   </details>)}
   {plan&&<section className="ci-picking">
     <div><strong>{applications.some(a=>a.id===plan.id)?applications.filter(a=>a.id===plan.id).map(a=>[a.company,a.role].join(' · ')):plan.name}</strong>
       <p role={blocked?'alert':undefined}>{blocked?archivedNotice:only?selected.length+'건을 모았어요. 필요한 칸을 복사하세요.':'이 지원에서만 순서가 바뀌어요. 직접 고른 기록을 먼저 넣고, 뺀 기록은 건너뛰어요.'}</p></div>
     <div className="ci-actions"><button className="button primary" onClick={()=>{setOnly(!only);if(!only)setOpened(groups.map(g=>g.id))}}>{only?'전체에서 고르기':'고른 것만 보기 · '+selected.length+'건'}</button>
     <button className="button" onClick={()=>{setCurrent('');setOnly(false);setOpened(initialOpen)}}>고르기 종료</button></div>
   </section>}
   <div className="ci-layout">
    {!starting&&<aside className={'ci-side'+(tools?' ci-show':'')}>
     <button className="ci-tool-toggle" aria-expanded={tools} onClick={()=>setTools(!tools)}><Icon name="sliders" size={17}/><b>복사 설정과 도구</b>
       {reviewAction&&<span className="ci-review-count">확인할 기록 {reviewCount}건</span>}
       <span className="ci-format-label">{fmtLabels[options.format]} · {options.limit?options.limit+'자':'제한 없음'}</span><i className="ci-arrow"/></button>
     <div className="ci-tools">
      <div className="ci-folded-actions">{reviewAction}{templates}{botButton}</div>
      <section className="card">
       <h2>복사 설정</h2>
       <div className="ci-setting">날짜 형식</div>
       <div className="ci-formats" role="group" aria-label="날짜 형식">{fmtLabels.map((label,i)=><button key={label} aria-pressed={options.format===i} onClick={()=>settings({format:i as Format})}>{label}</button>)}</div>
       <label className="ci-limit">설명 글자 수 <span><input aria-label="설명 글자 수" inputMode="numeric" placeholder="제한 없음" value={options.limit} onChange={ev=>{const n=ev.target.value;if(/^\d{0,6}$/.test(n))settings({limit:n})}}/>자</span></label>
       <p className="ci-note">공백을 포함해 한도 안에서 가장 긴 설명을 추천해요. 원문은 자르지 않아요.</p>
      </section>
      {grouped.some(g=>g.rows.length&&!g.none)&&(blanks>0?<section className="card ci-checklist">
       <div className="ci-line"><h2>{only?'고른 기록의 빈칸':'항목별 빈칸'}</h2><strong>{blanks}칸</strong></div>
       {incomplete.map(g=>{
         const {row,field}=g.gaps[0]
         return <button key={g.id} onClick={()=>setEditing({row,key:field.key,fromList:true})}>
           <span>{g.title}</span><small>{field.label}{g.gaps.length>1?' 외':''}</small>
           <b className="ci-amber">{g.gaps.length}칸</b><i className="ci-arrow"/>
         </button>
       })}
       <p className="ci-note">작성한 기록에서 자주 쓰는 칸만 세요. 항목을 누르면 바로 채울 수 있어요.</p>
      </section>:<p className="card ci-complete">{only?'고른':'입력한'} 기록에 빈칸이 없어요.</p>)}
      {<button className="ci-source" onClick={()=>setPanel('source')}><Icon name="archive" size={16}/>이전 자료와 원문 보기</button>}
     </div>
    </aside>}
    <div className="ci-main">
     {!grouped.length&&<div className="card ci-empty">아직 고른 기록이 없어요.<button className="button" onClick={()=>setOnly(false)}>전체에서 고르기</button></div>}
     {grouped.map(g=>{
       const open=opened.includes(g.id)
       const first=g.rows[0]
       const summary=first&&[first.values.org,first.values.name].filter(Boolean).join(' · ')
       return <section key={g.id} id={'ci-'+g.id} className={'card ci-group'+(open?' ci-open':'')}>
        <div className="ci-group-top">
          <button className="ci-group-label" aria-expanded={open} onClick={()=>jump(g.id)}>
            <span className="ci-symbol"><Icon name={icons[g.id]} size={18}/></span>
            <b>{g.title}</b>
            {g.none?<small className="ci-count">없음</small>:<>{g.gaps.length>0&&<small className="ci-count ci-amber">빈칸 {g.gaps.length}개</small>}
            {!open&&!plan&&<span className="ci-preview">{summary||(!g.rows.length?hints[g.id]:'이름 확인 필요')}{g.rows.length>1?' 외 '+(g.rows.length-1)+'건':''}</span>}</>}
            <i className="ci-arrow"/>
          </button>
          {!only&&!g.none&&(g.id!=='basic'||(!first&&!showName))&&<button className="ci-add" aria-label={g.title+' 추가'} onClick={()=>edit(g.kinds[0])}><Icon name="plus" size={16}/>추가</button>}
        </div>
        {g.none&&open&&<div className="ci-empty">빈칸과 봇 미리보기에서 제외했어요. 기록 {g.rows.length}건은 그대로 남아 있어요.<button className="button small" onClick={()=>emptyGroup(g.id,true)}>다시 표시</button></div>}
        {showName&&g.id==='basic'&&!plan&&open&&<form className="ci-first" onSubmit={event=>{
          event.preventDefault()
          const name=firstName.trim()
          if(name)save({...createEntry('basic'),values:{name}})
        }}>
         <label htmlFor="ci-first-name">한글 성명</label>
         <div className="ci-line"><input id="ci-first-name" placeholder="이름 입력" autoComplete="off" value={firstName} onChange={e=>{setWritingName(true);setFirstName(e.target.value)}}/>
         <button type="submit" className="button primary" disabled={!firstName.trim()}>저장</button></div>
        </form>}
        {!g.none&&open&&!first&&!(showName&&g.id==='basic')&&<p className="ci-empty">{hints[g.id]}</p>}
        {!g.none&&first&&!only&&(plan||(open&&g.rows.length>1))&&<div className="ci-priority">
          <b>먼저 넣을 순서</b>
          {plan&&<label>{g.title} 최대 <input aria-label={g.title+' 개수 제한'} inputMode="numeric" placeholder="제한 없음" value={plan.caps[g.id]??''} onChange={e=>changeCap(g.id,e.target.value)}/>개</label>}
        </div>}
        {!g.none&&(open||plan)&&g.rows.map((r,i)=>{
         const title=r.values.name||r.values.org||titles[r.kind]
         const reason=open&&!plan?reviewReason(r):''
         const included=selected.includes(r)
         const capped=!!plan?.caps[g.id]
         return <article key={r.id} className={'ci-record'+(plan&&!included?' ci-skip':'')}>
          <div className="ci-rec-head">
            {(g.rows.length>1||plan)&&<span className="ci-rank" aria-label={i+1+'순위'}>{i+1}</span>}
            {plan&&!only?<label className="ci-check"><input type="checkbox" aria-label={title+' 선택'} disabled={capped&&Number(plan.caps[g.id])===0} checked={included} onChange={()=>pick(r,g.id)}/>{title}</label>:
             <span className="ci-rec-name">{g.id!=='basic'&&title}</span>}
            {plan&&!only&&<small className="ci-picked">{included?'넣음':'이번에 안 넣음'}</small>}
            {open&&!plan&&<span className={'ci-flag '+(reason?'ci-amber':'')}>{r.private?'나만 보기':reason?'확인 필요':r.checked.length?'확인함':''}</span>}
            {!only&&g.rows.length>1&&<div className="ci-moves">
             <button aria-label={title+' 위로'} aria-disabled={!i} onClick={()=>{if(i)move(r,g.rows[i-1])}}><i className="ci-arrow"/>위로</button>
             <button aria-label={title+' 아래로'} aria-disabled={i===g.rows.length-1} onClick={()=>{if(i<g.rows.length-1)move(r,g.rows[i+1])}}><i className="ci-arrow"/>아래로</button>
            </div>}
            {open&&<button className="ci-edit" aria-label={title+' 수정'} onClick={()=>setEditing({row:r})}><Icon name="edit" size={14}/>수정</button>}
          </div>
          {reason&&!r.private&&<p className="ci-fine">{reason}</p>}
          {open&&<RecordFields row={r} done={()=>persist({...state,entries:state.entries.map(x=>x===r?{...r,unmappedDone:true}:x)})} fmt={options.format} limit={options.limit} copy={copy} edit={key=>setEditing({row:r,key})}/>}
        </article>})}
        {!g.none&&g.id!=='basic'&&open&&!plan&&<div className="ci-other">
         <button className="button small ci-none" title="기록을 보존하고 빈칸과 봇 응답에서 제외" onClick={()=>emptyGroup(g.id,false)}>이 항목은 없어요</button>
         {g.kinds.length>1&&<button className="ci-link" onClick={()=>edit(g.kinds[1])}>+ {titles[g.kinds[1]]} 추가</button>}
        </div>}
       </section>
     })}
    </div>
   </div>
   {review&&<Confirm entries={state.entries} rows={review} facts={snapshot.facts} initialSkip={skipped} save={confirm} dismiss={ids=>{setSkipped(ids);setReview(undefined)}}/>}
   {editing&&<Editor entries={state.entries} remove={()=>remove(editing.row)} initial={editing.row} sources={workspace.careerSources} fact={editing.fact} raw={editing.fact?undefined:original(editing.row)}
     focusKey={editing.key} hasBasic={state.entries.some(x=>x.kind==='basic')} fresh={!state.entries.some(e=>e.id===editing.row.id)} close={()=>setEditing(undefined)} save={save}/>}
   {panel==='bot'&&<Bot state={state} plan={plan} snapshot={snapshot} save={(grants,grantFor)=>{persist({...state,grants,grantFor},true);close()}} close={close}/>}
   {panel==='company'&&<Companies state={state} applications={applications} begin={begin} close={close}/>}
   {panel==='source'&&<Sources locked={career.busy||career.dirty} refresh={career.refreshSources} {...{workspace,mutate,snapshot,close}}/>}
   {panel==='fallback'&&<Modal title="직접 복사해 주세요" kicker="클립보드를 사용할 수 없어요" compact onClose={close}><textarea aria-label="복사할 내용" readOnly onFocus={ev=>ev.target.select()} value={fallback}/></Modal>}
   {notice&&!editing&&!panel&&!review&&<div className="toast show" role="status">{notice}</div>}
 </div>
}
