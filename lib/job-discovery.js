// Recommended postings: added through the app (by the user or a bot signed in as the user), then registered or rejected.
// Folio no longer collects postings or analyses them itself.
const crypto = require('crypto');
const { watchMatch } = require('./watch-companies');
const iso = () => new Date().toISOString();
const clean = (value, max = 2000) => String(value ?? '').trim().slice(0, max);
const list = value => Array.isArray(value) ? [...new Set(value.map(item => clean(item, 100)).filter(Boolean))].slice(0, 20) : [];
const key = value => clean(value, 50000).toLocaleLowerCase().replace(/[\s​-‍]+/g, '');
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sameVacancy = (a, b) => key(a.company) === key(b.company) && key(a.title || a.role) === key(b.title || b.role) && !(a.deadline && b.deadline && a.deadline !== b.deadline);

const LEVEL_KEYS = ['careerLevel', 'compensationLevel', 'passLevel', 'workLevel'];
const GRADES = ['S', 'A', 'B', 'C', 'D'];
const DECISIONS = ['registered', 'rejected'];

function safeLink(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
function canonicalUrl(value) {
  const link = safeLink(value); if (!link) return '';
  const url = new URL(link); url.hash = '';
  for (const name of [...url.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
  url.searchParams.sort(); return url.href.replace(/\/$/, '');
}
function cleanDeadline(value) {
  const text = clean(value, 40);
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(text) || Number.isNaN(Date.parse(text.includes('T') ? text : `${text}T00:00:00`))) throw new Error('INVALID_POSTING');
  return text;
}

function ensureDiscovery(workspace) {
  workspace.discovery ||= { items: [] };
  workspace.discovery.items = Array.isArray(workspace.discovery.items) ? workspace.discovery.items : [];
  workspace.discovery.deleted = Array.isArray(workspace.discovery.deleted) ? workspace.discovery.deleted : [];
  return workspace.discovery;
}

// Deleted postings leave only their identity behind, so a bot sending the same posting again does not bring it back.
const MAX_DELETED = 2000;
function deletedKeys(item) {
  const keys = (item.sources || []).map(source => `${source.source}:${source.externalId}`);
  const url = canonicalUrl(item.url), title = key(item.title);
  // Legacy url-only entries cannot distinguish openings on a shared careers page.
  if (url && title) keys.push(`url-title:${digest([url, title])}`);
  return keys;
}
function isDeletedPosting(state, raw) {
  const keys = new Set(state.deleted.map(row => row.key));
  return deletedKeys(raw).some(value => keys.has(value));
}
function deletePosting(state, item) {
  const known = new Set(state.deleted.map(row => row.key));
  for (const value of deletedKeys(item)) if (!known.has(value)) state.deleted.push({ key: value, deletedAt: iso() });
  state.deleted = state.deleted.slice(-MAX_DELETED);
  state.items = state.items.filter(other => other !== item);
}

// Company facts and the posting's own contents, so one view answers "what is this company, is it any good, what is the job".
const lines = (value, max = 20, length = 300) => (Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/))
  .map(item => clean(item, length).replace(/^[-*•·]\s*/, '')).filter(Boolean).slice(0, max);
function rating(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 5) throw new Error('INVALID_POSTING');
  return Math.round(number * 10) / 10;
}
function optionalLink(value) {
  if (!clean(value)) return '';
  const link = safeLink(clean(value, 2000));
  if (!link) throw new Error('INVALID_POSTING');
  return link;
}
function normalizeCompanyInfo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = { summary: clean(raw.summary, 600), industry: clean(raw.industry, 100), size: clean(raw.size, 100),
    jobplanetRating: rating(raw.jobplanetRating), blindRating: rating(raw.blindRating),
    jobplanetUrl: optionalLink(raw.jobplanetUrl), blindUrl: optionalLink(raw.blindUrl), homepage: optionalLink(raw.homepage) };
  for (const name of Object.keys(out)) if (out[name] === '' || out[name] === undefined) delete out[name];
  return Object.keys(out).length ? out : undefined;
}
// Real conditions instead of 1~5 guesses: pay as a range in 만 원, how the job is worked, and what passing depends on.
function manwon(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 100000) throw new Error('INVALID_POSTING');
  return number;
}
const EXPERIENCE_TYPES = ['신입', '경력', '신입·경력', '무관'];
// Employment type is one of a few kinds; anything else said about it ("수습 3개월", "1년 후 전환 검토") goes to employmentNote.
const EMPLOYMENT_TYPES = ['정규직', '계약직', '전환형 인턴', '인턴', '기타'];
function employmentKind(text) {
  if (!text) return '';
  if (EMPLOYMENT_TYPES.includes(text)) return text;
  if (/전환/.test(text) && /인턴/.test(text)) return '전환형 인턴';
  if (/인턴/.test(text)) return '인턴';
  if (/계약/.test(text)) return '계약직';
  if (/정규/.test(text)) return '정규직';
  return '기타';
}
function years(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 40) throw new Error('INVALID_POSTING');
  return number;
}
function normalizeFacts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const experienceType = clean(raw.experienceType, 20);
  if (experienceType && !EXPERIENCE_TYPES.includes(experienceType)) throw new Error('INVALID_POSTING');
  const out = { experienceType, experienceMin: years(raw.experienceMin), experienceMax: years(raw.experienceMax), salaryMin: manwon(raw.salaryMin), salaryMax: manwon(raw.salaryMax), salaryNote: clean(raw.salaryNote, 300),
    employmentType: employmentKind(clean(raw.employmentType, 100)), employmentNote: clean(raw.employmentNote, 200), workStyle: clean(raw.workStyle, 200), workHours: clean(raw.workHours, 200), workNote: clean(raw.workNote, 500),
    matchedRequirements: lines(raw.matchedRequirements), missingRequirements: lines(raw.missingRequirements),
    hiringProcess: lines(raw.hiringProcess, 10, 100), openings: clean(raw.openings, 100), careerNote: clean(raw.careerNote, 600) };
  if (out.salaryMin !== undefined && out.salaryMax !== undefined && out.salaryMin > out.salaryMax) throw new Error('INVALID_POSTING');
  if (out.experienceMin !== undefined && out.experienceMax !== undefined && out.experienceMin > out.experienceMax) throw new Error('INVALID_POSTING');
  const said = clean(raw.employmentType, 100);
  if (said && said !== out.employmentType && !out.employmentNote) out.employmentNote = said;
  for (const name of Object.keys(out)) if (out[name] === '' || out[name] === undefined || (Array.isArray(out[name]) && !out[name].length)) delete out[name];
  return Object.keys(out).length ? out : undefined;
}
function normalizeDetails(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = { duties: lines(raw.duties), requirements: lines(raw.requirements), preferred: lines(raw.preferred),
    techStack: lines(typeof raw.techStack === 'string' ? raw.techStack.split(/[,\n]/) : raw.techStack, 30, 60), benefits: lines(raw.benefits) };
  for (const name of Object.keys(out)) if (!out[name].length) delete out[name];
  return Object.keys(out).length ? out : undefined;
}

