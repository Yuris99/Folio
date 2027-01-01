import { useEffect, useState, type FormEvent } from 'react'
import { Modal } from '../components/Modal'
import { publish, fmtLabels, chosen, fields, grants, groups, lengthOf, titles, inputDate, validDate, hasContact, type Plan, type Target, type Entry, type Grant, type Kind, type Saved, type Snapshot } from './model'

import type { CareerSource, CareerFact } from '../types'

type Close = { close:()=>void }
export function Editor({initial,save,close,fresh,hasBasic,focusKey,sources,fact,raw,remove,entries}:{entries:Entry[];remove:()=>void;sources:CareerSource[];fact?:CareerFact;raw?:unknown;initial:Entry;focusKey?:string;hasBasic:boolean;save:(e:Entry)=>boolean;fresh:boolean}&Close) {
  const [deleting,setDeleting]=useState(false)
  const [kind,setKind]=useState(initial.kind)
  const [drafts,setDrafts]=useState<Partial<Record<Kind,Entry>>>({[initial.kind]:initial})
  const [error,setError]=useState('')
  const e:Entry=drafts[kind]||{...initial,kind,values:fact?{name:fact.title,...(kind==='essay'?{}:{org:fact.organization||'',long:fact.description||''})}: {},checked:[]}
  function cancel(){
    const dirty=Object.entries(drafts).some(([k,draft])=>k!==initial.kind||JSON.stringify(initial)!==JSON.stringify(draft))
    if(!dirty||window.confirm('수정한 내용을 버리고 닫을까요?'))close()
  }
  const values=e.values
  const list=fields(kind)
  const resumeFields=['role','target','skills','link','summary']
  const primary=list.filter(f=>!f.optional||(kind==='basic'&&resumeFields.includes(f.key)))
  const update=(row:Entry)=>{setDrafts({...drafts,[kind]:row});setError('')}
  const change=(key:string,value:string)=>update({...e,values:{...values,[key]:value},checked:e.checked.filter(x=>x!==key)})
  const [lastEnd,setLastEnd]=useState<Partial<Record<Kind,string>>>({})
  const relevant=reviewFields(e)
  const checked=relevant.length>0&&relevant.every(f=>e.checked.includes(f.key))
  const [extra,setExtra]=useState(false)
  function revealField(key:string){
    // 오류 안내와 접혀 있던 칸까지 그린 뒤 하단 고정 단추 위로 이동한다.
    return requestAnimationFrame(()=>{
      const field=document.getElementById('info-field-'+key)
      field?.focus({preventScroll:true})
      field?.scrollIntoView({block:'center'})
    })
  }
  useEffect(()=>{
    if(!focusKey)return
    const frame=revealField(focusKey)
    return ()=>cancelAnimationFrame(frame)
  },[focusKey])
  function submit(event:FormEvent){
    event.preventDefault()
    const values={...e.values}
    for(const f of list){
      if(f.type==='date'&&values[f.key]&&values[f.key]!==initial.values[f.key])values[f.key]=inputDate(values[f.key])
    }
    if(!list.some(f=>values[f.key]?.trim()&&f.key!=='proof'&&values[f.key]!=='진행 중'))return setError('아는 칸을 하나 이상 채워 주세요.')
    for(const f of list){
      const v=values[f.key]
      if(f.type==='date'&&v&&!validDate(v)&&!(f.key==='end'&&v==='진행 중'&&!f.optional)){
        if(f.optional)setExtra(true)
        revealField(f.key)
        return setError(f.label+'을 확인해 주세요. 연도는 1900~2100년, 날짜는 202603 또는 20260301처럼 적어 주세요.')
      }
    }
    if(values.start&&values.end&&values.end!=='진행 중'){
      const precision=Math.min(values.start.length,values.end.length)
      if(values.start.slice(0,precision)>values.end.slice(0,precision)){
        if(list.some(f=>f.key==='end'&&f.optional))setExtra(true)
        revealField('end')
        return setError('종료일이 시작일보다 빠릅니다. 날짜를 확인해 주세요.')
      }
    }
    if(!save({...e,values:Object.fromEntries(Object.entries(values).filter(([,v])=>v.trim().length))}))setError('저장할 수 없습니다. 최신 목록을 확인하세요.')
  }
  function field(f:ReturnType<typeof fields>[number]){
    const v=values[f.key]||'', id='info-field-'+f.key
    const canCheck=!!v.trim()&&v.trim()!=='확인 필요'
    const progress=f.key==='end'&&!f.optional
    const long=f.type==='long'
    const month=f.type==='date'&&/^\d{6}$/.test(v.trim())?inputDate(v):''
    const invalidMonth=!!month&&!validDate(month)
    return <div key={f.key} className={'ci-input'+(long?' ci-wide':'')}>
      <div className="ci-line"><label htmlFor={id}>{f.label}{long&&v&&<small> · {lengthOf(v)}자</small>}</label>
        {f.private==='self'?<small>나만 보기</small>:<label className="ci-check"><input type="checkbox" disabled={!canCheck} aria-label={f.label+' 확인함'} checked={canCheck&&e.checked.includes(f.key)} onChange={ev=>update({...e,checked:ev.target.checked?[...e.checked,f.key]:e.checked.filter(k=>k!==f.key)})}/>{canCheck?'확인함':f.optional?'선택':'입력하기'}</label>}
      </div>
      {long?<textarea id={id} rows={2} value={v} onChange={ev=>change(f.key,ev.target.value)}/>
       :f.type==='proof'?<select id={id} value={v} onChange={ev=>change(f.key,ev.target.value)}><option value="">확인 필요</option><option>있음</option><option>없음</option></select>
       :<input autoComplete="off" id={id} value={v} inputMode={f.type==='date'?'numeric':undefined}
         aria-invalid={invalidMonth||undefined} aria-describedby={month?id+'-month':undefined}
         placeholder={f.type==='date'?'202403 또는 20240301':''} disabled={progress&&v==='진행 중'} onChange={ev=>change(f.key,ev.target.value)}/>}
      {month&&<small id={id+'-month'} role="status" className="ci-month">
        {invalidMonth?'연도 네 자리(1900~2100)와 월을 확인해 주세요.':
          month.slice(0,4)+'년 '+Number(month.slice(5))+'월로 읽었어요.'} 일까지 쓰려면 20260301처럼 여덟 자리를 적어 주세요.
      </small>}
      {progress&&<label className="ci-check ci-progress"><input type="checkbox" checked={v==='진행 중'} onChange={ev=>{if(ev.target.checked)setLastEnd({...lastEnd,[kind]:v});change(f.key,ev.target.checked?'진행 중':lastEnd[kind]||'')}}/>진행 중</label>}
    </div>
  }
  if(deleting)return <Modal key="remove" compact kicker={titles[kind]} title="이 기록을 지울까요?" onClose={()=>setDeleting(false)}>
    <div className="ci-form"><strong>{initial.values.name||initial.values.org||titles[kind]}</strong>
      <p>내 정보와 모든 회사의 선택 목록에서 빠져요. {initial.origin||initial.factId?'연결된 원본 파일과 이전 자료는 남아요.':'지우면 되돌릴 수 없어요. 연결된 원본 파일은 남아요.'}</p>
      <div className="ci-foot"><button type="button" className="button" onClick={()=>setDeleting(false)}>취소</button>
        <button type="button" className="button ci-danger" onClick={remove}>모든 목록에서 지우기</button></div>
    </div>
  </Modal>
  return <Modal kicker="내 정보" title={fresh?'기록 추가':titles[kind]+' 수정'} onClose={cancel}>
    <form className="ci-form" onSubmit={submit}>
      {fresh&&<label className="ci-category">종류<select value={kind} onChange={ev=>{
        if(JSON.stringify(drafts[kind])!==JSON.stringify(kind===initial.kind?initial:undefined)&&
           !window.confirm('종류를 바꾸면 마지막에 선택한 종류의 내용만 저장돼요. 바꿀까요?'))return
        setKind(ev.target.value as Kind);setError('');setExtra(false)
      }}>{groups.flatMap(g=>g.kinds).filter(k=>(!hasBasic&&!fact)||k!=='basic').map(k=><option key={k} value={k}>{titles[k]}</option>)}</select></label>}
      {fresh&&duplicate(entries,e)&&<p role="status" className="ci-raw">같은 이름의 기록이 이미 있어요. 새로 추가하기 전에 확인해 주세요.</p>}
      {fact&&<div className="ci-raw"><b>이전 기록 원문 · 확인 필요</b><p>{[fact.period,fact.description,fact.achievements,fact.skills?.join(', ')].filter(Boolean).join('\n')}</p></div>}
      {raw!=null&&<details className="ci-extra"><summary>옮기기 전 원문 보기</summary><pre>{JSON.stringify(raw,null,2)}</pre></details>}
      <p>{kind==='basic'?'이력서에 쓸 소개와 직무를 적어 두세요. 학력과 경력은 항목별로 추가할 수 있어요.':
        kind==='essay'?'상황과 내 행동, 그 결과를 나눠서 적어 보세요.':
        '아는 칸만 채우세요. 날짜는 202403 또는 20240301처럼 숫자만 적어도 돼요.'}</p>
      <div className="ci-fields">{primary.map(field)}</div>
      <details className="ci-extra" open={extra} onToggle={ev=>setExtra(ev.currentTarget.open)}>
        <summary>{kind==='basic'?'주소·병역 등 추가 정보':'추가 정보와 증빙'} <small>선택</small></summary>
        <div className="ci-fields">{list.filter(f=>!primary.includes(f)).map(field)}</div>
      </details>
      {!!sources.length&&<details className="ci-extra"><summary>근거 자료 연결 · {e.sourceIds?.length||0}건</summary>
        {sources.map(src=><label className="ci-check" key={src.id}><input type="checkbox" checked={!!e.sourceIds?.includes(src.id)} onChange={event=>{
          const ids=e.sourceIds||[]
          update({...e,sourceIds:event.target.checked?[...ids,src.id]:ids.filter(id=>id!==src.id)})
        }}/>{src.name}</label>)}
      </details>}
      <ContactNotice row={e}/>
      <label className="ci-check ci-confirm"><input type="checkbox" disabled={!relevant.length} checked={checked} onChange={ev=>update({...e,checked:[...e.checked.filter(k=>!relevant.some(f=>f.key===k)),...(ev.target.checked?relevant.map(f=>f.key):[])]})}/>공개 가능한 칸 모두 확인함</label>
      <p className="ci-fine">연락처·주소·병역은 각각 확인하고 따로 허용해야 해요. 나만 보는 칸은 제외돼요.</p>
      <div className="ci-foot">{!fresh&&<button className="button ci-danger" type="button" onClick={()=>setDeleting(true)}>기록 지우기</button>}{error&&<strong role="alert">{error}</strong>}<button type="button" className="button" onClick={cancel}>취소</button><button type="submit" className="button primary">저장</button></div>
    </form>
  </Modal>
}

