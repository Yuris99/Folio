import { useState, type ReactNode } from 'react';
import { deadlineMarkClass, isClosedRecommendation, recommendationLevels, recommendationReason, recommendationScore, reputationLinks, requirementFit, salaryRange, scoreTone, experienceBadge, employmentBadge } from '../recommendations';
import type { DiscoveredJob } from '../types';
import { dateLabel } from '../utils';

const qualityNames = { full: '본문 있음', partial: '본문 짧음 · 원문 확인 필요', image: '이미지 공고 · 원문 확인 필요' };
const ratingText = (value?: number) => typeof value === 'number' ? value.toFixed(1) : '';

const workLine = (item: DiscoveredJob) => [item.facts?.employmentNote, item.facts?.workStyle, item.facts?.workHours].filter(Boolean).join(' · ');
// Card building blocks: plain text in a fixed order instead of chips, so the eye goes company → title → key line → facts.
// The score as one big number with its label under it; a dash keeps the column when there is no score.
export function ScoreMark({ item }: { item: DiscoveredJob }) {
  const score = recommendationScore(item);
  return <span className={`rl-score ${score < 0 ? 'none' : scoreTone(score)}`} aria-label={score < 0 ? '추천도 없음' : `추천도 ${score}점`}><b>{score < 0 ? '–' : score}</b><small>추천도</small></span>;
}

// "12월 12일 (토) · D-4"; red only in the last 3 days, so red always means "act now".
export function DeadlineShort({ item }: { item: DiscoveredJob }) {
  if (!item.deadline) return <span className="rl-muted">{item.alwaysOpen ? '상시 채용' : '확인 필요'}</span>;
  const end = Date.parse(item.deadline.includes('T') ? item.deadline : `${item.deadline}T23:59:59+09:00`);
  const days = Math.ceil((end - Date.now()) / 86400000);
  if (Number.isNaN(end)) return <span>{item.deadline}</span>;
  if (days < 0) return <span className="rl-muted">{dateLabel(item.deadline)} · 마감됨</span>;
  return <span className={days <= 3 ? 'rl-urgent' : ''}>{dateLabel(item.deadline)} · {days === 0 ? '오늘 마감' : `D-${days}`}</span>;
}

// "정규직 · 경력 3년 이상 · 서울 강남구": what kind of job it is, in one readable line.
export function KeyLine({ item, location = true }: { item: DiscoveredJob; location?: boolean }) {
  const emp = employmentBadge(item), exp = experienceBadge(item);
  return <p className="rc-key">
    {emp && <b className={`rc-emp ${emp.kind}`}>{emp.label}</b>}
    {exp ? <b>{exp.label}</b> : <span className="rc-unknown">경력 조건 확인 필요</span>}
    {location && <span>{item.location || '지역 확인 필요'}</span>}
  </p>;
}

const ratingLine = (item: DiscoveredJob) => {
  const info = item.companyInfo || {};
  return [typeof info.jobplanetRating === 'number' && `잡플래닛 ★${ratingText(info.jobplanetRating)}`, typeof info.blindRating === 'number' && `블라인드 ★${ratingText(info.blindRating)}`].filter(Boolean).join(' · ');
};
function shortFit(item: DiscoveredJob) {
  const fit = requirementFit(item), missing = item.facts?.missingRequirements || [];
  if (!fit) return '';
  return `${fit.matched}/${fit.total} 충족${missing.length ? ` · 부족: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` 외 ${missing.length - 2}개` : ''}` : ''}`;
}

