import { useEffect, useRef, useState } from 'react';
import { api, type WatchCompanyPayload } from '../api';
import { EmptyState, PageHead } from '../components/Common';
import { Modal } from '../components/Modal';
import type { Mutation } from '../hooks/useFolio';
import { isClosedRecommendation, isRegisteredRecommendation } from '../recommendations';
import type { DiscoveredJob, View, WatchCompany, Workspace } from '../types';
import { dateLabel } from '../utils';
import { isNewWatchPosting, newWatchPostings } from '../watch';

const timeLabel = (value: string) => value ? new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
const splitList = (value: string) => [...new Set(value.split(/[,\n]/).map(item => item.trim()).filter(Boolean))];
const errorText = (error: unknown) => error instanceof Error ? error.message : '요청을 처리하지 못했습니다.';

function postingState(item: DiscoveredJob, seenAt: string) {
  if (item.hidden) return { label: '거절함', tone: 'muted' };
  if (isRegisteredRecommendation(item)) return { label: '등록함', tone: 'done' };
  if (isClosedRecommendation(item)) return { label: '마감', tone: 'muted' };
  if (isNewWatchPosting(item, seenAt)) return { label: '새 공고', tone: 'new' };
  return { label: item.watchAlert ? '결정 대기' : '다른 직무', tone: item.watchAlert ? 'pending' : 'muted' };
}
// New postings first, then ones waiting for a decision, then other roles and decided or closed ones.
const stateOrder = ['new', 'pending', 'done', 'muted'];
const byState = (seenAt: string) => (a: DiscoveredJob, b: DiscoveredJob) => stateOrder.indexOf(postingState(a, seenAt).tone) - stateOrder.indexOf(postingState(b, seenAt).tone) || (b.discoveredAt || '').localeCompare(a.discoveredAt || '');