export function Bot({state,plan,snapshot,close,save}:{state:Saved;plan?:Plan;snapshot:Snapshot;save:(allow:Grant[],scope?:Saved['grantFor'])=>void}&Close) {
  const active=state.until>Date.now()?state.grantFor:undefined
  const applicationId=plan?.id||''
  const same=active?.applicationId===applicationId
  const [keyId,setKeyId]=useState(same?active.keyId:snapshot.keys.length===1?snapshot.keys[0].id:'')
  const [allow,setAllow]=useState<Grant[]>(same?state.grants:[])
  const [requested,setRequested]=useState(false)
  const payload=publish(state,plan,requested?allow:[],snapshot.facts)
  const activeKey=snapshot.keys.find(k=>k.id===active?.keyId)
  const activePlan=state.plans.find(p=>p.id===active?.applicationId)
  const manual=plan?.id.startsWith('manual-')
  return <Modal kicker="내 정보" title="봇에게 보일 정보" onClose={close}>
    <div className="ci-form">
      <p>사람이 확인한 칸만 보내요. {plan?'지금은 이 지원에 넣을 기록만 미리 봐요.':''} 선택한 순서를 따르고 미확인 기록은 건너뛰어요.</p>
      <fieldset className="ci-private"><legend>민감한 정보 · 한 연결 키에 1시간 허용</legend>
        <p>{active&&activeKey?'현재 허용 중 · '+activeKey.name+' · '+(activePlan?.name||'지원 미지정')+' · '+state.grants.map(g=>grants[g]).join(', ')+' ('+new Date(state.until).toLocaleTimeString('ko-KR')+'까지)':'현재 허용한 정보가 없어요.'}</p>
        {manual?<p>직접 적은 목록은 봇에게 보낼 수 없어요. 지원 관리에 등록한 지원을 선택해 주세요.</p>:
          !snapshot.keys.length?<p>AI 연결에서 키를 만든 뒤 허용할 수 있어요.</p>:
          <label>연결 키<select aria-label="연결 키" value={keyId} onChange={ev=>{setKeyId(ev.target.value);setAllow([])}}>
            <option value="">키 선택</option>{snapshot.keys.map(k=><option key={k.id} value={k.id}>{k.name} · {k.id.slice(-6)}</option>)}
          </select></label>}
        {(Object.keys(grants) as Grant[]).map(key=><label className="ci-check" key={key}><input type="checkbox" checked={allow.includes(key)} onChange={ev=>setAllow(ev.target.checked?[...allow,key]:allow.filter(k=>k!==key))}/>{grants[key]}</label>)}
        <label className="ci-check"><input type="checkbox" checked={requested} onChange={ev=>setRequested(ev.target.checked)}/>봇이 허용된 칸도 요청할 때의 미리보기</label>
        <p>{plan?'이 지원을 지정한 요청':'지원을 지정하지 않은 요청'}에서만 봇이 따로 요청해야 보여요. 새로 허용하면 이전 허용은 끝나요.</p>
        <div className="ci-actions"><button className="button small" onClick={()=>save([])}>모두 해제</button>
        <button className="button small primary" disabled={!allow.length||manual||!snapshot.keys.some(k=>k.id===keyId)} onClick={()=>save(allow,{keyId,applicationId})}>선택한 정보 1시간 허용</button></div>
      </fieldset>
      <h3>확인한 기록 {payload.records.length}건</h3>
      {!payload.records.length&&<p>아직 보여 줄 칸이 없습니다.</p>}
      {payload.records.map(row=><details key={row.id} className="ci-extra">
        <summary>{titles[row.kind]} {row.priority}순위 · {row.fields.name||titles[row.kind]} <small>{Object.keys(row.fields).length}칸</small></summary>
        {fields(row.kind).filter(f=>row.fields[f.key]).map(f=><p key={f.key}><b>{f.label}</b>　{row.fields[f.key]}</p>)}
      </details>)}
      <details className="ci-extra"><summary>봇이 읽는 형식 보기</summary><pre>{JSON.stringify(payload,null,2)}</pre></details>
    </div>
  </Modal>
}

