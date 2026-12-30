import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { EmptyState, PageHead } from '../components/Common';
import { InterviewPrep } from '../components/InterviewPrep';
import { InterviewModal } from '../components/InterviewModal';
import type { Mutation } from '../hooks/useFolio';
import type { Interview, View, Workspace } from '../types';
import { scheduleWorkspace, dateLabel } from '../utils';

type Editor = { item?: Interview; jobId?: string };

function interviewWhen(value: string) {
  if (!value) return '날짜 미정';
  const date = new Date(value.includes('T') ? value : value + 'T00:00');
  if (Number.isNaN(date.getTime())) return '날짜 확인 필요';
  const today = new Date();
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const remaining = (day(date) - day(today)) / 86400000;
  return remaining < 0 ? '지난 일정' : remaining === 0 ? '오늘' : 'D-' + remaining;
}

export function InterviewsPage({ workspace: fullWorkspace, navigate, mutate }: { workspace: Workspace; navigate: (view: View) => void; mutate: Mutation }) {
  const workspace = useMemo(() => scheduleWorkspace(fullWorkspace), [fullWorkspace]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [warning, setWarning] = useState('');
  const options = useMemo(() => {
    const tracked = new Set(workspace.applications.map(application => application.jobId));
    return workspace.jobs.filter(job => tracked.has(job.id) && job.company?.trim() && job.role?.trim());
  }, [workspace]);
  const visible = new Set(workspace.interviews.map(item => item.id));
  const excluded = fullWorkspace.interviews.filter(item => !visible.has(item.id));

  useEffect(() => {
    const url = new URL(window.location.href);
    const jobId = url.searchParams.get('fromJob');
    const interviewId = url.searchParams.get('interview');
    if (!jobId && !interviewId) return;
    url.searchParams.delete('fromJob');
    url.searchParams.delete('interview');
    window.history.replaceState(null, '', url);
    const item = workspace.interviews.find(row => row.id === interviewId);
    if (item) setEditor({ item });
    else if (jobId && options.some(job => job.id === jobId)) setEditor({ jobId });
  }, [workspace, options]);

  async function syncCalendar() {
    setWarning('');
    try {
      if (!(await api.calendarStatus()).connected) return;
      if (!(await api.syncGoogleCalendar()).failed) return;
    } catch { /* Folio 저장은 이미 끝났습니다. */ }
    setWarning('면접 기록은 저장됐지만 Google Calendar에 반영하지 못했습니다. 일정에서 다시 동기화하세요.');
  }

  async function remove(id: string) {
    if (!window.confirm('이 면접 일정을 삭제할까요?')) return;
    await mutate('면접 일정 삭제', () => api.deleteInterview(id));
    void syncCalendar();
  }

  function row(item: Interview) {
    return <div className="interview-row" key={item.id}>
      <div className="interview-date"><b>{dateLabel(item.date)}</b><br />{interviewWhen(item.date)}</div>
      <div className="interview-copy">
        <h3>{item.company} · {item.type}</h3>
        <p>{item.role}</p>
        <InterviewPrep item={item} jobs={workspace.jobs} applications={workspace.applications}/>
        {item.memo && <p className="interview-memo">{item.memo}</p>}
      </div>
      <div className="interview-actions">
        <button className="button small" onClick={() => setEditor({ item })}>수정</button>
        <button className="row-menu" aria-label={`${item.company} 면접 일정 삭제`} onClick={() => void remove(item.id).catch(() => undefined)}>×</button>
      </div>
    </div>;
  }

  return <>
    <PageHead kicker="INTERVIEWS" title="면접" description="일정과 준비물, 받은 질문을 기록하세요." actions={<button className="button primary" onClick={() => setEditor({})}>+ 일정 추가</button>} />
    {warning && <p className="calendar-sync-state error" role="status">{warning}</p>}
    <article className="card">
      <div className="section-head"><h2>면접 일정</h2><button className="text-button" onClick={() => navigate('calendar')}>달력 보기 →</button></div>
      {workspace.interviews.map(row)}
      {!workspace.interviews.length && <EmptyState title={excluded.length ? '달력에 표시할 면접이 없습니다.' : '등록된 면접 일정이 없습니다.'} description={options.length ? '지원 중인 회사와 직무를 골라 면접 일정을 추가해 보세요.' : '회사와 직무, 면접 일시를 입력하면 달력에도 표시됩니다.'} action={<button className="button primary" onClick={() => setEditor({})}>{excluded.length ? '새 일정 추가' : '첫 일정 추가'}</button>} />}
      {excluded.length > 0 && <details className="interview-excluded">
        <summary>불합격 처리로 달력에서 제외된 기록 {excluded.length}건</summary>
        {excluded.map(row)}
      </details>}
    </article>
    {editor && <InterviewModal item={editor.item} jobs={options} initialJobId={editor.jobId} mutate={mutate}
      onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void syncCalendar(); }} />}
  </>;
}