// Why the posting was recommended plus the same five priority levels the applications use.
// The preference grade is only the recommender's guess (expectedGrade); the user sets their own later.
// careerGrade is the older name for the same guess.
function normalizeRecommendation(raw) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = { reason: clean(value.reason, 2000) };
  const grade = [value.expectedGrade, value.careerGrade].find(item => item !== undefined && item !== '' && item !== null);
  if (grade !== undefined) {
    if (!GRADES.includes(grade)) throw new Error('INVALID_POSTING');
    out.expectedGrade = grade;
  }
  for (const name of LEVEL_KEYS) {
    if (value[name] === undefined || value[name] === null || value[name] === '' || value[name] === 0) continue;
    const level = Number(value[name]);
    if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('INVALID_POSTING');
    out[name] = level;
  }
  if (value.score !== undefined && value.score !== null && value.score !== '') {
    const score = Number(value.score);
    if (!Number.isInteger(score) || score < 0 || score > 100) throw new Error('INVALID_POSTING');
    out.score = score;
  }
  // What may not fit, next to the reason. How strongly it is recommended is the score (0~100).
  const concerns = clean(value.concerns, 1000);
  if (concerns) out.concerns = concerns;
  const by = clean(value.by, 60);
  if (by) out.by = by;
  return out;
}
const hasRecommendation = value => Boolean(value && (value.reason || value.concerns || value.expectedGrade || value.careerGrade || value.score !== undefined || LEVEL_KEYS.some(name => value[name])));

