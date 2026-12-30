import { useState } from 'react';
import type { Mutation } from '../hooks/useFolio';
import { api } from '../api';
import { PageHead } from '../components/Common';
import type { Workspace } from '../types';

export function SettingsPage({ workspace, mutate, onDeleteAccount }: { workspace: Workspace; mutate: Mutation; onDeleteAccount: () => Promise<void> }) {
  const [form, setForm] = useState(workspace.preferences);
  const [busy, setBusy] = useState(false);
  const changed = form.scoring !== workspace.preferences.scoring || form.stages !== workspace.preferences.stages;
  return <>
    <PageHead title="설정" description="저장된 자료를 확인하고 내보냅니다." />
    <section className="card folio-settings">
      <h2>지원 양식</h2>
      <div className="form-grid two">
        <label>우선순위 평가<select value={form.scoring} onChange={event => setForm({ ...form, scoring: event.target.value === 'off' ? 'off' : 'junior' })}>
          <option value="off">평가 안 함</option><option value="junior">신입 개발자</option>
        </select></label>
        <label>채용 단계<select value={form.stages} onChange={event => setForm({ ...form, stages: event.target.value === 'simple' ? 'simple' : 'korean' })}>
          <option value="simple">간단 지원</option><option value="korean">한국 공채</option>
        </select></label>
      </div>
      <p>평가를 끄면 점수와 등급을 숨깁니다. 채용 양식은 추가할 단계의 선택지만 바꿉니다. 기존 기록은 유지됩니다.</p>
      <button className="button primary" disabled={busy || !changed} onClick={async () => {
        setBusy(true);
        try { await mutate('지원 양식 저장', () => api.savePreferences(form)); }
        catch { /* The layout displays the error. */ }
        finally { setBusy(false); }
      }}>{busy ? '저장 중' : '양식 저장'}</button>
    </section>
    <section className="card folio-settings">
      <h2>전체 내보내기</h2>
      <p>JSON은 내 기록을 따로 읽기 위한 파일이에요. 채팅 가져오기로 복원할 수 없어요.</p>
      <p>커리어 순서와 지원별 선택, 이전 메모와 상담, 지원 문서, 할 일도 포함됩니다. 첨부는 목록만 들어갑니다.</p>
      <a className="button" href={api.exportUrl()} download>JSON 저장</a>
      <details>
        <summary>다른 PC로 옮기거나 백업하려면</summary>
        <p>같은 서버라면 다른 PC에서 같은 계정으로 접속하세요. 로컬 데모는 그 설치에서만 보입니다.</p>
        <p>서버를 옮기는 관리자는 실행을 멈추고 데이터 폴더 전체를 별도 보관하세요. 기본 폴더는 .data이고 db.json과 uploads 폴더가 함께 필요합니다.</p>
        <p>새 서버의 빈 폴더에서 같은 버전으로 열고 기록 수와 첨부를 확인하세요. 백업에 다른 사람의 자료와 인증 정보도 들어 있으니 공유하지 마세요.</p>
      </details>
    </section>
    {workspace.vaultNotes.length>0 && <section className="card folio-settings">
      <h2>기존 메모 · {workspace.vaultNotes.length}건</h2>
      {workspace.vaultNotes.map(note => <details key={note.id}>
        <summary>{note.title}</summary>
        <small>읽기 전용 · {note.updatedAt || note.createdAt}</small>
        <pre>{note.content}</pre>
      </details>)}
    </section>}
    {workspace.consultations.length > 0 && <section className="card folio-settings">
      <h2>기존 상담 · {workspace.consultations.length}건</h2>
      {workspace.consultations.map(item => <details key={item.id}>
        <summary>{item.title || item.date || '상담 기록'}</summary>
        <small>{['읽기 전용', item.date, item.organization, item.consultant, item.relatedCompany, item.relatedRole].filter(Boolean).join(' · ')}</small>
        {item.summary && <pre>{item.summary}</pre>}
        {item.qna?.map((entry, index) => <div key={index}>
          <strong>{entry.question}</strong>
          <pre>{entry.answer}</pre>
        </div>)}
        {item.insights?.length > 0 && <pre>{item.insights.join('\n')}</pre>}
        {item.actionItems?.length > 0 && <pre>{item.actionItems.join('\n')}</pre>}
        {item.transcript && <><strong>상담 원문</strong><pre>{item.transcript}</pre></>}
        {workspace.attachments.filter(file => item.attachmentIds?.includes(file.id)).map(file =>
          <p key={file.id}><a href={api.fileUrl(file.id)} target="_blank" rel="noreferrer">{file.name}</a></p>)}
      </details>)}
    </section>}
    {workspace.docs.length > 0 && <section className="card folio-settings">
      <h2>기존 지원 문서 · {workspace.docs.length}건</h2>
      {workspace.docs.map(doc => {
        const job = workspace.jobs.find(item => item.id === doc.jobId);
        return <details key={doc.id}>
          <summary>{doc.title || '지원 문서'}</summary>
          <small>{['읽기 전용', job?.company, job?.role, doc.updatedAt || doc.createdAt].filter(Boolean).join(' · ')}</small>
          <pre>{doc.content}</pre>
          {doc.warnings?.map((warning, index) => <p key={index}>{warning}</p>)}
        </details>;
      })}
    </section>}
    <section className="card folio-settings">
      <h2>계정 탈퇴</h2>
      <p>계정과 첨부를 포함한 모든 자료를 삭제합니다. 복구할 수 없습니다.</p>
      <button type="button" className="button danger-text" disabled={busy} onClick={async () => {
        if (window.prompt('계정과 모든 데이터를 삭제합니다. 계속하려면 “탈퇴”를 입력하세요.') !== '탈퇴') return;
        setBusy(true);
        try { await onDeleteAccount(); }
        catch (error) { window.alert(error instanceof Error ? error.message : '탈퇴하지 못했습니다.'); }
        finally { setBusy(false); }
      }}>계정 탈퇴</button>
    </section>
  </>;
}
