import { useEffect, useMemo, useState } from 'react';
import { draftLink, interestDecision, type DecisionPayload } from '../applicationFlow';
import { api } from '../api';
import { EmptyState, PageHead } from '../components/Common';
import { DateInput } from '../components/DateInput';
import { Modal } from '../components/Modal';
import { WatchCompanies } from '../components/WatchCompanies';
import { PriorityEditor, type PriorityInput } from '../components/PriorityEditor';
import { DecisionNotice, RecommendationDecisionModal, type DecisionKind } from '../components/RecommendationDecision';
import { FactList, KeyLine, RecommendationDetail, ScoreMark, TagEditor, TagList } from '../components/RecommendationDetail';
import { isClosedRecommendation as isClosed, isRegisteredRecommendation as isRegistered, matchesRecommendationTab, recommendationReason, recommendationScore, recommendationTabs as tabs } from '../recommendations';
import type { Mutation } from '../hooks/useFolio';
import type { DiscoveredJob, DiscoveryStatus, PostingCompanyInfo, PostingDetails, PostingFacts, View, Workspace } from '../types';

function timeLabel(value?: string) {
  return value && !Number.isNaN(Date.parse(value)) ? new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
}
function sourceLabel(item: DiscoveredJob) {
  if (item.recommendation?.by) return item.recommendation.by;
  const source = item.sources[0]?.source;
  return source === 'bot' ? '봇 추천' : source === 'manual' ? '직접 추가' : '이전 수집';
}