export function Companies({state,applications,begin,close}:{
  state:Saved; applications:Target[]; begin:(id:string,name:string)=>void
}&Close) {
 const [name,setName]=useState('')
 const previous=state.plans.filter(p=>p.id.startsWith('manual-'))
 function choice(id:string,label:string,status?:string){
   const plan=state.plans.find(p=>p.id===id)
   const count=plan?chosen(state,plan).length:0
   return <button type="button" className="ci-plan" key={id} onClick={()=>begin(id,label)}>
     <div><b>{label}</b>{status&&<small>{status}</small>}</div>
     <span>{count?count+'건 선택됨':'고르기'}<i className="ci-arrow"/></span>
   </button>
 }
 return <Modal kicker="지원서에 쓸 기록" title="회사별로 고르기" compact onClose={close}>
  <div className="ci-form ci-companies">
    {applications.length>0&&<>
      <p>지원 관리에 있는 지원을 고르세요. 지원마다 쓸 기록과 복사 설정을 따로 기억해요.</p>
      {applications.map(a=>choice(a.id,a.company+' · '+a.role,a.status))}
    </>}
    {previous.length>0&&<><h3>직접 적은 지원</h3>{previous.map(p=>choice(p.id,p.name))}</>}
    <form onSubmit={ev=>{
      ev.preventDefault()
      const label=name.trim()
      if(label)begin(previous.find(p=>p.name===label)?.id||'manual-'+crypto.randomUUID(),label)
    }}>
      <p>목록에 없는 회사나 직무는 직접 적어 주세요.</p>
      <label className="ci-category">회사명 또는 지원 이름<input value={name} maxLength={60} placeholder="예) 모눈별 공방 · 디자인" onChange={ev=>setName(ev.target.value)}/></label>
      <div className="ci-foot"><button type="button" className="button" onClick={close}>취소</button><button className="button primary" disabled={!name.trim()}>고르기 시작</button></div>
    </form>
  </div>
 </Modal>
}