export function WatchPage({ workspace, navigate, mutate }: { workspace: Workspace; navigate: (view: View) => void; mutate: Mutation }) {
  // Keep the "new" marks for this visit even after the server records that the list was opened.
  const [seenAt] = useState(workspace.watchSeenAt);
  const [editing, setEditing] = useState<WatchCompany | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const marked = useRef(false);
  const newCount = newWatchPostings(workspace, seenAt).length;

  useEffect(() => {
    if (marked.current || !newWatchPostings(workspace).length) return;
    marked.current = true;
    void mutate('새 공고 확인', api.markWatchSeen).catch(() => { marked.current = false; });
  }, [workspace, mutate]);

  function openPosting(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('posting', id);
    window.history.replaceState(null, '', url);
    navigate('recommendations');
  }
  async function save(value: WatchCompanyPayload) {
    setBusy(true); setError('');
    try {
      if (editing && editing !== 'new') await mutate('관심 기업 수정', () => api.updateWatchCompany(editing.id, value));
      else await mutate('관심 기업 추가', () => api.createWatchCompany(value));
      setEditing(null);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function remove(item: WatchCompany) {
    if (!window.confirm(`“${item.name}”을(를) 관심 기업에서 뺄까요? 이미 들어온 추천 공고는 그대로 남습니다.`)) return;
    try { await mutate('관심 기업 삭제', () => api.deleteWatchCompany(item.id)); }
    catch (cause) { setError(errorText(cause)); }
  }

  const freshCount = (company: WatchCompany) => workspace.discovery.items.filter(item => item.watchId === company.id && isNewWatchPosting(item, seenAt)).length;
  // Companies with new postings come first; otherwise the most recently added.
  const companies = [...workspace.watchCompanies].sort((a, b) => freshCount(b) - freshCount(a));
  return <>
    <PageHead title="관심 기업" description="지켜볼 회사를 넣어 두면 연결된 AI가 채용 페이지를 확인해 새 공고를 추천 공고에 넣습니다. 새 공고는 이 화면과 홈, 메뉴에 표시됩니다." actions={<button className="button primary" onClick={() => { setError(''); setEditing('new'); }}>+ 관심 기업</button>} />
    <div className="watch-howto">
      <div><strong>{newCount ? `새 공고 ${newCount}개가 들어왔어요.` : 'AI에게 새 공고 확인을 맡기세요.'}</strong>
        <span>Claude Code에서 <code>/mcp__folio__check_watch_companies</code>를 부르거나 “Folio 관심 기업 새 공고 확인해 줘”라고 말하면 됩니다. 매일 정해진 시간에 돌리도록 예약해 둘 수도 있어요.</span></div>
      <button className="button" onClick={() => navigate('imports')}>AI 연결하기</button>
    </div>
    {error && !editing && <p className="discovery-notice error" role="alert">{error}</p>}
    {companies.length ? <div className="watch-grid">{companies.map(company => {
      const postings = workspace.discovery.items.filter(item => item.watchId === company.id && !item.suppressed).sort(byState(seenAt));
      const fresh = postings.filter(item => isNewWatchPosting(item, seenAt)).length;
      return <article className="card watch-card" key={company.id}>
        <div className="watch-card-head">
          <div><h2>{company.name}{fresh > 0 && <span className="watch-new">새 공고 {fresh}</span>}</h2>{company.aliases.length > 0 && <small>다른 이름: {company.aliases.join(', ')}</small>}</div>
          <div className="watch-card-actions"><button className="text-button" onClick={() => { setError(''); setEditing(company); }}>수정</button><button className="text-button danger" onClick={() => void remove(company)}>빼기</button></div>
        </div>
        <div className="tag-row">{company.roles.length ? company.roles.map(role => <span className="tag" key={role}>{role}</span>) : <span className="tag">모든 직무</span>}</div>
        <p className="watch-meta">{company.careersUrl ? <a href={company.careersUrl} target="_blank" rel="noreferrer">채용 페이지 ↗</a> : <span>채용 페이지 미등록 · AI가 찾아봅니다</span>}
          <span>{company.lastCheckedAt ? `마지막 확인 ${timeLabel(company.lastCheckedAt)}${company.lastCheckedBy ? ` · ${company.lastCheckedBy}` : ''}${company.lastCheckNote ? ` · ${company.lastCheckNote}` : ''}` : '아직 확인하지 않았어요'}</span></p>
        {company.note && <p className="watch-note">{company.note}</p>}
        {postings.length ? <ul className="watch-postings">{postings.slice(0, 5).map(item => { const state = postingState(item, seenAt); return <li key={item.id}>
          <button onClick={() => openPosting(item.id)}><span className={`watch-state ${state.tone}`}>{state.label}</span><b>{item.title}</b><small>{item.deadline ? `${dateLabel(item.deadline)} 마감` : item.alwaysOpen ? '상시' : ''}</small></button>
        </li>; })}{postings.length > 5 && <li className="watch-more">외 {postings.length - 5}개는 추천 공고에서 볼 수 있어요.</li>}</ul>
          : <p className="watch-empty">아직 들어온 공고가 없어요.</p>}
      </article>;
    })}</div> : <EmptyState title="관심 기업이 없습니다." description="회사 이름과 채용 페이지를 넣어 두면, AI가 확인할 때 그 회사의 새 공고를 찾아 알려 줍니다." action={<button className="button" onClick={() => setEditing('new')}>+ 관심 기업</button>} />}
    {editing && <WatchForm company={editing === 'new' ? null : editing} busy={busy} error={error} onClose={() => { setEditing(null); setError(''); }} onSave={value => void save(value)} />}
  </>;
}

function WatchForm({ company, busy, error, onClose, onSave }: { company: WatchCompany | null; busy: boolean; error: string; onClose: () => void; onSave: (value: WatchCompanyPayload) => void }) {
  const [draft, setDraft] = useState({ name: company?.name || '', aliases: company?.aliases.join(', ') || '', roles: company?.roles.join(', ') || '', careersUrl: company?.careersUrl || '', note: company?.note || '' });
  const set = (key: keyof typeof draft) => (event: { target: { value: string } }) => setDraft(current => ({ ...current, [key]: event.target.value }));
  return <Modal title={company ? `${company.name} 수정` : '관심 기업 추가'} kicker="새 공고를 지켜볼 회사" wide onClose={onClose}>
    <form className="discovery-settings" onSubmit={event => { event.preventDefault(); onSave({ name: draft.name.trim(), aliases: splitList(draft.aliases), roles: splitList(draft.roles), careersUrl: draft.careersUrl.trim(), note: draft.note.trim() }); }}>
      <div className="add-posting-grid">
        <label>회사명 <small>(필수)</small><input required value={draft.name} onChange={set('name')} maxLength={100} autoComplete="organization" placeholder="예: 카카오" /></label>
        <label>다른 이름 <small>(쉼표로 구분)</small><input value={draft.aliases} onChange={set('aliases')} placeholder="예: Kakao, 카카오 주식회사" /></label>
        <label className="span-2">볼 직무 <small>(쉼표로 구분 · 비우면 모든 공고를 알려 줍니다)</small><input value={draft.roles} onChange={set('roles')} placeholder="예: 백엔드, 서버, Java" /></label>
        <label className="span-2">채용 페이지 <small>(선택 · 비우면 AI가 찾아봅니다)</small><input type="url" value={draft.careersUrl} onChange={set('careersUrl')} placeholder="https://careers.example.com" /></label>
      </div>
      <label>메모<textarea value={draft.note} onChange={set('note')} rows={3} maxLength={1000} placeholder="예: 신입 공채는 보통 9월에 열림" /></label>
      {error && <p className="discovery-notice error" role="alert">{error}</p>}
      <div className="discovery-detail-actions"><button type="button" className="button" onClick={onClose}>취소</button><button className="button primary" disabled={busy || !draft.name.trim()}>{busy ? '저장 중…' : company ? '저장' : '추가'}</button></div>
    </form>
  </Modal>;
}
