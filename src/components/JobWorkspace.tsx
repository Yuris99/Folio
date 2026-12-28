import { createContext, useContext, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './Modal';
import { usePendingAction } from '../hooks/usePendingAction';
import { api, ApiError } from '../api';
import { DateTimeInput } from './DateTimeInput';
import { JobLinks } from './JobLinks';
import { autoSaveLabel, useAutoSave } from '../hooks/useAutoSave';
import type { Mutation } from '../hooks/useFolio';
import type { Attachment, Job, JobSubpage, Workspace } from '../types';
import { dateLabel } from '../utils';

export const RefreshJobList = createContext<() => Promise<Workspace | undefined>>(async () => undefined);

export function JobDeleteDialog({ job, mutate, onClose, onDeleted }: {
  job: Job; mutate: Mutation; onClose: () => void; onDeleted?: () => void;
}) {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof api.jobDeletion>>>();
  const [error, setError] = useState('');
  const deletion = usePendingAction();
  const refreshJobs = useContext(RefreshJobList);
  const dismissed = useRef(false);

  function dismiss() {
    dismissed.current = true;
    onClose();
  }

  async function handleFailure(cause: unknown, sent: boolean) {
    if (cause instanceof ApiError) {
      // Both a missing job and the old server's missing route used NOT_FOUND.
      if (cause.status === 404 && cause.message === 'API 경로를 찾을 수 없습니다.') {
        setError('서버가 아직 업데이트되지 않았어요. 잠시 뒤 다시 시도하세요.');
        return;
      }
      if (cause.status === 404 || (sent && (cause.status === 0 || cause.status === 408 || cause.status >= 500))) {
        const latest = await refreshJobs().catch(() => undefined);
        if (dismissed.current) return;
        if (latest && !latest.jobs.some(item => item.id === job.id)) {
          onClose();
          onDeleted?.();
          return;
        }
      }
    }
    setError(cause instanceof Error ? cause.message : '공고를 확인하지 못했습니다.');
  }

  useEffect(() => {
    let active = true;
    void api.jobDeletion(job.id).then(value => {
      if (active) setPlan(value);
    }, cause => { if (active) void handleFailure(cause, false); });
    return () => { active = false; };
  }, [job.id]);

  async function remove() {
    if (!plan) return;
    try {
      // Handle errors here after checking whether the server completed the deletion.
      await mutate('공고 삭제', () => api.deleteJob(job.id, plan.version), { onError: () => {} });
    } catch (cause) {
      return handleFailure(cause, true);
    }
    onClose();
    onDeleted?.();
    if (plan.interests) {
      void mutate('일정 동기화', async () => {
        if (!(await api.calendarStatus()).connected) return;
        const result = await api.syncGoogleCalendar();
        if (result.failed) throw new Error('일부 일정을 정리하지 못했습니다.');
      }, { refresh: false }).catch(() => undefined);
    }
  }

  const records = plan && [
    plan.interests && `관심 ${plan.interests}건`,
    plan.archived && `보관된 지원 ${plan.archived}건`
  ].filter(Boolean).join(' · ');
  return createPortal(<Modal compact title="공고 삭제" kicker="공고보관함" onClose={deletion.pending ? undefined : dismiss}>
    <div className="job-deletion">
      <strong>{plan ? plan.company : job.company} · {plan ? plan.role : job.role}</strong>
      {error ? <p role="alert">{error}</p> : !plan ? <p role="status">연결된 기록을 확인하고 있습니다.</p> : <>
        <ul>
          <li>삭제할 내용 · 공고 본문{plan.analysis && ', 기업 분석'}{plan.notes && ', 이전 공고 메모와 하위 페이지'}</li>
          {records && <li>{records}에 남긴 메모와 전형 일정, 할 일까지 삭제합니다.</li>}
          {plan.postings > 0 && <li>추천 공고 {plan.postings}건도 삭제합니다. 같은 공고가 다시 추천되지 않도록 삭제 기록을 남깁니다.</li>}
          {plan.documents > 0 && <li>지원 문서 {plan.documents}건은 연결만 끊고 설정에 보관합니다.</li>}
        </ul>
        <p>별도로 등록한 면접 일정은 그대로 남습니다.{plan.interests > 0 && ' 연결된 Google Calendar에도 일정 변경을 반영합니다.'}</p>
        <strong>삭제하면 되돌릴 수 없습니다.</strong>
      </>}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={deletion.pending} onClick={dismiss}>{error ? '닫기' : '취소'}</button>
      {plan && !error && <button type="button" className="button danger" disabled={deletion.pending} onClick={() => void deletion.run(remove)}>{deletion.pending ? '삭제 중…' : '삭제'}</button>}
    </div>
  </Modal>, document.body);
}


function StoredPages({ pages, files }: { pages: JobSubpage[]; files: Attachment[] }) {
  return <>{pages.map(page => <details key={page.id}>
    <summary>{page.title} · 읽기 전용</summary>
    <pre>{page.content || page.html}</pre>
    {files.filter(file => page.attachmentIds?.includes(file.id)).map(file =>
      <p key={file.id}><a href={api.fileUrl(file.id)} target="_blank" rel="noreferrer">{file.name}</a></p>)}
    <StoredPages pages={page.children || []} files={files} />
  </details>)}</>;
}

export function JobWorkspace({ job, attachments, mutate, onBack, onCreateApplication, creatingApplication, createApplicationLabel = '지원 건 만들기' }: { job: Job; attachments: Attachment[]; mutate: Mutation; onBack: () => void; onCreateApplication?: () => void; creatingApplication?: boolean; createApplicationLabel?: string }) {
  const [deleting, setDeleting] = useState(false);
  const [attachmentIds, setAttachmentIds] = useState(job.attachmentIds || []);
  const linked = useRef(attachmentIds);
  useEffect(() => {
    linked.current = job.attachmentIds || [];
    setAttachmentIds(linked.current);
  }, [job.id, job.attachmentIds]);
  const [localAttachments, setLocalAttachments] = useState(attachments);
  const [overviewEditing, setOverviewEditing] = useState(false);
  const [alwaysOpen, setAlwaysOpen] = useState(Boolean(job.alwaysOpen));
  const [draggingFiles, setDraggingFiles] = useState(false);
  useEffect(() => setLocalAttachments(attachments), [attachments]);
  // 공고 편집 폼도 입력하는 즉시 반영합니다. 회사명·직무명이 비어 있으면 기다립니다.
  const overviewFormRef = useRef<HTMLFormElement>(null);
  const [overviewDraft, setOverviewDraft] = useState<Partial<Job> | null>(null);
  const overviewAutoSave = useAutoSave(overviewDraft, async (draft) => {
    if (!draft) return;
    const scheduleChanged = draft.deadline !== job.deadline || draft.alwaysOpen !== Boolean(job.alwaysOpen);
    await mutate('공고 정보 저장', () => api.updateJob(job.id, draft));
    if (scheduleChanged) await api.syncGoogleCalendar().catch(() => undefined);
  }, { enabled: overviewEditing && Boolean(overviewDraft?.company && overviewDraft?.role) });
  function readOverview() {
    const form = overviewFormRef.current;
    if (!form) return;
    const data = new FormData(form);
    setOverviewDraft({
      company: String(data.get('company')).trim(),
      role: String(data.get('role')).trim(),
      location: String(data.get('location')).trim(),
      deadline: alwaysOpen ? '' : String(data.get('deadline') || ''),
      alwaysOpen,
      url: String(data.get('url')).trim(),
      notionUrl: String(data.get('notionUrl') || '').trim(),
      description: String(data.get('description')).trim()
    });
  }
  useEffect(() => { if (overviewEditing) readOverview(); }, [alwaysOpen]);
  function openOverviewEditor() {
    setOverviewDraft(null);
    setOverviewEditing(true);
  }
  async function finishOverview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await overviewAutoSave.flush();
    setOverviewEditing(false);
  }

  async function persistAttachmentIds(ids: string[]) {
    const uniqueIds = [...new Set(ids)];
    await mutate('첨부 연결 저장', () => api.updateJob(job.id, { attachmentIds: uniqueIds }), { refresh: false });
    linked.current = uniqueIds;
    setAttachmentIds(uniqueIds);
  }

  async function uploadFile(file?: File) {
    if (!file) return;
    if (!(file.type === 'application/pdf' || file.type.startsWith('image/')) || file.size > 100_000_000) return window.alert('100MB 이하 PDF 또는 이미지 파일만 올릴 수 있습니다.');
    const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
    const attachment = await mutate(file.type === 'application/pdf' ? 'PDF 업로드' : '이미지 업로드', () => api.uploadFile({ name: file.name, type: file.type, data }), { refresh: false }) as Attachment;
    setLocalAttachments((items) => [...items, attachment]);
    await persistAttachmentIds([...linked.current, attachment.id]);
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    for (const file of Array.from(event.target.files || [])) await uploadFile(file);
    event.target.value = '';
  }

  async function dropFiles(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDraggingFiles(false);
    for (const file of Array.from(event.dataTransfer.files)) await uploadFile(file);
  }

  async function renameAttachment(file: Attachment) {
    const name = window.prompt('새 파일 이름을 입력하세요.', file.name)?.trim();
    if (!name || name === file.name) return;
    const renamed = await mutate('파일 이름 변경', () => api.renameFile(file.id, name), { refresh: false }) as Attachment;
    setLocalAttachments((items) => items.map((item) => item.id === renamed.id ? renamed : item));
  }

  async function pasteImage(event: ClipboardEvent<HTMLElement>) {
    const image = Array.from(event.clipboardData.items).find((item) => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
      || Array.from(event.clipboardData.files).find((file) => file.type.startsWith('image/'));
    if (!image) return;
    event.preventDefault();
    let normalizedImage = image;
    try {
      const bitmap = await createImageBitmap(image);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) normalizedImage = new File([blob], `붙여넣은-이미지-${Date.now()}.png`, { type: 'image/png' });
    } catch {
      // The server validates the actual signature if clipboard normalization is unavailable.
    }
    const extension = normalizedImage.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
    const namedImage = normalizedImage instanceof File && normalizedImage.name ? normalizedImage : new File([normalizedImage], `붙여넣은-이미지-${Date.now()}.${extension}`, { type: normalizedImage.type });
    await uploadFile(namedImage);
  }

  return <div className="job-workspace">
    <div className="section-head">
      <button className="text-button" onClick={onBack}>← 공고 목록</button>
      {!overviewEditing && <button className="button small danger" disabled={creatingApplication} onClick={() => setDeleting(true)}>삭제</button>}
    </div>
    {deleting && <JobDeleteDialog job={job} mutate={mutate} onClose={() => setDeleting(false)} onDeleted={onBack} />}
    <main className="job-page-editor">
      <div className="job-page-toolbar">
        <div><h1>{job.company} · {job.role}</h1><p>{job.alwaysOpen ? '상시 채용' : job.deadline ? dateLabel(job.deadline) + ' 마감' : '마감 미정'}</p></div>
        <div><span className={'autosave-state ' + overviewAutoSave.state}>{autoSaveLabel(overviewAutoSave.state)}</span>
          <button className="button small" onClick={() => overviewEditing ? overviewFormRef.current?.requestSubmit() : openOverviewEditor()}>{overviewEditing ? '편집 완료' : '공고 편집'}</button>
        </div>
      </div>
      {!overviewEditing && onCreateApplication && <div className="job-root-actions"><button className="button primary" disabled={creatingApplication} onClick={!overviewEditing && onCreateApplication}>{creatingApplication ? '처리 중…' : createApplicationLabel}</button></div>}
      {!overviewEditing && <JobLinks job={job} size="lg" onAddNotion={openOverviewEditor} />}
      <div className="job-editor-actions"><label className="button small file-button">파일 업로드<input hidden multiple type="file" accept="application/pdf,image/*" onChange={chooseFile} /></label></div>
      {overviewEditing ? <form ref={overviewFormRef} className="job-overview-edit" onSubmit={(event) => void finishOverview(event)} onChange={readOverview}>
        <div className="form-grid two"><label>회사명<input required name="company" defaultValue={job.company} /></label><label>직무명<input required name="role" defaultValue={job.role} /></label></div>
        <label>근무지역<input name="location" defaultValue={job.location || ''} placeholder="예: 서울 강남구 · 주 2회 재택" /></label>
        <label className="inline-check"><input type="checkbox" checked={alwaysOpen} onChange={(event) => setAlwaysOpen(event.target.checked)} /> 상시 채용 <small>마감일 없음 · 마감 우선순위 0점</small></label><div className="form-grid two"><label>마감 일시<DateTimeInput name="deadline" ariaLabel="공고 마감 일시" defaultValue={job.deadline} disabled={alwaysOpen} /></label><label>공고 URL<input name="url" type="url" defaultValue={job.url} placeholder="https://..." /></label><label>노션 URL<input name="notionUrl" type="url" defaultValue={job.notionUrl || ''} placeholder="https://www.notion.so/..." /></label></div>
        <label>공고 내용<textarea name="description" rows={14} defaultValue={job.description} /></label>
        <div className="job-overview-edit-actions"><span className={`autosave-state ${overviewAutoSave.state}`}>{overviewDraft && !(overviewDraft.company && overviewDraft.role) ? '회사명과 직무명을 입력하면 저장돼요' : autoSaveLabel(overviewAutoSave.state)}</span><button className="button primary">완료</button></div>
      </form> : <section className="job-overview" tabIndex={0} onPaste={(event) => void pasteImage(event)}>
        <article className="job-overview-section"><div className="section-head"><h2>공고 내용</h2>{job.url && <a href={job.url} target="_blank" rel="noreferrer">원문 열기 ↗</a>}</div><p>{job.description || '저장된 공고 내용이 없습니다.'}</p></article>
        {!!job.skills.length && <article className="job-overview-section"><h2>핵심 키워드</h2><div className="tag-row">{job.skills.map((skill) => <span className="tag" key={skill}>{skill}</span>)}</div></article>}
        {!!attachmentIds.length && <div className="job-overview-images">{attachmentIds.map((id) => { const file = localAttachments.find((item) => item.id === id && item.type.startsWith('image/')); return file ? <img key={id} src={api.fileUrl(id)} alt={file.name} /> : null; })}</div>}
        <div className="paste-image-hint">이미지를 복사한 뒤 이 영역을 클릭하고 Ctrl+V 하면 바로 첨부됩니다.</div>
      </section>}
      {(job.pages?.length || job.pageContent || job.pageHtml) ? <section className="folio-settings">
        <h2>이전 공고 메모</h2>
        <pre>{job.pageContent || job.pageHtml}</pre>
        <StoredPages pages={job.pages || []} files={localAttachments} />
      </section> : null}
      <section className={`job-attachments job-file-dropzone ${draggingFiles ? 'dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDraggingFiles(true); }} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false); }} onDrop={(event) => void dropFiles(event)}><div><strong>첨부 파일</strong><small>PDF·이미지를 여기에 드래그하거나 파일 업로드를 누르세요. 파일당 최대 100MB</small></div><div>{attachmentIds.map((id) => { const file = localAttachments.find((item) => item.id === id); return file ? <article key={id}><span>{file.type === 'application/pdf' ? 'PDF' : 'IMG'}</span><div><b>{file.name}</b><small>{Math.ceil(file.size / 1024)}KB</small></div><a href={api.fileUrl(file.id)} target="_blank" rel="noreferrer">열기</a><button onClick={() => void renameAttachment(file)}>이름 변경</button><button onClick={() => void persistAttachmentIds(attachmentIds.filter((item) => item !== id))}>연결 해제</button></article> : null; })}{!attachmentIds.length && <p>PDF 또는 이미지를 이곳에 놓으세요.</p>}</div></section>
    </main>
  </div>;
}
