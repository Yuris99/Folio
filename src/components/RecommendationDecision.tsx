import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { registerReasons, rejectReasons } from '../recommendations';
import type { DiscoveredJob } from '../types';
import type { DecisionPayload } from '../applicationFlow';

export type DecisionKind = DecisionPayload['decision'];

export function DecisionNotice({ message }: { message: string }) {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // The triggering card can disappear on refresh, far down a long list.
    notice.current?.scrollIntoView({ block: 'center' });
  }, [message]);
  return <p className="discovery-notice error" role="alert" ref={notice}>{message}</p>;
}

export function RecommendationDecisionModal({ item, kind, editing = false, busy, error = '', onClose, onSubmit }: { editing?: boolean; item: DiscoveredJob; kind: DecisionKind; busy: boolean; error?: string; onClose: () => void; onSubmit: (value: DecisionPayload) => void }) {
  const reject = kind === 'rejected';
  const initial = editing ? item.decision : undefined;
  const [reasons, setReasons] = useState<string[]>(initial?.reasons || []);
  const [note, setNote] = useState(initial?.note || '');
  const options = [...new Set([...(reject ? rejectReasons : registerReasons), ...(initial?.reasons || [])])];
  const toggle = (reason: string) => setReasons(list => list.includes(reason) ? list.filter(value => value !== reason) : [...list, reason]);
  return <Modal title={editing ? '이유 수정' : reject ? '이 공고 거절하기' : '관심 공고로 저장하기'} kicker={`${item.company || '회사 확인 필요'} · ${item.title}`} compact onClose={onClose}>
    <form className="discovery-settings decision-form" onSubmit={event => { event.preventDefault(); onSubmit({ decision: kind, reasons, note: note.trim(), replaceDetails: editing }); }}>
      <p className="discovery-caption">{editing ? '선택을 풀거나 내용을 비우고 저장하면 해당 이유가 지워집니다. 결정과 지원서 내용은 그대로 남습니다.' : reject ? '거절한 이유는 다음 추천 분석에 반영됩니다. 거절함에서 언제든 되돌릴 수 있습니다.' : "지원 관리에 '관심' 단계로 추가하고, 공고는 공고보관함에도 저장합니다. 추천 사유·평가·회사 정보도 함께 옮깁니다. 추가한 이유는 다음 추천에 반영되며 비워 두어도 됩니다."}</p>
      <fieldset><legend>{reject ? '거절 이유' : '추가한 이유'} {options.length > 10 ? '(최대 10개)' : '(여러 개 선택 가능)'}</legend>
        <div className="decision-reasons">{options.map(reason => { const on = reasons.includes(reason); return <button type="button" key={reason} disabled={!on && reasons.length >= 10} className={on ? 'active' : ''} aria-pressed={on} onClick={() => toggle(reason)}>{on && <span aria-hidden="true">✓ </span>}{reason}</button>; })}</div>
      </fieldset>
      {(reject || initial?.note) && <label>자세한 이유<textarea value={note} onChange={event => setNote(event.target.value)} rows={3} maxLength={1000} placeholder="예: 서울 외 지역, 영업 비중이 높은 직무는 제외하고 싶습니다." /></label>}
      {error && <DecisionNotice message={error} />}
      <div className="discovery-detail-actions"><button type="button" className="button" onClick={onClose}>취소</button><button className={reject && !editing ? 'button danger' : 'button primary'} disabled={busy}>{busy ? '처리 중…' : editing ? '수정 저장' : reject ? '거절하기' : '관심 저장'}</button></div>
    </form>
  </Modal>;
}
