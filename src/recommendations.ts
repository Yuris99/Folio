import type { DiscoveredJob, PostingRecommendation } from './types';

export const recommendationTabs = ['추천', '등록함', '마감됨', '거절함'] as const;
export type RecommendationTab = (typeof recommendationTabs)[number];

export const rejectReasons = ['직무가 안 맞음', '경력 조건', '근무 지역', '회사·산업', '처우·고용 형태', '이미 지원함'] as const;
export const registerReasons = ['직무가 잘 맞음', '회사가 궁금함', '성장 기회', '조건이 좋음', '경력과 연결됨'] as const;

export function isClosedRecommendation(item: DiscoveredJob, now = Date.now()) {
  const deadline = item.deadline.includes('T') ? item.deadline : `${item.deadline}T23:59:59+09:00`;
  return item.closed || Boolean(item.deadline && Date.parse(deadline) < now);
}

export function isRegisteredRecommendation(item: DiscoveredJob) {
  return Boolean(item.savedJobId) || item.decision?.kind === 'registered';
}

// The fit score comes from whoever recommended the posting (the user's bot or the add form).
export function recommendationScore(item: DiscoveredJob) {
  const score = item.recommendation?.score ?? item.analysis?.score;
  return typeof score === 'number' ? score : -1;
}

export function recommendationScoreLabel(item: DiscoveredJob) {
  const score = recommendationScore(item);
  return score >= 0 ? `추천도 ${score}점` : '';
}

// 추천도 점수대: 80점 이상은 적극 추천, 50점 미만은 약한 추천으로 색을 나눕니다.
export function scoreTone(score: number) {
  return score >= 80 ? 'high' : score >= 0 && score < 50 ? 'low' : '';
}

// Reputation pages: the recommender's exact link when given, otherwise a search for the company name.
export function reputationLinks(item: DiscoveredJob) {
  const info = item.companyInfo || {}, name = encodeURIComponent(item.company.trim());
  const rows = [
    { name: '잡플래닛', url: info.jobplanetUrl || (name ? `https://www.jobplanet.co.kr/search?query=${name}` : ''), exact: Boolean(info.jobplanetUrl), rating: info.jobplanetRating },
    { name: '블라인드', url: info.blindUrl || (name ? `https://www.teamblind.com/kr/search/${name}` : ''), exact: Boolean(info.blindUrl), rating: info.blindRating },
  ];
  return rows.filter(row => row.url);
}

// "신입", "경력 3년 이상", "신입·경력 3년 이하", "경력 무관": from the recommender's values, otherwise read from the posting's text.
export type ExperienceKind = 'new' | 'career' | 'both' | 'any';
export function experienceBadge(item: Pick<DiscoveredJob, 'experience' | 'facts'>): { label: string; kind: ExperienceKind } | null {
  const facts = item.facts || {}, text = (item.experience || '').replace(/\s+/g, ' ');
  let type = facts.experienceType as string | undefined, min = facts.experienceMin, max = facts.experienceMax;
  if (!type) {
    if (/무관/.test(text)) type = '무관';
    else {
      const range = text.match(/(\d+)\s*(?:년)?\s*[~\-–]\s*(\d+)\s*년/), over = text.match(/(\d+)\s*년\s*(?:차\s*)?(?:이상|↑|\+)/), under = text.match(/(\d+)\s*년\s*(?:차\s*)?(?:이하|미만)/);
      if (range) { min = Number(range[1]); max = Number(range[2]); }
      if (over) min = Number(over[1]);
      if (under) max = Number(under[1]);
      const hasNew = /신입/.test(text), hasCareer = /경력/.test(text) || min !== undefined || max !== undefined;
      type = hasNew && hasCareer ? '신입·경력' : hasNew ? '신입' : hasCareer ? '경력' : '';
    }
  }
  if (!type) return null;
  if (type === '무관') return { label: '경력 무관', kind: 'any' };
  if (type === '신입') return { label: '신입', kind: 'new' };
  const span = min !== undefined && max !== undefined ? (min === max ? `${min}년` : `${min}~${max}년`) : min !== undefined ? `${min}년 이상` : max !== undefined ? `${max}년 이하` : '';
  return type === '신입·경력' ? { label: `신입·경력${span ? ` ${span}` : ''}`, kind: 'both' } : { label: `경력${span ? ` ${span}` : ''}`, kind: 'career' };
}

