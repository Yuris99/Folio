import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { FormSaveError } from './Common';
import { useFormSave } from '../hooks/usePendingAction';
import type { Mutation } from '../hooks/useFolio';
import type { Job } from '../types';
import { clearFieldError, explainFieldError } from './fieldErrors';
import { Modal } from './Modal';
import { DateTimeInput } from './DateTimeInput';

export function JobCreateModal({ mutate, onClose, onCreated }: { mutate: Mutation; onClose: () => void; onCreated: (job: Job) => void }) {
  const [alwaysOpen, setAlwaysOpen] = useState(false);
  const save = useFormSave(mutate);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save.run(() => persist(data));
  }

  async function persist(data: FormData) {
    const text = (field: string) => String(data.get(field) ?? '').trim();
    const job = await save.request('공고 저장', () => api.createJob({
      company: text('company'), role: text('role'), location: text('location'),
      deadline: alwaysOpen ? '' : text('deadline'), alwaysOpen, url: text('url'),
      notionUrl: text('notionUrl'), description: text('description'), skills: []
    }));
    onCreated(job);
  }

  return <Modal title="채용 공고 저장" kicker="NEW OPPORTUNITY" onClose={save.pending ? undefined : onClose}>
    <form onSubmit={submit} aria-busy={save.pending} inert={save.pending} onInvalidCapture={explainFieldError} onInput={clearFieldError}>
      <p className="form-help">나머지 항목은 저장한 뒤에도 공고 편집에서 추가할 수 있어요.</p>
      <div className="form-grid two">
        <label>회사명 (필수)<input required pattern=".*\S.*" name="company" /></label>
        <label>직무명 (필수)<input required pattern=".*\S.*" name="role" /></label>
      </div>
      <label>공고 URL<input name="url" type="url" pattern="https?://.+" placeholder="https://..." /></label>
      <label>마감 일시 (24시간)<DateTimeInput name="deadline" ariaLabel="마감 일시" disabled={alwaysOpen} /></label>
      <label className="inline-check"><input type="checkbox" checked={alwaysOpen} onChange={(event) => setAlwaysOpen(event.target.checked)} /> 상시 채용</label>
      <label>채용 공고 본문 (선택)<textarea name="description" rows={4} placeholder="주요 업무, 자격 요건, 우대 사항을 붙여 넣으세요." /></label>
      <div className="form-grid two">
        <label>근무지역<input name="location" placeholder="예: 서울 강남구 · 주 2회 재택" /></label>
        <label>노션 URL<input name="notionUrl" type="url" pattern="https?://.+" placeholder="https://www.notion.so/..." /></label>
      </div>
      <FormSaveError message={save.error} onDismiss={save.clearError} />
      <div className="modal-actions">
        <button type="button" className="button ghost" onClick={onClose}>취소</button>
        <button className="button primary" disabled={save.pending}>{save.pending ? '저장 중…' : '공고 저장'}</button>
      </div>
    </form>
  </Modal>;
}
