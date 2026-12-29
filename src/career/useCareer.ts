import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { api, ApiError } from '../api'
import { groups, type Plan, type Saved, type Snapshot } from './model'

export type LeaveGuard = MutableRefObject<(() => boolean) | null>
// Reconciliation can change the insertion order of server-owned keys.
function equal(a:unknown,b:unknown):boolean{
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>
  return [...new Set([...Object.keys(left),...Object.keys(right)])].every(k=>equal(left[k],right[k]))
}

function align(book:Saved,latest:Saved){
  const linked=new Map(latest.entries.filter(r=>r.factId).map(r=>[r.factId,r.id]))
  const ids=new Map(book.entries.map(r=>[r.id,r.kind==='basic'?'profile':linked.get(r.factId)||r.id]))
  const id=(key:string)=>ids.get(key)||key
  return {...book,entries:book.entries.map(r=>({...r,id:id(r.id)})),
    plans:book.plans.map(p=>({...p,order:p.order.map(id),ids:p.ids.map(id),omit:p.omit.map(id),auto:p.auto?.map(id)}))}
}

export function merge(base:Saved,mine:Saved,other:Saved,facts?:Snapshot['facts']){
  base=align(base,other)
  mine=align(mine,other)
  other=align(other,other)
  // A record (including its checkmarks) is one unit. Keep independent changes in both tabs.
  const conflicts:string[]=[]
  function choose<T>(label:string,old:T,local:T,remote:T):T{
    if(equal(local,old))return remote
    if(!equal(remote,old)&&!equal(local,remote))conflicts.push(label)
    return local
  }
  function priority(label:string,old:string[],local:string[],remote:string[]){
    // Inserting or removing a row isn't a reorder of the surviving rows.
    const left=new Set(local), right=new Set(remote)
    const common=new Set(old.filter(id=>left.has(id)&&right.has(id)))
    const shared=(v:string[])=>v.filter(id=>common.has(id))
    const previous=shared(old),mine=shared(local),other=shared(remote)
    const picked=choose(label,previous,mine,other)
    const order=picked===mine?local:remote
    return [...new Set([...order,...remote,...local])]
  }
  function combinePlan(local:Plan,remote:Plan):Plan{
    const old=base.plans.find(p=>p.id===local.id)
    if(equal(local,old)||equal(local,remote))return remote
    if(equal(remote,old))return local
    const caps:Plan['caps']={}
    for(const {id} of groups){
      const cap=choose('개수 '+id,old?.caps[id],local.caps[id],remote.caps[id])
      if(cap!==undefined)caps[id]=cap
    }
    const selected=(p:Plan|undefined,key:string)=>p?.ids.includes(key)?'ids':p?.omit.includes(key)?'omit':p?.auto?.includes(key)?'auto':undefined
    const order=priority('회사 순서',old?.order||base.entries.map(r=>r.id),local.order,remote.order)
    const result:Plan={...remote,order,caps,ids:[],omit:[],auto:[],
      format:choose('회사 날짜 모양',old?.format??base.format,local.format,remote.format),
      limit:choose('회사 글자 수',old?.limit??base.limit,local.limit,remote.limit)}
    const choices=(p:Plan)=>[...p.ids,...p.omit,...(p.auto||[])]
    for(const key of new Set([...choices(local),...choices(remote)])){
      const mode=choose('선택 '+key,selected(old,key),selected(local,key),selected(remote,key))
      if(mode)result[mode]!.push(key)
    }
    return result
  }
  const plans=new Map(other.plans.map(p=>[p.id,p]))
  for(const p of mine.plans){
    const remote=plans.get(p.id)
    plans.set(p.id,remote?combinePlan(p,remote):p)
  }
  const index=(s:Saved)=>new Map(s.entries.map(r=>[r.id,r]))
  const before=index(base),left=index(mine),right=index(other)
  const order=priority('기록 순서',[...before.keys()],[...left.keys()],[...right.keys()])
  const entries=order.map(id=>choose('기록 '+id,before.get(id),left.get(id),right.get(id))!).filter(Boolean)
  const merged:Saved={
    ...other,
    entries,plans:[...plans.values()],
    none:choose('없음',base.none,mine.none,other.none),
    limit:choose('글자 수',base.limit,mine.limit,other.limit),
    format:choose('날짜 모양',base.format,mine.format,other.format)
  }
  merged.ignored=[...new Set([...(mine.ignored||[]),...(other.ignored||[])])]
  merged.pending=other.pending?.filter(p=>!base.pending?.some(v=>equal(p,v))||mine.pending?.some(v=>equal(p,v)))
  // A legacy tab can still remove or restrict a suggestion before the first save.
  if(facts){
    const live=new Map(facts.map(f=>[f.id,f]))
    merged.ignored=merged.ignored.filter(id=>live.has(id)||other.ignored?.includes(id))
    for(const row of merged.entries){
      if(!row.factId||right.has(row.id))continue
      const f=live.get(row.factId)
      if(!f||f.sensitive||f.status==='excluded'){
        conflicts.push('제안 '+row.id)
        delete row.factId
        row.checked=[]
      }
    }
  }
  const present=new Set(merged.entries.map(r=>r.id))
  merged.plans=merged.plans.map(p=>({...p,ids:p.ids.filter(id=>present.has(id)),order:p.order.filter(id=>present.has(id)),omit:p.omit.filter(id=>present.has(id)),auto:p.auto?.filter(id=>present.has(id))}))
  return {merged,conflicts}
}

