import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { careerSnippets, matchesSnippet, selectedText, type Plan, type Saved, type Snapshot } from './model'
import './finder.css'

const draftNotice='저장하면 연결한 봇도 초안 전체를 읽을 수 있어요.'

type Props={
  book:Saved
  facts:Snapshot['facts']
  plan?:Plan
  insert?:(text:string)=>void
  copy?:(title:string,text:string)=>void
}

export function CareerFinder({book,facts,plan,insert,copy}:Props){
  const input=useRef<HTMLInputElement>(null)
  const inDraft=!!insert
  useEffect(()=>{
    if(inDraft){
      input.current?.focus({preventScroll:true})
      input.current?.scrollIntoView({block:'start'})
    }
  },[inDraft])
  const [marked,setMarked]=useState<{id:string;text:string}[]>([])
  const [query,setQuery]=useState('')
  const [count,setCount]=useState(5)
  const rows=useMemo(()=>careerSnippets(book,facts,plan,inDraft?'draft':'copy'),[book,facts,plan,inDraft])
  const disclosure=inDraft&&<small className="find-warning">{draftNotice}</small>
  const selections=selectedText(rows,marked)
  const bundle=selections.map(row=>row.text).join('\n\n')
  const active=!!insert||!!query.trim()
  function toggle(id:string,text:string){
    const others=selections.filter(row=>row.id!==id)
    setMarked(others.length===selections.length?[...others,{id,text}]:others)
  }
  const results=active?rows.filter(row=>matchesSnippet(row.keywords,query)):[]
  if(!rows.length)return <div className="career-find" role="status">
    <small>{plan?'이 지원에 넣을 수 있는 기록이 없어요. 커리어의 ‘회사별로 고르기’에서 선택한 항목과 개수 제한을 확인하세요.':
      '한 번에 옮길 수 있는 값이 없어요. 커리어에서 입력한 값과 날짜 형식, 글자 수를 확인하세요.'}</small>
    <small>{inDraft?'커리어에서 가져올 칸에 ‘확인함’을 체크해 주세요. 비공개 칸과 연락처로 보이는 값은 가져오지 않아요.':'나만 보기와 비공개 칸은 제외해요.'}</small>
  </div>
  return <section className="career-find" aria-label="지원서에 넣을 기록">
    <div className="career-find-tools">
      <input ref={input} type="search" aria-label="커리어 기록 검색" autoComplete="off"
        placeholder={`기록 ${rows.length}건 검색 · 이름, 기관, 날짜`} value={query}
        onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}
        onChange={e=>{setQuery(e.target.value);setCount(5)}}/>
      {query&&<button type="button" className="button small" onClick={()=>{setQuery('');input.current?.focus()}}>지우기</button>}
    </div>
    {selections.length>0&&<div className="snippet-bundle">
      {inDraft?<>{disclosure}<p>{bundle}</p></>:<details>
        <summary>고른 기록 {selections.length}건 확인</summary>
        <p>{bundle}</p>
      </details>}
      <div>
        <button type="button" className="button primary small" onClick={()=>insert?insert(bundle):copy?.('고른 기록',bundle)}>
          {selections.length}건 {insert?'초안에 넣기':'함께 복사'}
        </button>
        <button type="button" className="button small" onClick={()=>setMarked([])}>선택 해제</button>
      </div>
    </div>}
    {active&&<>
      <small role="status">{results.length?results.length+'건 · 표시된 칸만 '+(insert?'초안 끝에 넣어요.':'복사해요.'):'검색 결과가 없어요. 다른 단어로 찾아보세요.'}</small>
      <small>{inDraft?'확인한 공개 칸만 표시해요. 비공개 칸과 연락처로 보이는 값은 뺐어요.':'연락처 등 비공개 칸은 포함하지 않아요.'}</small>
      {results.slice(0,count).map(row=><article key={row.id}>
        <strong>{row.title}</strong>
        {disclosure}
        <p>{row.text}</p>
        {row.skipped.length>0&&<small className="find-warning">제외한 칸　{row.skipped.join(' / ')}</small>}
        {row.unchecked&&<small className="find-warning">확인하지 않은 값이 있어요. 사용 전 내용을 검토하세요.</small>}
        {row.contact&&<small className="find-warning">본문에 연락처가 있는지 확인하세요.</small>}
        <div className="snippet-actions">
          <button type="button" className="button primary small" onClick={()=>insert?insert(row.text):copy?.(row.title,row.text)}>
            {insert?'초안에 넣기':'한 번에 복사'}
          </button>
          <button type="button" className="button small" aria-pressed={selections.some(s=>s.id===row.id)}
            onClick={()=>toggle(row.id,row.text)}>{selections.some(s=>s.id===row.id)?'✓ 선택됨':'같이 담기'}</button>
        </div>
      </article>)}
      {count<results.length&&<button type="button" className="button small" onClick={()=>setCount(count+5)}>더 보기 · {results.length-count}건 남음</button>}
    </>}
  </section>
}

// 지원서 작성창을 연 사용자와 같은 계정인지 확인하고, 서버 저장 없이 초안에만 추가한다.
export function DraftCareer({owner,applicationId,insert}:{owner:string;applicationId?:string;insert:(text:string)=>void}){
  const [open,setOpen]=useState(false)
  const [snapshot,setSnapshot]=useState<Snapshot>()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    if(!open)return
    let alive=true
    api.career().then(data=>{
      if(data.owner!==owner||!data.revision||data.book?.version!==2)throw Error()
      if(alive)setSnapshot(data)
    }).catch(()=>{if(alive)setFailed(true)})
    return ()=>{alive=false}
  },[open,owner])
  const data=snapshot?.owner===owner?snapshot:undefined
  const plan=data?.book.plans.find(p=>p.id===applicationId)
  const close=()=>{setOpen(false);setSnapshot(undefined);setFailed(false)}
  return <div className="draft-career">
    <button type="button" className="button small" aria-expanded={open} onClick={()=>open?close():setOpen(true)}>
      {open?'기록 닫기':'커리어에서 가져오기'}
    </button>
    {!open&&<p className="form-help">{draftNotice}</p>}
    {open&&(failed?<p role="alert">기록을 불러오지 못했어요. 닫았다가 다시 열어 주세요.</p>
      :!data?<p role="status">기록을 불러오는 중…</p>
      :!data.book.entries.length?<p>커리어에 이력서나 활동, 수상을 먼저 추가해 주세요.</p>
      :<>
        {plan&&<p>이 지원에서 고른 기록만 표시해요.</p>}
        <CareerFinder book={data.book} facts={data.facts} plan={plan} insert={text=>{close();insert(text)}}/>
      </>)}
  </div>
}
