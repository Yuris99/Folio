import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Mutation } from '../hooks/useFolio';
import type { Job } from '../types';
import { Modal } from './Modal';
import { DateTimeInput } from './DateTimeInput';

export function JobCreateModal({ mutate, onClose, onCreated }: { mutate: Mutation; onClose: () => void; onCreated: (job: Job) => void }) {
  const [alwaysOpen, setAlwaysOpen] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const base = { company: String(data.get('company')), role: String(data.get('role')), location: String(data.get('location')), deadline: alwaysOpen ? '' : String(data.get('deadline')), alwaysOpen, url: String(data.get('url')), notionUrl: String(data.get('notionUrl') || '').trim(), description: String(data.get('description')) };
    const analysis = await mutate('공고 분석', () => api.analyzeJob(base), false);
    const job = await mutate('공고 저장', () => api.createJob({ ...base, skills: analysis.skills || [] })) as Job;
    onCreated(job);
  }

  return <Modal title="채용 공고 저장" kicker="NEW OPPORTUNITY" onClose={onClose}><form onSubmit={submit}><p className="muted">서버 AI가 설정되어 있으면 공고 본문이 해당 제공자에게 전송됩니다. 미설정 시 서버에서 키워드만 찾습니다.</p><div className="form-grid two"><label>회사명<input required name="company" autoFocus /></label><label>직무명<input required name="role" /></label></div><label>근무지역<input name="location" placeholder="예: 서울 강남구 · 주 2회 재택" /></label><label className="inline-check"><input type="checkbox" checked={alwaysOpen} onChange={(event) => setAlwaysOpen(event.target.checked)} /> 상시 채용 <small>마감일 없음</small></label><div className="form-grid two"><label>마감 일시 (24시간)<DateTimeInput name="deadline" ariaLabel="마감 일시" disabled={alwaysOpen} /></label><label>공고 URL<input name="url" type="url" placeholder="https://..." /></label><label>노션 URL<input name="notionUrl" type="url" placeholder="https://www.notion.so/..." /></label></div><label>채용 공고 본문<textarea required name="description" rows={10} placeholder="주요 업무, 자격 요건, 우대 사항을 붙여 넣으세요." /></label><div className="modal-actions"><button type="button" className="button ghost" onClick={onClose}>취소</button><button className="button primary">분석하고 저장</button></div></form></Modal>;
}