// Label → value rows. Pay comes first and in bold; rows without data are left out.
export function FactList({ item, rows = ['pay', 'deadline', 'rating', 'work', 'fit'] }: { item: DiscoveredJob; rows?: Array<'pay' | 'deadline' | 'rating' | 'work' | 'fit'> }) {
  const facts = item.facts || {};
  const all = {
    pay: { label: '연봉', value: salaryRange(facts.salaryMin, facts.salaryMax), strong: true },
    deadline: { label: '마감', value: <DeadlineShort item={item} /> },
    rating: { label: '평점', value: ratingLine(item) },
    work: { label: '근무', value: workLine(item) },
    fit: { label: '자격', value: shortFit(item) },
  };
  const list = rows.map(key => all[key]).filter(row => row.value);
  if (!list.length) return null;
  return <dl className="rc-facts">{list.map(row => <div key={row.label} className={'strong' in row && row.strong ? 'strong' : ''}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>;
}

export function TagList({ tags }: { tags?: string[] }) {
  return tags?.length ? <p className="rc-tags">{tags.map(tag => <span key={tag}>#{tag}</span>)}</p> : null;
}

// Add a tag with Enter or the button, remove with ×. Each change is saved right away by onChange.
export function TagEditor({ tags, suggestions, busy, onChange }: { tags: string[]; suggestions: string[]; busy: boolean; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const tag = draft.trim().replace(/^#+/, '').slice(0, 30);
    setDraft('');
    if (tag && !tags.some(old => old.toLocaleLowerCase() === tag.toLocaleLowerCase())) onChange([...tags, tag]);
  };
  return <div className="tag-editor">
    {tags.map(tag => <span key={tag} className="tag-chip">#{tag}<button type="button" disabled={busy} aria-label={`${tag} 태그 빼기`} onClick={() => onChange(tags.filter(old => old !== tag))}>×</button></span>)}
    <span className="tag-input"><input list="posting-tag-suggestions" value={draft} maxLength={30} disabled={busy || tags.length >= 20} placeholder={tags.length ? '태그 추가' : '태그 추가 (예: 재택, 1순위)'} aria-label="태그 추가" onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} />
      <button type="button" className="button" disabled={busy || !draft.trim()} onClick={add}>추가</button></span>
    <datalist id="posting-tag-suggestions">{suggestions.filter(tag => !tags.includes(tag)).map(tag => <option key={tag} value={tag} />)}</datalist>
  </div>;
}

export function deadlineText(item: DiscoveredJob) {
  if (item.deadline) return <span className={isClosedRecommendation(item) ? '' : deadlineMarkClass(item.deadline)}>{dateLabel(item.deadline)} 마감</span>;
  return item.alwaysOpen ? '상시 채용' : '마감일 확인 필요';
}

function List({ title, items }: { title: string; items?: string[] }) {
  return <div className="posting-list"><h4>{title}</h4>{items?.length ? <ul>{items.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="posting-empty">공고에 적힌 내용이 없어요.</p>}</div>;
}

// Everything about one recommendation on one screen: the company, why it was recommended, and what the job is.
export function RecommendationDetail({ item, actions, notice, sourceLine, tagEditor }: { item: DiscoveredJob; actions: ReactNode; notice?: ReactNode; sourceLine: string; tagEditor?: ReactNode }) {
  const info = item.companyInfo || {}, details = item.details || {}, facts = item.facts || {};
  const salary = salaryRange(facts.salaryMin, facts.salaryMax), fit = requirementFit(item);
  const missing = (text?: string) => text || <span className="posting-missing">정보 없음</span>;
  const score = recommendationScore(item), reason = recommendationReason(item), levels = recommendationLevels(item.recommendation);
  const links = reputationLinks(item);
  const hasDetails = Boolean(details.duties?.length || details.requirements?.length || details.preferred?.length);
  return <div className="discovery-detail">
    <div className="discovery-detail-actions">{actions}</div>
    {notice}
    {tagEditor}
    <dl className="posting-overview">
      <div className={scoreTone(score)}><dt>추천도</dt><dd>{score >= 0 ? <>{score}<small>점</small></> : <span className="posting-missing">없음</span>}</dd></div>
      <div><dt>연봉</dt><dd>{missing(salary)}</dd></div>
      <div><dt>채용 구분</dt><dd><KeyLine item={item} location={false} /></dd></div>
      <div><dt>마감</dt><dd><DeadlineShort item={item} /></dd></div>
    </dl>

    <section className="posting-section">
      <h3>어떤 회사인가요</h3>
      <p className="posting-lead">{info.summary || '회사 소개가 아직 없어요. 아래 링크에서 확인해 보세요.'}</p>
      {(info.industry || info.size) && <p className="posting-sub">{[info.industry, info.size].filter(Boolean).join(' · ')}</p>}
      <p className="posting-links">{links.map(link => <a key={link.name} href={link.url} target="_blank" rel="noreferrer">{link.name}{typeof link.rating === 'number' ? <b> ★{ratingText(link.rating)}</b> : link.exact ? '' : ' 검색'} ↗</a>)}{info.homepage && <a href={info.homepage} target="_blank" rel="noreferrer">회사 홈페이지 ↗</a>}</p>
    </section>

    <section className="posting-section">
      <h3>왜 추천했나요</h3>
      <p className="posting-lead">{reason || '추천 사유가 없습니다.'}</p>
      {item.recommendation?.concerns && <p className="rc-concern"><span>확인할 점</span>{item.recommendation.concerns}</p>}
      <small className="discovery-caption">{sourceLine} · 추천도는 추천한 쪽의 판단이며 합격 확률이 아닙니다.</small>
    </section>

    <section className="posting-section">
      <h3>조건은 어떤가요</h3>
      <dl className="condition-table">
        <div><dt>연봉</dt><dd>{missing(salary)}{facts.salaryNote && <small>{facts.salaryNote}</small>}</dd></div>
        <div><dt>고용 형태</dt><dd>{employmentBadge(item)?.label || <span className="posting-missing">정보 없음</span>}{facts.employmentNote && <small>{facts.employmentNote}</small>}</dd></div>
        <div><dt>근무 방식</dt><dd>{missing(facts.workStyle)}</dd></div>
        <div><dt>근무 시간</dt><dd>{missing(facts.workHours)}</dd></div>
        <div><dt>근무 지역</dt><dd>{missing(item.location)}</dd></div>
        {facts.workNote && <div><dt>기타</dt><dd>{facts.workNote}</dd></div>}
      </dl>
    </section>

    <section className="posting-section">
      <h3>붙을 수 있을까요</h3>
      <dl className="condition-table">
        <div><dt>요구 경력</dt><dd>{experienceBadge(item)?.label || <span className="posting-missing">정보 없음</span>}{item.experience && <small>공고 표기: {item.experience}</small>}</dd></div>
        <div><dt>채용 인원</dt><dd>{missing(facts.openings)}</dd></div>
        <div><dt>전형 절차</dt><dd>{facts.hiringProcess?.length ? <span className="hiring-steps">{facts.hiringProcess.map((step, index) => <span key={index}>{index > 0 && <i aria-hidden="true">→</i>}{step}</span>)}</span> : missing()}</dd></div>
      </dl>
      {fit ? <div className="posting-columns fit-columns">
        <div className="posting-list fit-matched"><h4>충족하는 요건 <small>{fit.matched}개</small></h4>{facts.matchedRequirements?.length ? <ul>{facts.matchedRequirements.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="posting-empty">없음</p>}</div>
        <div className="posting-list fit-missing"><h4>부족한 요건 <small>{fit.total - fit.matched}개</small></h4>{facts.missingRequirements?.length ? <ul>{facts.missingRequirements.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="posting-empty">없음</p>}</div>
      </div> : <p className="posting-empty fit-empty">자격 요건을 내 경력과 대조한 결과가 아직 없어요.</p>}
    </section>

    <section className="posting-section">
      <h3>무슨 일을 하나요</h3>
      {facts.careerNote && <div className="career-note"><b>이 일로 얻는 경력</b><p>{facts.careerNote}</p></div>}
      {hasDetails ? <div className="posting-columns"><List title="주요 업무" items={details.duties} /><List title="자격 요건" items={details.requirements} /><List title="우대 사항" items={details.preferred} /></div>
        : <p className="posting-empty">공고 내용이 아직 항목별로 정리되지 않았어요. 아래 공고 본문이나 원문을 확인해 주세요.</p>}
      {details.techStack?.length ? <div className="posting-tech"><h4>기술 스택</h4><p>{details.techStack.map(skill => <span key={skill} className="tag">{skill}</span>)}</p></div> : null}
      {details.benefits?.length ? <List title="복지 · 근무 조건" items={details.benefits} /> : null}
    </section>

    {levels.length > 0 && <details className="discovery-original level-fold"><summary>추천한 쪽의 5단계 평가 <small>신입 개발자 양식에서 우선순위에 반영됩니다</small></summary>
      <dl className="recommend-levels detail">{levels.map(row => <div key={row.label} className={levelTone(row.level)}><dt>{row.label}</dt><dd>{row.level}</dd></div>)}</dl>
    </details>}
    <details className="discovery-original" open={!reason && !hasDetails}><summary>공고 본문 · {qualityNames[item.contentQuality] || '원문 확인 필요'}</summary><pre>{item.description || '본문이 없습니다. 원문에서 확인해 주세요.'}</pre></details>
  </div>;
}

// High and low ratings get a color so a strong or weak posting stands out without reading every number.
export function levelTone(level: string) {
  const grades: Record<string, number> = { S: 5, A: 4, B: 3, C: 2, D: 1 };
  const value = Number(level) || grades[level] || 0;
  return value >= 4 ? 'high' : value && value <= 2 ? 'low' : '';
}
