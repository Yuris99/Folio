import { useEffect, useState } from 'react';
import { draftLink, interestDecision, type DecisionPayload } from '../applicationFlow';
import { api, DecisionConflict } from '../api';
import { DecisionNotice, RecommendationDecisionModal, type DecisionKind } from './RecommendationDecision';
import { FactList, KeyLine, ScoreMark } from './RecommendationDetail';
import { dashboardRecommendations } from '../recommendations';
import type { Mutation } from '../hooks/useFolio';
import type { DiscoveredJob, DiscoveryState, View } from '../types';

export function HomeRecommendations({ discovery, navigate, mutate }: { discovery: DiscoveryState; navigate: (view: View, params?: Record<string,string>) => void; mutate: Mutation }) {
  const [latest, setLatest] = useState<DiscoveryState | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [lastRemoved, setLastRemoved] = useState<DiscoveredJob | null>(null);
  const [message, setMessage] = useState('');
  const [savedId, setSavedId] = useState('');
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
    setBusy(true); setDecisionError(''); setMessage('');
    try {
      const result = await mutate(value.decision === 'rejected' ? '공고 거절' : '지원 추가', () => api.decideDiscoveredJob(item, value));
      setSavedId(value.decision === 'registered' ? result.application?.id || '' : '');
      setRemovedIds(ids => [...ids, item.id]);
      setLastRemoved(value.decision === 'rejected' ? result.posting : null);
      setDeciding(null);
      setLatest(null);
      setMessage(value.decision === 'rejected' ? '거절했어요. 이유는 다음 추천에 반영할게요.' : item.company+' · 관심에 저장했어요.');
    } catch (cause) { setDecisionError(cause instanceof Error ? cause.message : '처리하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function undoRemoval() {
    if (!lastRemoved) return;
    setBusy(true);
    try {
      await mutate('거절 취소', () => api.restoreDiscoveredJob(lastRemoved));
      setRemovedIds(ids => ids.filter(id => id !== lastRemoved.id));
      setLastRemoved(null);
      setLatest(null);
      setMessage('거절을 취소했어요.');
    } catch (cause) {
      if (cause instanceof DecisionConflict) { setMessage(''); setLastRemoved(null); setDecisionError(cause.message); }
    }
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
    {decisionError && !deciding && <DecisionNotice message={decisionError} />}
    {message && <div className="home-recommendation-message" role="status"><span>{message}</span>{savedId && <button type="button" className="button small" disabled={busy} onClick={()=>navigate('applications',draftLink(savedId))}>지원서 작성</button>}{lastRemoved && <button className="text-button" disabled={busy} onClick={() => void undoRemoval()}>되돌리기</button>}</div>}
    {items.length ? <div className="rl-list home-rl">{items.map(item => <article className="rl-item" key={item.id}><button className="rl-main" onClick={() => openPosting(item.id)}>
      <ScoreMark item={item} />
      <div className="rl-body">
        <p className="rl-company"><b>{item.company || '회사 확인 필요'}</b></p>
        <h3 className="rl-title">{item.title}</h3>
        <KeyLine item={item} />
      </div>
      <FactList item={item} rows={['pay', 'deadline']} />
    </button><div className="rl-actions home-rl-actions"><button className="home-recommendation-delete" disabled={busy} aria-label={`${item.company || '회사 미상'} · ${item.title} 거절`} onClick={() => { setDecisionError(''); setDeciding({ item, kind: 'rejected' }); }}>거절</button><button className="home-recommendation-register" disabled={busy} aria-label={`${item.company || '회사 미상'} · ${item.title} 관심 저장`} onClick={() => void decidePosting(item, interestDecision)}>관심 저장</button></div></article>)}</div> : <div className="home-recommendation-empty"><div><strong>새 추천 공고가 없어요.</strong><p>추천 공고에 공고가 들어오면 이곳에 보여드릴게요.</p></div><button className="button" onClick={() => navigate('recommendations')}>추천 공고 살펴보기</button></div>}
    {deciding && <RecommendationDecisionModal item={deciding.item} kind={deciding.kind} busy={busy} error={decisionError} onClose={() => { setDeciding(null); setDecisionError(''); }} onSubmit={value => void decidePosting(deciding.item, value)} />}
    {error && <p className="home-recommendation-error" role="status">최신 공고를 불러오지 못했어요. 잠시 후 다시 확인합니다.</p>}
  </section>;
}
