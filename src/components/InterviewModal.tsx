import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { FormSaveError } from './Common';
import { useFormSave } from '../hooks/usePendingAction';
import type { Mutation } from '../hooks/useFolio';
import { clearFieldError, explainFieldError } from './fieldErrors';
import type { Interview, Job } from '../types';
import { Modal } from './Modal';
import { DateTimeInput } from './DateTimeInput';

const interviewTypes = ['직무 인터뷰', '기술 면접', '인성 면접', '최종 면접', '과제 전형'];

type Props = {
  item?: Interview;
  jobs: Job[];
  initialJobId?: string;
  mutate: Mutation;
  onClose: () => void;
  onSaved: () => void;
};

export function InterviewModal({ item, jobs, initialJobId, mutate, onClose, onSaved }: Props) {
  const [jobId, setJobId] = useState(initialJobId || '');
  const job = jobs.find(option => option.id === jobId);
  const save = useFormSave(mutate);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save.run(() => persist(data));
  }

  async function persist(data: FormData) {
    const payload = { company: job?.company ?? String(data.get('company')).trim(), role: job?.role ?? String(data.get('role')).trim(), date: String(data.get('date')), type: String(data.get('type')), memo: String(data.get('memo')), prepared: item?.prepared || 0 };
    if (item) await save.request('면접 일정 수정', () => api.updateInterview(item.id, payload));
    else await save.request('면접 일정 추가', () => api.createInterview(payload));
    onSaved();
  }

  return <Modal title={item ? '면접 일정 수정' : '면접 일정 추가'} kicker="INTERVIEW" compact onClose={save.pending ? undefined : onClose}><form onSubmit={submit} aria-busy={save.pending} inert={save.pending} onInput={clearFieldError} onInvalidCapture={explainFieldError}>
    {!item && jobs.length > 0 && <label>지원에서 회사·직무 가져오기
      <select name="jobId" value={jobId} onChange={event => setJobId(event.target.value)}>
        <option value="">직접 입력</option>
        {jobs.map(option => <option key={option.id} value={option.id}>{option.company} · {option.role}</option>)}
      </select>
    </label>}
    <div className="form-grid two" style={job ? { display: 'none' } : undefined}>
      <label>회사명<input required pattern=".*\S.*" disabled={Boolean(job)} name="company" defaultValue={item?.company || ''} /></label>
      <label>직무명<input required pattern=".*\S.*" disabled={Boolean(job)} name="role" defaultValue={item?.role || ''} /></label>
    </div>
    <div className="form-grid two"><label>면접 일시 (24시간)<DateTimeInput required name="date" ariaLabel="면접 일시" defaultValue={item?.date} /></label><label>면접 유형<select name="type" defaultValue={item?.type || '직무 인터뷰'}>
      {item?.type && !interviewTypes.includes(item.type) && <option>{item.type}</option>}
      {interviewTypes.map(type => <option key={type}>{type}</option>)}
    </select></label></div>
    <label>메모<textarea name="memo" rows={4} defaultValue={item?.memo || ''} placeholder="장소, 준비물이나 면접에서 받은 질문을 적어 두세요." /></label>
    <FormSaveError message={save.error} onDismiss={save.clearError} />
    <div className="modal-actions"><button type="button" className="button ghost" onClick={onClose}>취소</button><button className="button primary" disabled={save.pending}>{save.pending ? '저장 중…' : '저장'}</button></div>
  </form></Modal>;
}