export function duplicate(entries:Entry[],row:Entry){
  const key=(s?:string)=>s?.trim().replace(/\s+/g,' ').toLowerCase()
  const title=key(row.values.name||row.values.org)
  return !!title&&entries.some(e=>e.id!==row.id&&(key(e.values.name)===title||key(e.values.org)===title))
}

// 이전 검토함의 기간은 자유 입력이다. 어느 쪽 날짜인지 모르는 단일 값은 추측하지 않는다.
function periodRange(period:string){
  function date(s:string){
    const text=s.trim()
    const m=/^(\d{4})(년)\s*(\d{1,2})월(?:\s*(\d{1,2})일)?$/.exec(text)||
      /^(\d{4})([/-])(\d{1,2})(?:\2(\d{1,2}))?$/.exec(text)||
      /^(\d{4})(\.)\s*(\d{1,2})(?:\.\s*(\d{1,2}))?\.?$/.exec(text)
    // 2080-1, 2080/1처럼 학기일 수 있는 표기는 월로 추측하지 않는다.
    if(!m||('-/'.includes(m[2])&&m[3].length===1&&!m[4]))return
    const value=m[1]+'-'+m[3].padStart(2,'0')+(m[4]?'-'+m[4].padStart(2,'0'):'')
    return validDate(value)?value:undefined
  }
  const parts=period.split(/[~～–—]|\s+-\s+|-(?=\d{4}[./-])/)
  if(parts.length!==2)return
  const start=date(parts[0])
  const end=/^(현재|재직\s*중|진행\s*중)$/.test(parts[1].trim())?'진행 중':date(parts[1])
  if(!start||!end)return
  const precision=Math.min(start.length,end.length)
  if(end==='진행 중'||start.slice(0,precision)<=end.slice(0,precision))return {start,end}
}

