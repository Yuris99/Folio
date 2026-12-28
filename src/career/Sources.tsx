import {useState, type FormEvent} from 'react'
import { api } from '../api'
import { Modal } from '../components/Modal'
import type { Workspace, CareerSource, Attachment } from '../types'
import type { Mutation } from '../hooks/useFolio'
import {chosen,ordered,titles,type Snapshot} from './model'

export function Sources({workspace,mutate,snapshot,close,refresh,locked}:{refresh:()=>Promise<void>;locked:boolean;workspace:Workspace;mutate:Mutation;snapshot:Snapshot;close:()=>void}){
  const inactive=snapshot.book.plans.filter(p=>!p.id.startsWith('manual-')&&!workspace.applications.some(a=>a.id===p.id))
  const [textSourceOpen, setTextSourceOpen] = useState(false)
  const [textSource, setTextSource] = useState<CareerSource|null>(null)
  const [error,setError]=useState('')
  const [remove,setRemove]=useState<CareerSource>()
  const [busy,setBusy]=useState(false)
  async function send(action:()=>Promise<void>){
    if(busy)return
    setBusy(true);setError('')
    try{await action()}catch(e){setError(e instanceof Error?e.message:'저장하지 못했습니다.')}
    finally{setBusy(false)}
  }
  async function uploadPdf(file?: File) {
    if (!file) return;
    if (file.type !== 'application/pdf') return window.alert('PDF 파일만 업로드할 수 있습니다.');
    if (file.size > 100_000_000) return window.alert('파일은 100MB 이하여야 합니다.');
    const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
    const attachment = await mutate('PDF 업로드', () => api.uploadFile({ name: file.name, type: file.type, data }), { refresh: false }) as Attachment;
    await mutate('원본 등록', () => api.createCareerSource({ name: file.name, type: 'resume', attachmentId: attachment.id }));
  }

  async function addTextSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const rawText = String(data.get('rawText'));
    if (rawText.length > 150_000) return window.alert('텍스트는 150,000자까지 저장할 수 있습니다. 나누어 등록해 주세요.');
    await mutate('원본 등록', () => api.createCareerSource({
      name: String(data.get('name')), type: String(data.get('type')) as CareerSource['type'], rawText
    }));
    setTextSourceOpen(false);
  }


  function cancel(){if(!busy&&window.confirm('원본 입력을 취소할까요?')){setError('');setTextSourceOpen(false)}}
  if(remove){
    const shared=remove.attachmentId&&workspace.careerSources.some(s=>s.id!==remove.id&&s.attachmentId===remove.attachmentId)
    return <Modal compact title="원본을 지울까요?" kicker="이전 자료와 원문" onClose={()=>{if(!busy)setRemove(undefined)}}>
      <div className="ci-form"><strong>{remove.name}</strong>
        <p>{shared?'다른 원본에서도 쓰는 파일은 남아요.':remove.attachmentId?'첨부 파일도 함께 지워져요.':remove.rawText?'저장된 원문도 함께 지워져요.':'이 원본 목록에서 지워져요.'} 연결한 기록과 제안은 남고 원본 연결만 풀려요.</p>
        {error&&<p role="alert">{error}</p>}
        <div className="ci-foot"><button className="button" disabled={busy} onClick={()=>setRemove(undefined)}>취소</button>
          <button className="button ci-danger" disabled={locked||busy} onClick={()=>void send(async()=>{
            await mutate('원본 삭제',()=>api.deleteCareerSource(remove.id))
            setRemove(undefined)
            await refresh()
          })}>원본 지우기</button></div>
      </div>
    </Modal>
  }
  if(textSource)return <Modal title={textSource.name} kicker="이전 자료" onClose={()=>setTextSource(null)}>
    <label>원문<textarea readOnly rows={14} value={textSource.rawText}/></label>
  </Modal>
  if(textSourceOpen)return <Modal title="텍스트로 원본 등록" kicker="이전 자료" onClose={cancel}>
    <form onSubmit={event=>{event.preventDefault();void send(()=>addTextSource(event))}}>
      <label>자료 이름<input name="name" required/></label>
      <label>자료 종류<select name="type"><option value="resume">이력서</option><option value="portfolio">포트폴리오</option><option value="career-note">경력 메모</option></select></label>
      <label>전체 내용<textarea name="rawText" required rows={12}/></label>
      {error&&<p role="alert">{error}</p>}
      <div className="ci-foot"><button type="button" className="button" onClick={cancel}>취소</button><button disabled={busy} className="button primary">원본 저장</button></div>
    </form>
  </Modal>
  return <Modal title="이전 자료와 원문" kicker="내 정보" onClose={()=>{if(!busy)close()}}>
    <div className="ci-form">
      <p>원문은 봇에 보내지 않아요. 적혀 있던 날짜와 수상 내용은 직접 확인해 주세요.</p>
      <div className="source-actions">
        <label className="button file-button">PDF 등록<input type="file" accept="application/pdf" hidden disabled={busy} onChange={event=>{
          const file=event.target.files?.[0];event.target.value='';void send(()=>uploadPdf(file))
        }}/></label>
        <button className="button" disabled={busy} onClick={()=>{setError('');setTextSourceOpen(true)}}>텍스트 붙여넣기</button>
      </div>
      {error&&<p role="alert" className="ci-red">{error}</p>}
      {workspace.careerSources.map(s=><div className="ci-line ci-document" key={s.id}><b>{s.name}</b>
        {s.attachmentId&&<a href={api.fileUrl(s.attachmentId)} download>내려받기</a>}
        {s.rawText&&<button className="button small" onClick={()=>setTextSource(s)}>열기</button>}
        <button className="button small" disabled={locked||busy} onClick={()=>{setError('');setRemove(s)}}>원본 지우기</button></div>)}
      {inactive.map(plan=>{
        const rows=ordered(snapshot.book,plan), selected=chosen(snapshot.book,plan)
        return <details className="ci-extra" key={plan.id}><summary>이전 지원 · {plan.name}</summary>
          <p>보관하거나 삭제한 지원의 선택입니다. 지원을 복원하면 같은 순서로 열립니다. 봇은 이 목록을 읽을 수 없어요.</p>
          {rows.map(row=><p key={row.id}>{titles[row.kind]} · {row.values.name||row.values.org||'이름 확인 필요'} · {selected.includes(row)?'넣음':'이번에 안 넣음'}</p>)}
        </details>
      })}
      <details className="ci-extra"><summary>이전 기본정보와 전체 이력</summary><pre>{JSON.stringify(snapshot.profile,null,2)}</pre></details>
      <details className="ci-extra"><summary>이전 자소서 경험 · {snapshot.stories.length}건</summary><pre>{JSON.stringify(snapshot.stories,null,2)}</pre></details>
      <details className="ci-extra"><summary>이전 검토함 원문 · {snapshot.facts.length}건</summary><pre>{JSON.stringify(snapshot.facts,null,2)}</pre></details>
      <details className="ci-extra"><summary>첨부 전체 · {workspace.attachments.length}건</summary>
        {workspace.attachments.map(f=><p key={f.id}><a href={api.fileUrl(f.id)} download>{f.name}</a></p>)}</details>
    </div>
  </Modal>
}