export function RecommendationsPage({ workspace, navigate, mutate }: { workspace: Workspace; navigate: (view: View, params?: Record<string,string>) => void; mutate: Mutation }) {
  const [status, setStatus] = useState<DiscoveryStatus | null>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>('추천');
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [sort, setSort] = useState('recent');
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get('posting') || '');
  const [watchOpen, setWatchOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('watch') || params.get('view') === 'watch';
  });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<{ item: DiscoveredJob; kind: DecisionKind; editing?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<DiscoveredJob | null>(null);
  const [message, setMessage] = useState('');
  const [savedId, setSavedId] = useState('');
  const [error, setError] = useState('');
  const items = status?.items || workspace.discovery.items;
  const selected = items.find(item => item.id === selectedId && !item.suppressed);

  function closePosting() {
    setSelectedId('');
    const url = new URL(window.location.href);
    url.searchParams.delete('posting');
    window.history.replaceState(null, '', url);
  }

  useEffect(() => {
    const onPopState = () => setSelectedId(new URLSearchParams(window.location.search).get('posting') || '');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let active = true;
    setStatus(null);
    const refresh = () => api.discoveryStatus().then(value => { if (active) setStatus(value); }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : '추천 공고를 불러오지 못했습니다.'); });
    void refresh();
    // Postings a bot adds appear without a full reload.
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [workspace.discovery]);

  const eligible = items.filter(item => !item.suppressed);
  const inTab = eligible.filter(item => matchesRecommendationTab(item, tab));
  // Tags used in this tab, most used first, for the filter bar; every tag for suggestions.
  const tagCounts = new Map<string, number>();
  for (const item of inTab) for (const tag of item.tags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  const tabTags = [...tagCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
  const allTags = [...new Set(eligible.flatMap(item => item.tags || []))];
  const visible = useMemo(() => inTab.filter(item => (!tagFilter || (item.tags || []).includes(tagFilter)) && (!query.trim() || `${item.company} ${item.title} ${item.description} ${recommendationReason(item)} ${item.companyInfo?.summary || ''} ${(item.tags || []).join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
    .sort((a, b) => sort === 'fit' ? recommendationScore(b) - recommendationScore(a) : sort === 'deadline' ? (a.deadline || '9999').localeCompare(b.deadline || '9999') : (b.publishedAt || b.discoveredAt).localeCompare(a.publishedAt || a.discoveredAt)), [items, query, tab, sort, tagFilter]);

  async function perform<T>(label: string, action: () => Promise<T>, success?: (value: T) => void) {
    setBusy(true); setError(''); setMessage(''); setSavedId('');
    try {
      const result = await mutate(label, action);
      success?.(result);
      try { setStatus(await api.discoveryStatus()); }
      catch { setStatus(null); setError('저장했지만 목록을 갱신하지 못했어요. 다시 저장하기 전에 새로고침해 주세요.'); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했습니다.'); }
    finally { setBusy(false); }
  }

  function decidePosting(item: DiscoveredJob, value: DecisionPayload) {
    const label = value.replaceDetails ? '이유 수정' : value.decision === 'rejected' ? '공고 거절' : '지원 추가';
    void perform(label, () => api.decideDiscoveredJob(item, value), result => {
      setDeciding(null);
      if (selectedId === item.id) closePosting();
      if (value.replaceDetails) return setMessage('이유를 수정했습니다.');
      if(value.decision==='registered')setSavedId(result.application?.id || '');
      setMessage(value.decision === 'rejected' ? '거절함으로 옮겼습니다. 거절 이유는 거절함에 남고, 거기서 되돌릴 수 있습니다.' : '지원 관리에 \'관심\' 단계로 추가했습니다. 공고와 추천 사유·평가도 함께 옮겼습니다.');
    });
  }

  function restorePosting(item: DiscoveredJob) {
    void perform('거절 취소', () => api.restoreDiscoveredJob(item), () => setMessage('거절을 취소하고 추천 목록으로 되돌렸습니다.'));
  }

  function removePosting(item: DiscoveredJob) {
    void perform('추천 공고 삭제', () => api.deleteDiscoveredJob(item.id), () => {
      setDeleting(null);
      if (selectedId === item.id) closePosting();
      setMessage('추천 공고를 삭제했습니다. 같은 공고는 다시 추천되지 않습니다.');
    });
  }

  function watchCompany(item: DiscoveredJob) {
    void perform('관심 기업 추가', () => api.createWatchCompany({ name: item.company.trim(), aliases: [], roles: [], careersUrl: '', note: `추천 공고 "${item.title}"에서 추가` }),
      () => setMessage(`관심 기업에 추가했습니다: ${item.company}. 새 공고가 들어오면 관심 기업 화면에 표시됩니다.`));
  }

  function saveTags(item: DiscoveredJob, tags: string[]) {
    void perform('태그 변경', () => api.setDiscoveredJobTags(item.id, tags));
  }

  function watchAction(item: DiscoveredJob, inDetail = false) {
    if (!item.company.trim()) return null;
    if (item.watchId) return <span className={`watch-on ${inDetail ? 'in-detail' : ''}`}>★ 관심 기업</span>;
    return <button className={inDetail ? 'button' : 'discovery-watch'} disabled={busy} aria-label={`${item.company} 관심 기업에 추가`} onClick={() => watchCompany(item)}>☆ 관심 기업</button>;
  }

  function decisionActions(item: DiscoveredJob, inDetail = false) {
    const cls = inDetail ? 'button ' : '';
    const label = `${item.company || '회사 미상'} · ${item.title}`;
    if (item.hidden) return <button className={inDetail ? 'button' : ''} disabled={busy} onClick={() => restorePosting(item)}>거절 취소</button>;
    if (isRegistered(item) && item.applicationId) return <button className={`${cls}decision-done-link`} onClick={() => navigate('applications', {edit:item.applicationId!,section:'memo'})}>지원서 보기 →</button>;
    const add = <button className={`${cls}${inDetail ? 'primary' : 'decision-register'}`} disabled={busy || isClosed(item)} aria-label={label+(inDetail?' 관심 저장 옵션':' 관심 저장')} onClick={() => { setError(''); if(inDetail)setDeciding({ item, kind:'registered' }); else decidePosting(item,interestDecision); }}>{inDetail?'관심 저장 옵션':'관심 저장'}</button>;
    if (isRegistered(item)) return add;
    return <><button className={`${cls}discovery-delete`} disabled={busy} aria-label={`${label} 거절`} onClick={() => { setError(''); setDeciding({ item, kind: 'rejected' }); }}>거절</button>{add}</>;
  }

  return <>
    <PageHead title="추천 공고" description="직접 추가하거나 연결한 AI가 보낸 공고를 검토하세요. 등록하면 지원 관리와 공고보관함에 함께 저장됩니다." actions={<button className="button primary" onClick={() => setAdding(true)}>+ 공고 추가</button>} />
    <section className="watch-fold">
      <button className="button" aria-expanded={watchOpen} onClick={() => {
        const url = new URL(window.location.href);
        if (watchOpen) url.searchParams.delete('watch'); else url.searchParams.set('watch', '1');
        window.history.replaceState(null, '', url);
        setWatchOpen(!watchOpen);
      }}>관심 기업 {workspace.watchCompanies.length}곳 {watchOpen ? '접기' : '관리'}</button>
      {watchOpen && <WatchCompanies workspace={workspace} navigate={navigate} mutate={mutate} openPosting={setSelectedId} />}
    </section>
    {message && <p className="discovery-notice" role="status">{message} {savedId && <button className="button small" onClick={()=>navigate('applications',draftLink(savedId))}>지원서 작성</button>}</p>}
    {error && !selected && !deciding && !adding && !deleting && <DecisionNotice message={error} />}
    <div className="discovery-toolbar"><div className="section-tabs discovery-tabs">{tabs.map(value => <button key={value} className={tab === value ? 'active' : ''} aria-pressed={tab === value} onClick={() => { setError(''); setTab(value); }}>{value}<small>{eligible.filter(item => matchesRecommendationTab(item, value)).length}</small></button>)}</div><label className="application-search"><span aria-hidden="true">⌕</span><input aria-label="추천 공고 검색" placeholder="회사·직무·사유 검색" value={query} onChange={event => setQuery(event.target.value)} /></label><select aria-label="추천 공고 정렬" value={sort} onChange={event => setSort(event.target.value)}><option value="recent">최근 추가순</option><option value="fit">추천순</option><option value="deadline">마감 임박순</option></select></div>
    {(tabTags.length > 0 || tagFilter) && <div className="tag-filter" role="group" aria-label="태그로 거르기"><span>태그</span>{tagFilter && !tagCounts.has(tagFilter) && <button className="active" aria-pressed onClick={() => setTagFilter('')}>#{tagFilter} 0</button>}{tabTags.map(([tag, count]) => <button key={tag} className={tagFilter === tag ? 'active' : ''} aria-pressed={tagFilter === tag} onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}>#{tag} <small>{count}</small></button>)}{tagFilter && <button className="tag-filter-clear" onClick={() => setTagFilter('')}>× 거르기 해제</button>}</div>}
    <p className="discovery-caption">추천 탭에는 아직 결정하지 않은 진행 중 공고만 보입니다. 이전에 불합격하거나 보관한 공고는 추천에서 제외합니다. 필요 없어진 공고는 삭제하세요.</p>
    {visible.length ? <div className="rl-list">{visible.map(item => { const reason = recommendationReason(item); return <article className="rl-item" key={item.id}>
      <button className="rl-main" onClick={() => { setError(''); setSelectedId(item.id); }}>
        <ScoreMark item={item} />
        <div className="rl-body">
          <p className="rl-company"><b>{item.company || '기업명 확인 필요'}</b>{item.watchId && <span className="watch-star" aria-label="관심 기업"> ★</span>}{item.companyInfo?.summary && <span className="rl-summary">{item.companyInfo.summary}</span>}</p>
          <h2 className="rl-title">{item.title}</h2>
          <KeyLine item={item} />
          {(isClosed(item) || item.hidden) && <div className="tag-row">{isClosed(item) && <span className="tag discovery-closed">마감됨</span>}{item.hidden && <span className="tag discovery-closed">거절함</span>}</div>}
          {reason ? <p className="rl-reason">{reason}</p> : <p className="rl-reason rl-muted">{item.description ? item.description.slice(0, 140) : '추천 사유가 없어요. 원문에서 조건을 확인해 주세요.'}</p>}
          {item.recommendation?.concerns && <p className="rl-concern"><span>확인할 점</span>{item.recommendation.concerns}</p>}
          <TagList tags={item.tags} />
          {item.decision && <DecisionNote item={item} />}
        </div>
        <FactList item={item} rows={['pay', 'deadline', 'rating', 'fit']} />
      </button>
      <div className="rl-actions"><a href={item.url} target="_blank" rel="noreferrer">원문 ↗</a>{watchAction(item)}<button className="discovery-remove" disabled={busy} aria-label={`${item.company || '회사 미상'} · ${item.title} 삭제`} onClick={() => { setError(''); setDeleting(item); }}>삭제</button>
        <small className="rl-source">{sourceLabel(item)} · {timeLabel(item.discoveredAt)} 추가</small>
        <span className="rl-decide">{decisionActions(item)}</span>
      </div>
    </article>; })}</div> : <EmptyState title={tagFilter ? `#${tagFilter} 태그가 붙은 공고가 없습니다.` : query.trim() ? `'${query.trim()}'에 맞는 공고가 없습니다.` : tab === '거절함' ? '거절한 공고가 없습니다.' : tab === '등록함' ? '지원 관리에 추가한 공고가 없습니다.' : tab === '마감됨' ? '마감된 공고가 없습니다.' : '새 추천 공고가 없습니다.'} description={query.trim() ? '검색어를 바꾸거나 지워 보세요.' : tab === '추천' ? '찾은 공고를 추천 사유·평가와 함께 넣으면 이곳에 모입니다.' : '추천 탭에서 공고를 지원 관리에 추가하거나 거절하면 이곳에 모입니다.'} action={tab === '추천' && !query.trim() && <button className="button" onClick={() => setAdding(true)}>+ 공고 추가</button>} />}

    {adding && <AddPosting workspace={workspace} busy={busy} error={error} onClose={() => { setAdding(false); setError(''); }} onSave={value => void perform('공고 추가', () => api.addDiscoveredJob(value), result => { setAdding(false); setSelectedId(result.id); })} />}
    {selected && <Modal title={selected.title} kicker={selected.company || '공고 상세'} wide onClose={closePosting}>
      <RecommendationDetail item={selected} tagEditor={<TagEditor tags={selected.tags || []} suggestions={allTags} busy={busy} onChange={tags => saveTags(selected, tags)} />} sourceLine={`${sourceLabel(selected)} · ${timeLabel(selected.discoveredAt)} 추가`}
        actions={<><a className="button" href={selected.url} target="_blank" rel="noreferrer">원문 보기 ↗</a>{watchAction(selected, true)}<button className="button discovery-remove-button" disabled={busy} onClick={() => { setError(''); setDeleting(selected); }}>삭제</button><span className="discovery-detail-decide">
          {selected.decision?.decidedAt && <button className="button" disabled={busy} onClick={() => {
            if (!selected.decision) return;
            setError(''); setDeciding({ item: selected, kind: selected.decision.kind, editing: true });
          }}>이유 수정</button>}
          {decisionActions(selected, true)}</span></>}
        notice={<>{isClosed(selected) && <p className="discovery-notice">마감된 공고입니다.</p>}{selected.decision && <DecisionNote item={selected} />}{error && !deciding && !deleting && <DecisionNotice message={error} />}{message && <p className="discovery-notice" role="status">{message}</p>}</>} />
    </Modal>}
    {deciding && <RecommendationDecisionModal item={deciding.item} kind={deciding.kind} editing={deciding.editing} busy={busy} error={error} onClose={() => setDeciding(null)} onSubmit={value => decidePosting(deciding.item, value)} />}
    {deleting && <Modal title="추천 공고 삭제" kicker={`${deleting.company || '회사 확인 필요'} · ${deleting.title}`} compact onClose={() => setDeleting(null)}>
      <div className="discovery-settings">
        <p>이 추천 공고를 목록에서 지웁니다. 같은 공고는 봇이 다시 넣어도 보이지 않습니다.</p>
        <p className="discovery-caption">맞지 않아서 빼는 거라면 '거절'을 쓰세요. 거절 이유는 다음 추천에 반영되고, 나중에 되돌릴 수도 있습니다.{isRegistered(deleting) ? ' 이미 지원 관리에 추가한 기록은 그대로 남습니다.' : ''}</p>
        {error && <p className="discovery-notice error" role="alert">{error}</p>}
        <div className="discovery-detail-actions"><button type="button" className="button" onClick={() => setDeleting(null)}>취소</button><button className="button danger" disabled={busy} onClick={() => removePosting(deleting)}>{busy ? '삭제 중…' : '삭제하기'}</button></div>
      </div>
    </Modal>}
  </>;
}

function DecisionNote({ item }: { item: DiscoveredJob }) {
  const decision = item.decision;
  if (!decision || (decision.kind === 'rejected' && !item.hidden)) return null;
  const detail = [...decision.reasons, decision.note].filter(Boolean).join(' · ');
  if (decision.kind === 'registered' && !detail) return null;
  return <p className={`decision-note ${decision.kind}`}><strong>{decision.kind === 'rejected' ? '거절 이유' : '추가 이유'}</strong>{detail || '이유를 남기지 않았어요.'}</p>;
}

const emptyExtra = { tags: '', employmentNote: '', experienceType: '', experienceMin: '', experienceMax: '', score: '', concerns: '', summary: '', industry: '', size: '', salaryMin: '', salaryMax: '', salaryNote: '', employmentType: '', workStyle: '', workHours: '', matchedRequirements: '', missingRequirements: '', hiringProcess: '', openings: '', careerNote: '', jobplanetRating: '', blindRating: '', jobplanetUrl: '', blindUrl: '', duties: '', requirements: '', preferred: '', techStack: '' };
const splitLines = (value: string) => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
// Only filled fields are sent, so an empty form adds nothing.
function extraPayload(extra: typeof emptyExtra): { companyInfo?: PostingCompanyInfo; details?: PostingDetails; facts?: PostingFacts } {
  const facts: PostingFacts = {};
  if (extra.employmentNote.trim()) facts.employmentNote = extra.employmentNote.trim();
  if (extra.experienceType) facts.experienceType = extra.experienceType as PostingFacts['experienceType'];
  if (extra.experienceMin !== '') facts.experienceMin = Number(extra.experienceMin);
  if (extra.experienceMax !== '') facts.experienceMax = Number(extra.experienceMax);
  if (extra.salaryMin !== '') facts.salaryMin = Number(extra.salaryMin);
  if (extra.salaryMax !== '') facts.salaryMax = Number(extra.salaryMax);
  if (extra.employmentType) facts.employmentType = extra.employmentType as PostingFacts['employmentType'];
  for (const key of ['salaryNote', 'workStyle', 'workHours', 'openings', 'careerNote'] as const) if (extra[key].trim()) facts[key] = extra[key].trim();
  for (const key of ['matchedRequirements', 'missingRequirements', 'hiringProcess'] as const) if (splitLines(extra[key]).length) facts[key] = splitLines(extra[key]);
  const companyInfo: PostingCompanyInfo = {};
  for (const key of ['summary', 'industry', 'size', 'jobplanetUrl', 'blindUrl'] as const) if (extra[key].trim()) companyInfo[key] = extra[key].trim();
  if (extra.jobplanetRating !== '') companyInfo.jobplanetRating = Number(extra.jobplanetRating);
  if (extra.blindRating !== '') companyInfo.blindRating = Number(extra.blindRating);
  const details: PostingDetails = {};
  for (const key of ['duties', 'requirements', 'preferred'] as const) if (splitLines(extra[key]).length) details[key] = splitLines(extra[key]);
  const techStack = extra.techStack.split(/[,\n]/).map(item => item.trim()).filter(Boolean);
  if (techStack.length) details.techStack = techStack;
  const tags = extra.tags.split(/[,\n]/).map(tag => tag.trim().replace(/^#+/, '')).filter(Boolean);
  return { ...(tags.length ? { tags } : {}), ...(Object.keys(companyInfo).length ? { companyInfo } : {}), ...(Object.keys(details).length ? { details } : {}), ...(Object.keys(facts).length ? { facts } : {}) };
}

const emptyLevels: PriorityInput = { careerGrade: '', expectedGrade: '', careerLevel: 0, compensationLevel: 0, passLevel: 0, workLevel: 0 };

function AddPosting({ workspace, busy, error, onClose, onSave }: { workspace: Workspace; busy: boolean; error: string; onClose: () => void; onSave: (value: Parameters<typeof api.addDiscoveredJob>[0]) => void }) {
  const [draft, setDraft] = useState({ company: '', title: '', url: '', description: '', location: '', experience: '', deadline: '', reason: '', by: '' });
  const [levels, setLevels] = useState<PriorityInput>(emptyLevels);
  const [extra, setExtra] = useState(emptyExtra);
  const set = (key: keyof typeof draft) => (event: { target: { value: string } }) => setDraft(current => ({ ...current, [key]: event.target.value }));
  const setMore = (key: keyof typeof extra) => (event: { target: { value: string } }) => setExtra(current => ({ ...current, [key]: event.target.value }));
  return <Modal title="추천 공고 추가" kicker="봇이 찾았거나 직접 찾은 공고" wide onClose={onClose}><form className="discovery-settings" onSubmit={event => { event.preventDefault(); const { reason, by, ...posting } = draft; onSave({ ...posting, ...extraPayload(extra), recommendation: { reason, by: by.trim() || undefined, score: extra.score === '' ? undefined : Number(extra.score), concerns: extra.concerns.trim() || undefined, expectedGrade: levels.expectedGrade || undefined, careerLevel: levels.careerLevel || undefined, compensationLevel: levels.compensationLevel || undefined, passLevel: levels.passLevel || undefined, workLevel: levels.workLevel || undefined } }); }}>
    <div className="add-posting-grid">
      <label>회사명<input value={draft.company} onChange={set('company')} autoComplete="organization" /></label>
      <label>공고 제목 <small>(필수)</small><input required value={draft.title} onChange={set('title')} /></label>
      <label className="span-2">공고 URL <small>(필수)</small><input required type="url" value={draft.url} onChange={set('url')} placeholder="https://" /></label>
      <label>근무 지역<input value={draft.location} onChange={set('location')} placeholder="예: 서울 강남" /></label>
      <label>경력 조건<input value={draft.experience} onChange={set('experience')} placeholder="예: 신입·경력 무관" /></label>
      <label>마감일<DateInput type="date" value={draft.deadline} onChange={set('deadline')} /></label>
      <label>추천한 곳 <small>(선택)</small><input value={draft.by} onChange={set('by')} maxLength={60} placeholder="예: 그록봇" /></label>
      <label>태그 <small>(쉼표로 구분)</small><input value={extra.tags} onChange={setMore('tags')} placeholder="예: 재택, 1순위" /></label>
    </div>
    <label>추천 사유<textarea value={draft.reason} onChange={set('reason')} rows={3} maxLength={2000} placeholder="예: Spring API 경험과 업무가 맞고, 서울 근무라 희망 조건과 같습니다." /></label>
    {workspace.preferences.scoring === 'junior' && <fieldset className="add-posting-levels"><legend>5단계 평가 <small>(선택 · 등록 후 지원 건을 만들면 평가가 이어집니다. 직무선호도는 예상값으로 넣고, 내 직무선호도는 지원 건에서 정합니다)</small></legend>
      <PriorityEditor value={levels} onChange={setLevels} job={{ deadline: draft.deadline, alwaysOpen: false }} status="관심" profile={workspace.profile} description={draft.description} expectedOnly />
    </fieldset>}
    <details className="add-posting-extra"><summary>회사·공고 정보 더 넣기 <small>(선택 · 상세 화면에 한 번에 보여요)</small></summary>
      <div className="add-posting-grid">
        <label>추천도 <small>(0~100점)</small><input type="number" min={0} max={100} step={1} value={extra.score} onChange={setMore('score')} placeholder="예: 85" /></label>
        <label>신입·경력 구분<select value={extra.experienceType} onChange={setMore('experienceType')}><option value="">경력 조건 글에서 읽기</option>{['신입', '경력', '신입·경력', '무관'].map(value => <option key={value} value={value}>{value === '무관' ? '경력 무관' : value}</option>)}</select></label>
        <label>요구 연차 <small>(년, 하한~상한)</small><span className="year-range"><input type="number" min={0} max={40} value={extra.experienceMin} onChange={setMore('experienceMin')} placeholder="예: 3" aria-label="요구 연차 하한" /><span aria-hidden="true">~</span><input type="number" min={0} max={40} value={extra.experienceMax} onChange={setMore('experienceMax')} placeholder="비우면 이상" aria-label="요구 연차 상한" /></span></label>
        <label>연봉 근거<input value={extra.salaryNote} onChange={setMore('salaryNote')} maxLength={300} placeholder="예: 공고 명시, 잡플래닛 신입 평균" /></label>
        <label>연봉 하한 <small>(만 원)</small><input type="number" min={0} step={100} value={extra.salaryMin} onChange={setMore('salaryMin')} placeholder="예: 4800" /></label>
        <label>연봉 상한 <small>(만 원)</small><input type="number" min={0} step={100} value={extra.salaryMax} onChange={setMore('salaryMax')} placeholder="예: 5500" /></label>
        <label>고용 형태<select value={extra.employmentType} onChange={setMore('employmentType')}><option value="">공고 제목에서 읽기</option>{['정규직', '계약직', '전환형 인턴', '인턴', '기타'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>고용 조건 메모<input value={extra.employmentNote} onChange={setMore('employmentNote')} maxLength={200} placeholder="예: 수습 3개월, 인턴 6개월 후 전환 심사" /></label>
        <label>근무 방식<input value={extra.workStyle} onChange={setMore('workStyle')} maxLength={200} placeholder="예: 주 3일 출근·2일 재택" /></label>
        <label>근무 시간<input value={extra.workHours} onChange={setMore('workHours')} maxLength={200} placeholder="예: 10~19시, 유연근무" /></label>
        <label>채용 인원<input value={extra.openings} onChange={setMore('openings')} maxLength={100} placeholder="예: 2명" /></label>
        <label className="span-2">회사 소개<input value={extra.summary} onChange={setMore('summary')} maxLength={600} placeholder="예: 온라인 결제 대행(PG) 서비스를 만드는 핀테크 회사" /></label>
        <label>업종<input value={extra.industry} onChange={setMore('industry')} maxLength={100} placeholder="예: 핀테크" /></label>
        <label>규모<input value={extra.size} onChange={setMore('size')} maxLength={100} placeholder="예: 직원 약 1,200명" /></label>
        <label>잡플래닛 평점<input type="number" min={0} max={5} step={0.1} value={extra.jobplanetRating} onChange={setMore('jobplanetRating')} placeholder="0~5" /></label>
        <label>블라인드 평점<input type="number" min={0} max={5} step={0.1} value={extra.blindRating} onChange={setMore('blindRating')} placeholder="0~5" /></label>
        <label>잡플래닛 링크<input type="url" value={extra.jobplanetUrl} onChange={setMore('jobplanetUrl')} placeholder="https://www.jobplanet.co.kr/companies/…" /></label>
        <label>블라인드 링크<input type="url" value={extra.blindUrl} onChange={setMore('blindUrl')} placeholder="https://www.teamblind.com/kr/company/…" /></label>
      </div>
      <label>확인할 점<textarea value={extra.concerns} onChange={setMore('concerns')} rows={2} maxLength={1000} placeholder="예: Kotlin 경험을 요구하고, 판교 근무라 통근이 깁니다." /></label>
      <div className="add-posting-grid">
        <label>주요 업무 <small>(한 줄에 하나)</small><textarea value={extra.duties} onChange={setMore('duties')} rows={4} /></label>
        <label>자격 요건 <small>(한 줄에 하나)</small><textarea value={extra.requirements} onChange={setMore('requirements')} rows={4} /></label>
        <label>우대 사항 <small>(한 줄에 하나)</small><textarea value={extra.preferred} onChange={setMore('preferred')} rows={4} /></label>
        <label>기술 스택 <small>(쉼표로 구분)</small><textarea value={extra.techStack} onChange={setMore('techStack')} rows={4} placeholder="Java, Spring, MySQL" /></label>
        <label>내가 충족하는 요건 <small>(한 줄에 하나)</small><textarea value={extra.matchedRequirements} onChange={setMore('matchedRequirements')} rows={3} /></label>
        <label>부족한 요건 <small>(한 줄에 하나)</small><textarea value={extra.missingRequirements} onChange={setMore('missingRequirements')} rows={3} /></label>
        <label>전형 절차 <small>(한 줄에 한 단계)</small><textarea value={extra.hiringProcess} onChange={setMore('hiringProcess')} rows={3} placeholder={'서류\n코딩 테스트\n면접'} /></label>
        <label>이 일로 얻는 경력<textarea value={extra.careerNote} onChange={setMore('careerNote')} rows={3} maxLength={600} placeholder="예: 월 1천만 건 결제 트래픽을 다루는 정산 시스템 경험" /></label>
      </div>
    </details>
    <label>공고 본문<textarea value={draft.description} onChange={set('description')} rows={6} placeholder="담당 업무·자격 요건·우대 사항을 붙여넣어 주세요." /></label>
    {error && <p className="discovery-notice error" role="alert">{error}</p>}
    <div className="discovery-detail-actions"><button type="button" className="button" onClick={onClose}>취소</button><button className="button primary" disabled={busy}>{busy ? '추가 중…' : '공고 추가'}</button></div>
  </form></Modal>;
}