export function useCareer(owner:string,guard:LeaveGuard){
  const [snapshot,setSnapshot]=useState<Snapshot>()
  const [state,setState]=useState<Saved>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [conflict,setConflict]=useState<Snapshot>()
  const [editing,setEditing]=useState(false)
  const base=useRef<Snapshot|undefined>(undefined)
  const latest=useRef<Saved|undefined>(undefined)
  const active=useRef(false)
  const stopped=useRef(false)
  const permission=useRef(false)
  const afterSave=useRef<(()=>void)|undefined>(undefined)
  const dirty=!!state&&state!==snapshot?.book
  function accept(s:Snapshot){
    base.current=s; setSnapshot(s);latest.current=s.book;setState(s.book)
    stopped.current=false;setError('');setConflict(undefined)
  }
  function saved(s:Snapshot){
    accept(s)
    afterSave.current?.()
    afterSave.current=undefined
  }
  function verify(s:Snapshot){
    if(s?.owner!==owner||!s?.revision||s.book?.version!==2)throw Error('로그인한 계정 또는 서버 버전을 확인해 주세요.')
    return s
  }
  function message(e:unknown){return e instanceof Error?e.message:'저장하지 못했습니다.'}
  useEffect(()=>{
    let alive=true
    api.career().then(s=>{if(alive)accept(verify(s))}).catch(e=>{if(alive)setError(message(e))})
    return ()=>{alive=false}
  },[owner])
  useEffect(()=>{
    if(!dirty&&!editing&&!busy)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    guard.current=()=>window.confirm('저장하지 않은 내용이 있어요. 이 화면을 떠날까요?')
    window.addEventListener('beforeunload',warn)
    return ()=>{guard.current=null;window.removeEventListener('beforeunload',warn)}
  },[dirty,editing,busy,guard])

  async function flush(){
    if(active.current||stopped.current)return
    active.current=true;setBusy(true)
    try{
      while(base.current&&latest.current&&latest.current!==base.current.book){
        const pending=latest.current
        const share=permission.current
        permission.current=false
        const ids=new Set(pending.entries.map(r=>r.id))
        const deleted=base.current.book.entries.filter(r=>!ids.has(r.id)).map(r=>r.id)
        const s=verify(await api.saveCareer(owner,base.current.revision,pending,share,deleted))
        if(pending===latest.current)saved(s)
        else{
          base.current=s;setSnapshot(s)
          if(share&&!permission.current){latest.current={...latest.current,until:s.book.until,grantFor:s.book.grantFor};setState(latest.current)}
        }
      }
    }catch(e){
      stopped.current=true
      setError(message(e))
      if(e instanceof ApiError&&e.status===409)await compare()
    }finally{
      active.current=false;setBusy(false)
      if(!stopped.current&&latest.current!==base.current?.book)void flush()
    }
  }
  function persist(next:Saved,share=false,onSaved?:()=>void){
    if(!base.current)return false
    if(onSaved)afterSave.current=onSaved
    latest.current=next;setState(next)
    if(share)permission.current=true
    void flush()
    return true
  }
  async function compare(){
    try{
      const s=verify(await api.career())
      if(equal(s.book,latest.current))saved(s)
      else{
        const before=base.current?.book, draft=latest.current
        // Archiving a selected application can also revoke its disclosure grant.
        // If that is the only change, retry without ever reviving the grant.
        if(before?.grantFor?.applicationId&&draft&&!permission.current&&
           equal(before.grantFor,draft.grantFor)&&equal(before.grants,draft.grants)&&
           equal({...before,grantFor:undefined,grants:[],until:0},s.book)){
          const safe={...draft,grantFor:undefined,grants:[],until:0}
          accept(s)
          persist(safe)
        }else setConflict(s)
      }
    }catch(e){setError(message(e))}
  }
  const comparison=snapshot&&state&&conflict?merge(snapshot.book,state,conflict.book,conflict.facts):null
  function resolve(useMine:boolean){
    if(!conflict||!comparison)return
    if(!useMine&&!window.confirm('이 창의 초안을 버리고 최신 기록만 남길까요?'))return
    if(useMine&&comparison.conflicts.length&&!window.confirm('같은 기록을 두 창에서 수정했습니다. 아래에서 비교한 기록은 이 창의 내용으로 바꿀까요?'))return
    permission.current=false
    accept(conflict)
    if(useMine)persist(comparison.merged)
    else afterSave.current=undefined
  }
  function retry(){
    // A grant is never silently renewed after an uncertain write.
    permission.current=false
    if(base.current&&latest.current&&(!equal(base.current.book.grants,latest.current.grants)||!equal(base.current.book.grantFor,latest.current.grantFor))){
      if(latest.current.grants.length&&!window.confirm('선택한 연결 키에 민감한 정보를 지금부터 한 시간 동안 허용할까요?'))return
      permission.current=true
    }
    stopped.current=false;setError('');void flush()
  }
  async function refreshSources(){
    if(active.current||base.current?.book!==latest.current)return
    const s=verify(await api.career())
    if(!active.current&&base.current?.book===latest.current)accept(s)
  }
  return {refreshSources,state,snapshot,dirty,busy,error,persist,setEditing,retry,compare,comparison,conflict,resolve}
}
