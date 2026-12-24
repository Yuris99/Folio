import { api } from '../api';
import { PageHead } from '../components/Common';
import type { Workspace } from '../types';

export function SettingsPage({ workspace }: { workspace: Workspace }) {
  return <>
    <PageHead title="설정" description="저장된 자료를 확인하고 내보냅니다." />
    <section className="card folio-settings">
      <h2>전체 내보내기</h2>
      <p>이전 메모와 상담, 지원 문서, 할 일도 포함됩니다. 첨부는 목록만 들어갑니다.</p>
      <a className="button" href={api.exportUrl()} download>JSON 저장</a>
    </section>
    <section className="card folio-settings">
      <h2>기존 메모 · {workspace.vaultNotes.length}건</h2>
      {workspace.vaultNotes.length === 0 && <p>보관된 메모가 없습니다.</p>}
      {workspace.vaultNotes.map(note => <details key={note.id}>
        <summary>{note.title}</summary>
        <small>읽기 전용 · {note.updatedAt || note.createdAt}</small>
        <pre>{note.content}</pre>
      </details>)}
    </section>
  </>;
}