export function proposal(f:CareerFact,sources:CareerSource[]):Entry{
  const kind:Kind=f.category==='education'?'school':f.category==='project'?'project':f.category==='activity'?'activity':
    f.category==='certification'?'certificate':f.category==='language'?'language':'work'
  const values:Entry['values']={name:f.title,org:f.organization||'',long:f.description||''}
  if(f.period){
    values.evidence='이전 기간 · '+f.period
    if(['education','experience','project','activity'].includes(f.category))Object.assign(values,periodRange(f.period))
  }
  if(f.achievements&&['work','activity','project'].includes(kind))values.result=f.achievements
  if(f.skills?.length){
    const skills=f.skills.join(', ')
    if(['project','activity'].includes(kind))values.tech=skills
    else values.long=[values.long,skills].filter(Boolean).join('\n')
  }
  return {id:'fact-'+f.id,kind,values,checked:[],factId:f.id,
    sourceIds:(f.sourceIds||[]).filter(id=>sources.some(s=>s.id===id))}
}

export function reviewFields(row:Entry){
  if(row.private)return []
  return fields(row.kind).filter(f=>!f.private&&row.values[f.key]?.trim()&&row.values[f.key].trim()!=='확인 필요')
}

function ContactNotice({row,pendingOnly=false}:{row:Entry;pendingOnly?:boolean}){
  const match=reviewFields(row).some(f=>{
    if(f.type!=='long'||(pendingOnly&&row.checked.includes(f.key)))return false
    return hasContact(row.values[f.key])
  })
  return match?<div className="ci-contact" role="status">설명에 연락처가 있을 수 있어요. 전화번호나 이메일을 확인해 주세요.</div>:null
}