// Free tags the user (or a bot) puts on a posting: short, unique regardless of case, at most 20.
function normalizeTags(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('INVALID_POSTING');
  const seen = new Set(), out = [];
  for (const raw of value) {
    const tag = clean(raw, 30).replace(/^#+/, '').trim();
    if (!tag || seen.has(tag.toLocaleLowerCase())) continue;
    seen.add(tag.toLocaleLowerCase()); out.push(tag);
  }
  return out.slice(0, 20);
}
function setTags(item, value) {
  const tags = normalizeTags(value);
  if (tags.length) item.tags = tags; else delete item.tags;
  return item;
}

function newPosting(payload, source = 'manual') {
  const url = safeLink(payload?.url), title = clean(payload?.title, 300), description = clean(payload?.description, 40000);
  if (!url || !title) throw new Error('INVALID_POSTING');
  const company = clean(payload.company, 200);
  const externalId = clean(payload.externalId, 200) || digest([canonicalUrl(url), key(company), key(title)]);
  return { company, title, description, url, location: clean(payload.location, 200), experience: clean(payload.experience, 200),
    deadline: cleanDeadline(payload.deadline), alwaysOpen: payload.alwaysOpen === true,
    contentQuality: description.length >= 100 ? 'full' : 'partial', publishedAt: '',
    sources: [{ source, externalId, url }], closed: payload.closed === true,
    recommendation: normalizeRecommendation(payload.recommendation),
    companyInfo: normalizeCompanyInfo(payload.companyInfo), details: normalizeDetails(payload.details), facts: normalizeFacts(payload.facts),
    tags: normalizeTags(payload.tags) };
}

function mergePosting(items, raw) {
  const identity = source => `${source.source}:${source.externalId}`;
  const url = canonicalUrl(raw.url);
  let item = items.find(existing => existing.sources.some(a => raw.sources.some(b => identity(a) === identity(b))) || (url && canonicalUrl(existing.url) === url && sameVacancy(existing, raw)));
  // Only coalesce matching company, full title AND a known matching deadline.
  item ||= raw.company && raw.deadline ? items.find(existing => key(existing.company) === key(raw.company) && key(existing.title) === key(raw.title) && existing.deadline === raw.deadline) : null;
  if (item) {
    const sources = [...item.sources];
    for (const source of raw.sources) if (!sources.some(old => identity(old) === identity(source))) sources.push(source);
    const keep = {};
    if (item.contentQuality === 'full' && raw.contentQuality !== 'full') Object.assign(keep, { description: item.description, contentQuality: item.contentQuality });
    // A re-sent posting without a reason or levels never erases the ones already recorded.
    if (!hasRecommendation(raw.recommendation) && item.recommendation) keep.recommendation = item.recommendation;
    for (const name of ['companyInfo', 'details', 'facts']) if (!raw[name] && item[name]) keep[name] = item[name];
    // Tags only grow on a re-send, so tags the user put on are never lost.
    keep.tags = normalizeTags([...(item.tags || []), ...(raw.tags || [])]);
    for (const name of ['deadline', 'location', 'experience', 'company']) if (!raw[name] && item[name]) keep[name] = item[name];
    Object.assign(item, raw, keep, { sources, checkedAt: iso() });
    return { item, added: false };
  }
  if (!raw.tags.length) delete raw.tags;
  item = { ...raw, id: crypto.randomUUID(), discoveredAt: iso(), checkedAt: iso(), hidden: false };
  items.unshift(item); return { item, added: true };
}

function verifiedCareer(workspace) {
  const facts = (workspace.careerFacts || []).filter(item => item.status === 'verified' && !item.sensitive && item.category !== 'profile')
    .map(({ id, category, title, organization, period, description, achievements, skills }) => ({ id, category, title, organization, period, description, achievements, skills: list(skills) }));
  return { targetRole: clean(workspace.profile?.role, 300), desiredLocation: clean(workspace.profile?.desiredLocation, 300),
    facts, skills: [...new Set(facts.flatMap(item => item.skills))] };
}

function linkedJob(workspace, item) {
  return (workspace.jobs || []).find(job => job.id === item.savedJobId || (canonicalUrl(job.url) && canonicalUrl(job.url) === canonicalUrl(item.url) && sameVacancy(job, item)) ||
    (item.company && sameVacancy(job, item)));
}
function postingView(workspace, item) {
  const job = linkedJob(workspace, item);
  const applications = [...(workspace.applications || []), ...(workspace.archivedApplications || [])].filter(a => a.jobId === job?.id);
  const archived = job && !(workspace.applications || []).some(a => a.jobId === job.id) && (workspace.archivedApplications || []).some(a => a.jobId === job.id);
  const rejected = applications.some(a => ['불합격', '탈락'].includes(a.status));
  const skills = verifiedCareer(workspace).skills;
  const application = job && (workspace.applications || []).find(a => a.jobId === job.id);
  return { ...item, ...watchMatch(workspace, item), savedJobId: job?.id || item.savedJobId || '', applicationId: application?.id || '', suppressed: Boolean(rejected || archived),
    matchedKeywords: skills.filter(skill => key(`${item.title} ${item.description}`).includes(key(skill))) };
}
function savePosting(workspace, item) {
  let job = linkedJob(workspace, item);
  const recommendation = hasRecommendation(item.recommendation) ? { ...item.recommendation } : undefined;
  if (!job) {
    job = { id: crypto.randomUUID(), company: item.company || '기업명 확인 필요', role: item.title, location: item.location || '',
      deadline: item.deadline || '', alwaysOpen: Boolean(item.alwaysOpen), url: item.url, description: item.description,
      skills: [], discoveryPostingId: item.id, createdAt: iso() };
    workspace.jobs.unshift(job);
  }
  // The reason and levels travel with the job, so a later application starts from them.
  if (recommendation && !hasRecommendation(job.recommendation)) job.recommendation = recommendation;
  // Company facts and the posting's contents fill the job's company analysis, unless one exists already.
  const info = item.companyInfo || {}, details = item.details || {}, facts = item.facts || {};
  if (!job.companyAnalysis && (item.companyInfo || item.details || item.facts)) {
    const sources = [['잡플래닛', info.jobplanetUrl], ['블라인드', info.blindUrl], ['회사 홈페이지', info.homepage]].filter(([, url]) => url).map(([title, url]) => ({ title, url }));
    job.companyAnalysis = { overview: info.summary || '', products: [], industry: info.industry || '', culture: [], recentTopics: [],
      roleResponsibilities: details.duties || [], requirements: details.requirements || [], preferred: details.preferred || [], fitEvidence: facts.matchedRequirements || [],
      gaps: [...(facts.missingRequirements || []), ...(item.recommendation?.concerns ? [item.recommendation.concerns] : [])], interviewTopics: [], sources, analyzedAt: iso() };
  }
  if (!(job.skills || []).length && details.techStack) job.skills = [...details.techStack];
  item.savedJobId = job.id; return job;
}

// Registering a recommendation means the user wants to pursue it: it becomes an application at '관심' in 지원 관리.
function ensureApplication(workspace, job, item) {
  workspace.applications ||= [];
  const existing = workspace.applications.find(a => a.jobId === job.id);
  if (existing) return existing;
  const r = item.recommendation || {}, deadline = job.alwaysOpen ? '' : job.deadline || '';
  const memo = [...(item.decision?.reasons || []), item.decision?.note].filter(Boolean).join(' · ');
  const application = { id: crypto.randomUUID(), jobId: job.id, status: '관심', considering: false,
    expectedGrade: GRADES.includes(r.expectedGrade) ? r.expectedGrade : undefined,
    careerLevel: r.careerLevel || 0, compensationLevel: r.compensationLevel || 0, passLevel: r.passLevel || 0, workLevel: r.workLevel || 0,
    applicationFitScore: 0, compensationScore: 0, companyScore: 0, locationScore: 0, processScore: 0, priorityAdjustment: 0,
    appliedAt: '', nextProcess: '서류 마감', nextDate: deadline, next: '서류 마감',
    processSteps: [{ id: crypto.randomUUID(), name: '서류 마감', date: deadline, ...(deadline ? {} : { dateTbd: true }), status: '예정' }],
    memo, rejectionReason: '', createdAt: iso() };
  workspace.applications.unshift(application);
  return application;
}

// Undated clients may repeat a decision, but cannot reverse a decision they never saw.
function checkDecision(item, expected, kind, repeat = false) {
  const current = item.decision;
  const rejected = current?.kind === 'rejected' || item.hidden;
  const seen = typeof expected === 'string' && expected !== '' && expected === current?.decidedAt;
  if (expected != null && typeof expected !== 'string') throw new Error('INVALID_DECISION_TIME');
  if (kind === 'registered' && rejected && !(seen && current?.kind === 'rejected')) throw new Error('POSTING_REJECTED');
  if (!repeat && expected != null && expected !== (current?.decidedAt || '')) throw new Error('DECISION_CHANGED');
  if (kind && current && current.kind !== kind && !seen) throw new Error('DECISION_CHANGED');
}

function decidePosting(workspace, item, payload) {
  const kind = payload?.decision;
  if (!DECISIONS.includes(kind)) throw new Error('INVALID_DECISION');
  const { expectedDecidedAt } = payload;
  const replaceDetails = payload.replaceDetails ?? false;
  if (typeof replaceDetails !== 'boolean') throw new Error('INVALID_REPLACE_DETAILS');
  if (replaceDetails && (typeof expectedDecidedAt !== 'string' || !expectedDecidedAt.trim())) throw new Error('INVALID_DECISION_TIME');
  if ((payload.reasons !== undefined && !Array.isArray(payload.reasons)) ||
      (replaceDetails && (!Array.isArray(payload.reasons) || typeof payload.note !== 'string'))) throw new Error('INVALID_DECISION_DETAILS');
  const previous = item.decision;
  const same = previous?.kind === kind;

  // Old forms and MCP send [] and '' even when no details were entered. Preserve each
  // field independently. Never copy a rejection reason into a new application.
  const keep = same && !replaceDetails;
  const incoming = [...new Set(list(payload.reasons).map(value => clean(value, 60)).filter(Boolean))].slice(0, 10);
  const reasons = keep && !incoming.length ? previous.reasons : incoming;
  const note = clean(payload.note, 1000) || (keep ? previous.note : '');
  // A retry can arrive after the first response was lost. Only a normal save
  // with no effective changes can succeed without matching the observed version.
  const unchanged = same && previous.note === note && JSON.stringify(previous.reasons) === JSON.stringify(reasons);
  checkDecision(item, expectedDecidedAt, kind, unchanged && !replaceDetails);
  if (replaceDetails && !same) throw new Error('DECISION_CHANGED');
  if (!unchanged) {
    const last = Date.parse(previous?.decidedAt);
    const decidedAt = new Date(Math.max(Date.now(), Number.isFinite(last) ? last + 1 : 0)).toISOString();
    item.decision = { kind, reasons, note, decidedAt };
  }
  if (unchanged || replaceDetails) {
    // A retry or reason-only edit must not recreate an archived application.
    const job = kind === 'registered' ? linkedJob(workspace, item) || null : null;
    const application = job && workspace.applications?.find(a => a.jobId === job.id);
    const archived = job && workspace.archivedApplications?.some(a => a.jobId === job.id);
    // Older registrations may have saved only the job. Finish them on an explicit interest save.
    if (replaceDetails || kind === 'rejected' || application || archived) return { job, application: application || null };
  }
  if (kind === 'registered') { item.hidden = false; const job = savePosting(workspace, item); return { job, application: ensureApplication(workspace, job, item) }; }
  item.hidden = true; return { job: null, application: null };
}

module.exports = { ensureDiscovery, mergePosting, newPosting, normalizeRecommendation, verifiedCareer, postingView, savePosting, checkDecision, decidePosting,
  isDeletedPosting, deletePosting, setTags, canonicalUrl, safeLink };