// 정규직 / 계약직 / 전환형 인턴 / 인턴: from the recommender's value, otherwise read from the title and experience text.
export type EmploymentKind = 'regular' | 'contract' | 'convert' | 'intern' | 'other';
export function employmentBadge(item: Pick<DiscoveredJob, 'title' | 'experience' | 'facts'>): { label: string; kind: EmploymentKind } | null {
  const text = `${item.title || ''} ${item.experience || ''}`;
  const label = item.facts?.employmentType || (/전환/.test(text) && /인턴/.test(text) ? '전환형 인턴' : /인턴/.test(text) ? '인턴' : /계약/.test(text) ? '계약직' : /정규/.test(text) ? '정규직' : '');
  const kinds: Record<string, EmploymentKind> = { 정규직: 'regular', 계약직: 'contract', '전환형 인턴': 'convert', 인턴: 'intern', 기타: 'other' };
  return label ? { label, kind: kinds[label] || 'other' } : null;
}

// "4,800만~5,500만 원" from a range in 만 원; one side alone reads "이상"/"이하".
export function salaryRange(min?: number, max?: number) {
  const won = (value: number) => value >= 10000 ? `${Math.floor(value / 10000)}억${value % 10000 ? ` ${(value % 10000).toLocaleString('ko-KR')}만` : ''}` : `${value.toLocaleString('ko-KR')}만`;
  if (typeof min === 'number' && typeof max === 'number') return min === max ? `${won(min)} 원` : `${won(min)}~${won(max)} 원`;
  if (typeof min === 'number') return `${won(min)} 원 이상`;
  if (typeof max === 'number') return `${won(max)} 원 이하`;
  return '';
}

// "자격 요건 3/4 충족" from the requirements the recommender checked against the user's career.
export function requirementFit(item: DiscoveredJob) {
  const matched = item.facts?.matchedRequirements?.length || 0, missing = item.facts?.missingRequirements?.length || 0;
  return matched + missing ? { matched, total: matched + missing } : null;
}

export function recommendationReason(item: DiscoveredJob) {
  return item.recommendation?.reason || item.analysis?.summary || '';
}

// The recommender's guess at the preference grade (older postings stored it as careerGrade).
export function expectedGradeOf(value?: PostingRecommendation) {
  return value?.expectedGrade || value?.careerGrade;
}

// "커리어 가치 5 · 합격 가능성 4" style summary of whichever levels were filled in.
export function recommendationLevels(value?: PostingRecommendation) {
  if (!value) return [] as Array<{ label: string; level: string }>;
  // Same labels and order as PRIORITY_CRITERIA in priority.ts (kept import-free so plain Node tests can load this file).
  const rows: Array<[string, string | number | undefined]> = [['커리어 가치', value.careerLevel], ['예상 직무선호도', expectedGradeOf(value)], ['연봉·보상', value.compensationLevel], ['합격 가능성', value.passLevel], ['근무 조건', value.workLevel]];
  return rows.flatMap(([label, level]) => level ? [{ label, level: String(level) }] : []);
}

// Expired and already-decided postings leave the default queue; their own tabs keep them reviewable.
export function matchesRecommendationTab(item: DiscoveredJob, tab: RecommendationTab, now = Date.now()) {
  if (item.suppressed) return false;
  if (tab === '거절함') return item.hidden;
  if (item.hidden) return false;
  if (tab === '등록함') return isRegisteredRecommendation(item);
  if (tab === '마감됨') return isClosedRecommendation(item, now);
  return !isClosedRecommendation(item, now) && !isRegisteredRecommendation(item);
}

export function dashboardRecommendations(items: DiscoveredJob[], now = Date.now()) {
  return items.filter(item => matchesRecommendationTab(item, '추천', now))
    .sort((a, b) => recommendationScore(b) - recommendationScore(a) || (b.publishedAt || b.discoveredAt).localeCompare(a.publishedAt || a.discoveredAt));
}

// Highlighter class for a deadline: red pen within two days, marker stroke within a week.
export function deadlineMarkClass(deadline: string, now = Date.now()) {
  if (!deadline) return '';
  const end = Date.parse(deadline.includes('T') ? deadline : `${deadline}T23:59:59+09:00`);
  if (Number.isNaN(end) || end < now) return '';
  const days = (end - now) / 86400000;
  return days <= 2 ? 'mark-urgent' : days <= 7 ? 'mark-soon' : '';
}
