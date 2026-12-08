import { useState, type ReactNode } from 'react';
import { deadlineMarkClass, isClosedRecommendation, recommendationLevels, recommendationReason, recommendationScore, reputationLinks, requirementFit, salaryRange, scoreTone, experienceBadge, employmentBadge } from '../recommendations';
import type { DiscoveredJob } from '../types';
import { dateLabel } from '../utils';

const qualityNames = { full: '본문 있음', partial: '본문 짧음 · 원문 확인 필요', image: '이미지 공고 · 원문 확인 필요' };
const ratingText = (value?: number) => typeof value === 'number' ? value.toFixed(1) : '';

// "추천도 82점" badge, green from 80 and red under 50; nothing shows when the recommender gave no score.
export function RecommendScoreBadge({ item }: { item: DiscoveredJob }) {
  const score = recommendationScore(item);
  if (score < 0) return null;
  return <span className={`recommend-badge ${scoreTone(score)}`}>추천도 <b>{score}점</b></span>;
}

// Reputation ratings as small chips; the home widget also puts the pay range first.
export function ReputationChips({ item, withSalary = false }: { item: DiscoveredJob; withSalary?: boolean }) {
  const info = item.companyInfo || {}, salary = salaryRange(item.facts?.salaryMin, item.facts?.salaryMax);
  const rows = [
    withSalary && salary && { label: '연봉', value: salary },
    typeof info.jobplanetRating === 'number' && { label: '잡플래닛', value: `★ ${ratingText(info.jobplanetRating)}` },
    typeof info.blindRating === 'number' && { label: '블라인드', value: `★ ${ratingText(info.blindRating)}` },
  ].filter(Boolean) as Array<{ label: string; value: string }>;
  if (!rows.length) return null;
  return <p className="posting-facts">{rows.map(row => <span key={row.label}><small>{row.label}</small>{row.value}</span>)}</p>;
}

const workLine = (item: DiscoveredJob) => [item.facts?.employmentNote, item.facts?.workStyle, item.facts?.workHours].filter(Boolean).join(' · ');
function fitLine(item: DiscoveredJob) {
  const fit = requirementFit(item), missing = item.facts?.missingRequirements || [];
  if (!fit) return '';
  return `자격 요건 ${fit.matched}/${fit.total} 충족${missing.length ? ` · 부족: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` 외 ${missing.length - 2}개` : ''}` : ''}`;
}

// The real conditions on the card, in place of 1~5 levels: pay range, how it is worked, what passing depends on, what it adds to a career.
export function ConditionRows({ item }: { item: DiscoveredJob }) {
  const facts = item.facts || {};
  const rows = [
    { label: '연봉', value: salaryRange(facts.salaryMin, facts.salaryMax), note: facts.salaryNote, strong: true },
    { label: '근무', value: workLine(item) },
    { label: '합격', value: fitLine(item) },
    { label: '커리어', value: facts.careerNote || '' },
  ].filter(row => row.value);
  if (!rows.length) return null;
  return <dl className="condition-rows">{rows.map(row => <div key={row.label} className={row.strong ? 'strong' : ''}><dt>{row.label}</dt><dd>{row.value}{row.note && <small> · {row.note}</small>}</dd></div>)}</dl>;
}

// "신입" / "경력 3년 이상" chip; colored by kind so new-grad and senior postings separate at a glance.
export function ExperienceBadge({ item }: { item: DiscoveredJob }) {
  const badge = experienceBadge(item);
  return badge ? <span className={`exp-badge ${badge.kind}`}>{badge.label}</span> : <span className="exp-badge unknown">경력 조건 확인 필요</span>;
}

// 정규직 / 계약직 / 전환형 인턴 / 인턴 chip; nothing when the posting does not say.
export function EmploymentBadge({ item, showUnknown = false }: { item: DiscoveredJob; showUnknown?: boolean }) {
  const badge = employmentBadge(item);
  if (!badge) return showUnknown ? <span className="exp-badge unknown">고용 형태 확인 필요</span> : null;
  return <span className={`emp-badge ${badge.kind}`}>{badge.label}</span>;
}

