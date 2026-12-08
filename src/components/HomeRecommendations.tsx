import { useEffect, useState } from 'react';
import { api } from '../api';
import { RecommendationDecisionModal, type DecisionKind, type DecisionPayload } from './RecommendationDecision';
import { EmploymentBadge, ExperienceBadge, RecommendScoreBadge, ReputationChips } from './RecommendationDetail';
import { deadlineMarkClass, dashboardRecommendations, recommendationReason } from '../recommendations';
import type { Mutation } from '../hooks/useFolio';
import type { DiscoveredJob, DiscoveryState, View } from '../types';
import { dateLabel } from '../utils';

export function HomeRecommendations({ discovery, navigate, mutate }: { discovery: DiscoveryState; navigate: (view: View) => void; mutate: Mutation }) {
  const [latest, setLatest] = useState<DiscoveryState | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [lastRemovedId, setLastRemovedId] = useState('');
  const [message, setMessage] = useState('');
  const [deciding, setDeciding] = useState<{ item: DiscoveredJob; kind: DecisionKind } | null>(null);
  const [decisionError, setDecisionError] = useState('');
  useEffect(() => {
    let active = true;
    let refreshing = false;
    setLatest(null);
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const value = await api.discoveryStatus();
        if (active) { setLatest(value); setError(false); }
      } catch { if (active) setError(true); }
      finally { refreshing = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [discovery]);
  const state = latest || discovery;
  const items = dashboardRecommendations(state.items).filter(item => !removedIds.includes(item.id));

  async function decidePosting(item: DiscoveredJob, value: DecisionPayload) {
    setBusy(true); setDecisionError('');
    try {
      await mutate(value.decision === 'rejected' ? '공고 거절' : '지원 추가', () => api.decideDiscoveredJob(item.id, value));
      setRemovedIds(ids => [...ids, item.id]);
      setLastRemovedId(value.decision === 'rejected' ? item.id : '');
      setDeciding(null);
      setLatest(null);
      setMessage(value.decision === 'rejected' ? '거절했어요. 이유는 다음 추천에 반영할게요.' : "지원 관리에 '관심'으로 추가했어요.");
    } catch (cause) { setDecisionError(cause instanceof Error ? cause.message : '처리하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function undoRemoval() {
    setBusy(true);
    try {
      await mutate('거절 취소', () => api.restoreDiscoveredJob(lastRemovedId));
      setRemovedIds(ids => ids.filter(id => id !== lastRemovedId));
      setLastRemovedId('');
      setLatest(null);
      setMessage('거절을 취소했어요.');
    } catch { /* The shared mutation banner shows the error. */ }
    finally { setBusy(false); }
  }

  function openPosting(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('posting', id);
    window.history.replaceState(null, '', url);
    navigate('recommendations');
  }

  return <section className="card home-recommendations" aria-labelledby="home-recommendations-title">
    <div className="section-head"><div><h2 id="home-recommendations-title">나에게 맞는 추천 공고 <span className="home-recommendation-count">{items.length}개</span></h2><small>마감 전 · 아직 결정하지 않은 공고 · 추천도 높은 순</small></div><button className="text-button" onClick={() => navigate('recommendations')}>공고 관리 →</button></div>
    {message && <div className="home-recommendation-message" role="status"><span>{message}</span>{lastRemovedId && <button className="text-button" disabled={busy} onClick={() => void undoRemoval()}>되돌리기</button>}</div>}
    {items.length ? <div className="home-recommendation-grid">{items.map(item => <article className="home-recommendation-item" key={item.id}><button className="home-recommendation" onClick={() => openPosting(item.id)}>
      <div className="home-recommendation-top"><strong>{item.company || '회사 확인 필요'}</strong><RecommendScoreBadge item={item} /></div>
      <h3>{item.title}</h3>
      <small className="home-recommendation-meta"><EmploymentBadge item={item} /> <ExperienceBadge item={item} /> {item.location || '지역 확인 필요'}</small>
      <ReputationChips item={item} withSalary />
      <p className={recommendationReason(item) ? 'has-reason' : ''}>{recommendationReason(item) ||(item.matchedKeywords?.length ? `내 커리어와 일치하는 키워드: ${item.matchedKeywords.slice(0, 3).join(', ')}` : '공고를 열어 상세 조건을 확인해 보세요.')}</p>
      <div className="home-recommendation-bottom"><span>{item.deadline ? <span className={deadlineMarkClass(item.deadline)}>{dateLabel(item.deadline)} 마감</span> : item.alwaysOpen ? '상시 채용' : '마감일 확인 필요'}</span><span>공고 보기 →</span></div>
    </button><div className="home-recommendation-actions"><button className="home-recommendation-delete" disabled={busy} aria-label={`${item.company || '회사 미상'} · ${item.title} 거절`} onClick={() => setDeciding({ item, kind: 'rejected' })}>거절</button><button className="home-recommendation-register" disabled={busy} aria-label={`${item.company || '회사 미상'} · ${item.title} 지원 관리에 추가`} onClick={() => setDeciding({ item, kind: 'registered' })}>지원 추가</button></div></article>)}</div> : <div className="home-recommendation-empty"><div><strong>새 추천 공고가 없어요.</strong><p>추천 공고에 공고가 들어오면 이곳에 보여드릴게요.</p></div><button className="button" onClick={() => navigate('recommendations')}>추천 공고 살펴보기</button></div>}
    {deciding && <RecommendationDecisionModal item={deciding.item} kind={deciding.kind} busy={busy} error={decisionError} onClose={() => { setDeciding(null); setDecisionError(''); }} onSubmit={value => void decidePosting(deciding.item, value)} />}
    {error && <p className="home-recommendation-error" role="status">최신 공고를 불러오지 못했어요. 잠시 후 다시 확인합니다.</p>}
  </section>;
}