export function Confirm({entries,rows,facts,initialSkip,save,dismiss}:{
  entries:Entry[];rows:Entry[];facts:CareerFact[];initialSkip:string[];save:(rows:Entry[],skip:string[])=>void;dismiss:(skip:string[])=>void
}){
  const existing=new Set(entries.map(e=>e.id))
  const fresh=rows.filter(r=>!existing.has(r.id))
  const duplicates=new Set(fresh.filter((r,i)=>duplicate([...entries,...fresh.slice(0,i)],r)).map(r=>r.id))
  const [skip,setSkip]=useState(()=>[...new Set([...duplicates,...initialSkip])])
  const close=()=>dismiss(skip)
  const periods=new Map(facts.map(f=>[f.id,f.period]))
  const pending=(r:Entry)=>reviewFields(r).filter(f=>!r.checked.includes(f.key))
  const reviewed=rows.filter(r=>!skip.includes(r.id))
  const count=reviewed.reduce((n,r)=>n+pending(r).length,0)
  return <Modal kicker="봇에게 보일 정보" title="내용 보고 한 번에 확인" onClose={close}>
    <div className="ci-form ci-bulk">
      <p>개인정보가 있거나 나중에 볼 기록은 체크를 빼 주세요.</p>
      <p className="ci-fine">연락처·주소·병역·생년월일·자격 번호와 나만 보는 칸은 제외했어요. 따로 확인할 칸이나 원문이 남으면 ‘확인 필요’로 보여요.</p>
      {groups.map(g=>{
        const items=rows.filter(r=>g.kinds.includes(r.kind))
        return items.length>0&&<section key={g.id}>
          <h3>{g.title} · {items.length}건</h3>
          {items.map(r=>{
            const period=!existing.has(r.id)&&r.factId&&periods.get(r.factId)
            return <div key={r.id} className="ci-summary">
              <label className="ci-check"><input type="checkbox" checked={!skip.includes(r.id)} onChange={ev=>setSkip(ev.target.checked?skip.filter(id=>id!==r.id):[...skip,r.id])}/>
                <b>{!existing.has(r.id)&&'이전 검토함 · '}{r.values.name||r.values.org||titles[r.kind]}</b>
              </label>
              {duplicates.has(r.id)&&<p>같은 이름이 이미 있어요. 고르면 별도 기록으로 추가됩니다.</p>}
              {period&&<div className="ci-period">이전 기간 원문 · {period}
                {!r.values.start&&<div className="ci-reason">날짜는 비워 뒀어요. 저장 후 ‘수정’을 눌러 입력해 주세요.</div>}
              </div>}
              <ContactNotice row={r} pendingOnly/>
              <dl>{pending(r).map(f=><div key={f.key}><dt>{f.label}</dt><dd>{r.values[f.key]}</dd></div>)}</dl>
            </div>
          })}
        </section>
      })}
      <div className="ci-foot"><button className="button" onClick={close}>취소</button>
        <button className="button primary" disabled={!count} onClick={()=>save(reviewed.map(r=>({...r,checked:[...r.checked,...pending(r).map(f=>f.key)]})),skip)}>{count}칸 확인하고 저장</button>
      </div>
    </div>
  </Modal>
}

export function Comparison({book,other,title}:{book:Saved;other:Saved;title:string}){
  return <section><strong>{title}</strong>
    {book.entries.map(row=>{
      const prior=other.entries.find(e=>e.id===row.id)
      if(JSON.stringify(row)===JSON.stringify(prior))return null
      return <div className="ci-summary" key={row.id}><b>{titles[row.kind]} · {row.values.name||row.values.org}</b>
        <dl>{fields(row.kind).filter(f=>row.values[f.key]!==prior?.values[f.key]||row.checked.includes(f.key)!==!!prior?.checked.includes(f.key)).map(f=>
          <div key={f.key}><dt>{f.label}</dt><dd>{row.values[f.key]||'빈칸'} {row.checked.includes(f.key)&&'· 확인함'}</dd></div>)}</dl>
        {!!row.sourceIds?.length&&<p>연결한 원본 {row.sourceIds.length}건</p>}
      </div>
    })}
    {other.entries.filter(row=>!book.entries.some(r=>r.id===row.id)).map(r=><p key={r.id}>{r.values.name||r.values.org||titles[r.kind]} · 기록 없음</p>)}
    {book.entries.map(e=>e.id).join()!==other.entries.map(e=>e.id).join()&&<p>기본 순서 · {book.entries.map(e=>e.values.name||e.values.org||titles[e.kind]).join(' → ')}</p>}
    <p>날짜 형식 · {fmtLabels[book.format]}<br/>설명 글자 수 · {book.limit||'제한 없음'}</p>
    {book.none.length>0&&<p>없음 · {book.none.map(k=>titles[k]).join(', ')}</p>}
    {book.plans.filter(p=>JSON.stringify(p)!==JSON.stringify(other.plans.find(o=>o.id===p.id))).map(p=><div key={p.id}><b>{p.name}</b>
      <p>선택 순서 · {chosen(book,p).map(r=>r.values.name||r.values.org||titles[r.kind]).join(' → ')||'없음'}</p>
      <p>{groups.filter(g=>p.caps[g.id]).map(g=>g.title+' 최대 '+p.caps[g.id]+'개').join(' · ')}</p>
    </div>)}
  </section>
}