export function TagList({ tags }: { tags?: string[] }) {
  return tags?.length ? <p className="user-tags">{tags.map(tag => <span key={tag}>#{tag}</span>)}</p> : null;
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
      <div><dt>채용 구분</dt><dd className="badge-stack"><EmploymentBadge item={item} showUnknown /><ExperienceBadge item={item} /></dd></div>
      <div className={scoreTone(score)}><dt>추천도</dt><dd>{score >= 0 ? <>{score}점 <small>/ 100</small></> : <span className="posting-missing">없음</span>}</dd></div>
      {links.map(link => <div key={link.name}><dt>{link.name} 평점</dt><dd>{typeof link.rating === 'number' ? <>★ {ratingText(link.rating)} <small>/ 5</small></> : <a href={link.url} target="_blank" rel="noreferrer">찾아보기 ↗</a>}</dd></div>)}
      <div><dt>연봉</dt><dd>{missing(salary)}</dd></div>
      <div><dt>자격 요건</dt><dd>{fit ? <>{fit.matched}/{fit.total} <small>충족</small></> : <span className="posting-missing">정보 없음</span>}</dd></div>
      <div><dt>마감</dt><dd>{deadlineText(item)}</dd></div>
    </dl>

    <section className="posting-section">
      <h3>어떤 회사인가요</h3>
      <p className="posting-lead">{info.summary || '회사 소개가 아직 없어요. 아래 링크에서 확인해 보세요.'}</p>
      {(info.industry || info.size) && <p className="posting-sub">{[info.industry, info.size].filter(Boolean).join(' · ')}</p>}
      <p className="posting-links">{links.map(link => <a key={link.name} href={link.url} target="_blank" rel="noreferrer">{link.name}{link.exact ? '' : ' 검색'} ↗</a>)}{info.homepage && <a href={info.homepage} target="_blank" rel="noreferrer">회사 홈페이지 ↗</a>}</p>
    </section>

    <section className="posting-section">
      <h3>왜 추천했나요</h3>
      <div className="recommend-reason"><b className="recommend-label">추천 사유</b><p>{reason || '추천 사유가 없습니다.'}</p></div>
      {item.recommendation?.concerns && <div className="recommend-concerns"><b>확인할 점</b><p>{item.recommendation.concerns}</p></div>}
      <small className="discovery-caption">{sourceLine} · 추천도는 추천한 쪽의 판단이며 합격 확률이 아닙니다.</small>
    </section>

    <section className="posting-section">
      <h3>조건은 어떤가요</h3>
      <dl className="condition-table">
        <div><dt>연봉</dt><dd>{missing(salary)}{facts.salaryNote && <small>{facts.salaryNote}</small>}</dd></div>
        <div><dt>고용 형태</dt><dd><EmploymentBadge item={item} showUnknown />{facts.employmentNote && <small>{facts.employmentNote}</small>}</dd></div>
        <div><dt>근무 방식</dt><dd>{missing(facts.workStyle)}</dd></div>
        <div><dt>근무 시간</dt><dd>{missing(facts.workHours)}</dd></div>
        <div><dt>근무 지역</dt><dd>{missing(item.location)}</dd></div>
        {facts.workNote && <div><dt>기타</dt><dd>{facts.workNote}</dd></div>}
      </dl>
    </section>

    <section className="posting-section">
      <h3>붙을 수 있을까요</h3>
      <dl className="condition-table">
        <div><dt>요구 경력</dt><dd><ExperienceBadge item={item} />{item.experience && <small>공고 표기: {item.experience}</small>}</dd></div>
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

    {levels.length > 0 && <details className="discovery-original level-fold"><summary>추천한 쪽의 5단계 평가 <small>지원 관리의 우선순위 계산에 쓰여요</small></summary>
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
