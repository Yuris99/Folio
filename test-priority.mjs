import { calculateDeadlineScore, clampScore, getPriorityBreakdown, getPriorityLabel } from './src/priority.ts';
import { scheduleWorkspace, matchesApplicationTab, applicationStatuses, applicationDeadlineForSort, applicationWaitingPeriod, compareApplicationWaiting, normalizedApplicationStatus, statusClass, daysUntil, processStageGroup } from './src/utils.ts';
import { dashboardRecommendations, employmentBadge, expectedGradeOf, experienceBadge, isClosedRecommendation, recommendationLevels, recommendationScoreLabel, matchesRecommendationTab, salaryRange } from './src/recommendations.ts';

function assert(condition, message) {
  if (!condition) throw new Error(`Priority test failed: ${message}`);
}

const recommendationNow = Date.parse('2026-10-02T14:59:59Z');
const posting = { id:'new', company:'회사', title:'개발자', deadline:'2026-10-02', closed:false, hidden:false, publishedAt:'2026-10-02', discoveredAt:'2026-10-02' };
assert(!isClosedRecommendation(posting, recommendationNow), 'recommendation remains open through Korean deadline day');
assert(isClosedRecommendation(posting, recommendationNow + 1000), 'recommendation expires at Korean midnight');
assert(isClosedRecommendation({...posting, deadline:'2026-10-02T18:00:00+09:00'}, recommendationNow), 'explicit recommendation deadline is respected');
const recommendations = [posting, {...posting,id:'hidden',hidden:true}, {...posting,id:'rejected',suppressed:true}, {...posting,id:'closed',closed:true}, {...posting,id:'expired',deadline:'2026-10-01'}, {...posting,id:'bot',recommendation:{reason:'봇 사유',score:90},publishedAt:'2026-10-01'}, {...posting,id:'fit',analysis:{score:80},publishedAt:'2026-10-01'}, {...posting,id:'fit-low',analysis:{score:60},publishedAt:'2026-10-01'}];
assert(dashboardRecommendations(recommendations, recommendationNow).map(item=>item.id).join(',') === 'bot,fit,fit-low,new', 'dashboard ranks open recommendations by fit, then most recent');
assert(recommendations.filter(item=>matchesRecommendationTab(item,'추천',recommendationNow)).map(item=>item.id).join(',') === 'new,bot,fit,fit-low', 'default tab hides expired, deleted and rejected postings');
assert(!matchesRecommendationTab({...posting,savedJobId:'job'},'추천',recommendationNow) && matchesRecommendationTab({...posting,savedJobId:'job'},'등록함',recommendationNow), 'registered postings move from the queue to the registered tab');
assert(matchesRecommendationTab({...posting,deadline:'2026-10-01',decision:{kind:'registered',reasons:[],note:'',decidedAt:''}},'등록함',recommendationNow), 'registered tab keeps the record after the deadline');
assert(!dashboardRecommendations([{...posting,savedJobId:'job'}], recommendationNow).length, 'dashboard excludes registered postings');
assert(recommendations.filter(item=>matchesRecommendationTab(item,'마감됨',recommendationNow)).map(item=>item.id).join(',') === 'closed,expired', 'expired collection remains accessible for review and removal');
assert(matchesRecommendationTab({...posting,hidden:true,closed:true},'거절함',recommendationNow), 'rejected expired postings remain recoverable');
assert(!matchesRecommendationTab({...posting,hidden:true},'추천',recommendationNow), 'rejected postings disappear from the queue');
assert(!matchesRecommendationTab({...posting,hidden:true,suppressed:true},'거절함',recommendationNow), 'rejected linked postings stay excluded from other tabs');
assert(recommendations[0].id === 'new' && recommendations.length === 8, 'dashboard selection preserves source records');
assert(recommendationScoreLabel({...posting,recommendation:{reason:'',score:72}}) === '추천도 72점', 'a bot or hand-entered score is shown');
const exp = experience => experienceBadge({ experience })?.label ?? null;
assert(exp('신입') === '신입' && exp('경력 3년 이상') === '경력 3년 이상' && exp('신입·경력 3년 이하') === '신입·경력 3년 이하', 'experience text is read as new or years of experience');
assert(exp('경력 2~5년') === '경력 2~5년' && exp('경력 무관') === '경력 무관' && exp('3년 이상') === '경력 3년 이상' && exp('') === null, 'ranges, any experience, and missing text');
assert(experienceBadge({ experience: '확인 필요', facts: { experienceType: '경력', experienceMin: 5 } }).label === '경력 5년 이상', 'recommender values come before the text');
const emp = (title, facts) => employmentBadge({ title, experience: '', facts })?.label ?? null;
assert(emp('[전환형 인턴] 백엔드') === '전환형 인턴' && emp('백엔드 인턴 (정규직 전환)') === '전환형 인턴' && emp('체험형 인턴') === '인턴' && emp('백엔드 (계약직)') === '계약직' && emp('백엔드 개발자') === null, 'employment type is read from the title');
assert(emp('백엔드 개발자', { employmentType: '정규직' }) === '정규직', 'the recommender value is used when given');
assert(salaryRange(4800, 5500) === '4,800만~5,500만 원' && salaryRange(4800) === '4,800만 원 이상' && salaryRange(undefined, 12000) === '1억 2,000만 원 이하' && salaryRange() === '', 'pay range reads in 만 원');
assert(recommendationScoreLabel({...posting,analysis:{score:null,summary:''}}) === '', 'no score means no badge, never zero');
assert(recommendationLevels({reason:'',careerLevel:5,expectedGrade:'A',workLevel:2}).map(r=>r.label+r.level).join(',') === '커리어 가치5,예상 직무선호도A,근무 조건2', 'filled levels are listed in the priority order');
assert(expectedGradeOf({reason:'',careerGrade:'B'}) === 'B' && expectedGradeOf({reason:'',expectedGrade:'S',careerGrade:'B'}) === 'S', 'older postings stored the expected grade as careerGrade');
console.log('PASS dashboard recommendations');

assert(applicationStatuses.includes('불합격'), 'rejected status is selectable');
assert(normalizedApplicationStatus('불합격') === '불합격', 'rejected status is preserved');
assert(normalizedApplicationStatus('탈락') === '불합격', 'legacy rejected status is preserved');
assert(statusClass('불합격') === 'closed', 'rejected status uses closed styling');
assert(calculateDeadlineScore('2026-09-02', new Date('2026-09-02T09:00:00')) === 15, 'D-day bonus');
assert(calculateDeadlineScore('2026-09-03', new Date('2026-09-02T09:00:00')) === 15, 'D-1 bonus');
assert(calculateDeadlineScore('2026-09-05', new Date('2026-09-02T09:00:00')) === 10, 'D-3 bonus');
assert(calculateDeadlineScore('2026-09-09', new Date('2026-09-02T09:00:00')) === 5, 'D-7 bonus');
assert(calculateDeadlineScore('2026-09-10', new Date('2026-09-02T09:00:00')) === 0, 'D-8 has no bonus');
assert(daysUntil('2026-09-03T07:00', new Date('2026-09-02T09:00:00')) === 0, '22 hours remaining is D-DAY');
assert(daysUntil('2026-09-03T23:00', new Date('2026-09-02T09:00:00')) === 1, '38 hours remaining is D-1');
assert(daysUntil('2026-09-04T08:59', new Date('2026-09-02T09:00:00')) === 1, 'under 48 hours remaining is D-1');
assert(daysUntil('2026-09-03T09:00', new Date('2026-09-02T09:00:00')) === 1, 'exactly 24 hours remaining is D-1');
assert(daysUntil('2026-09-04T09:00', new Date('2026-09-02T09:00:00')) === 2, 'exactly 48 hours remaining is D-2');
assert(daysUntil('2026-09-02', new Date('2026-09-02T09:00:00')) === 0, 'date-only deadline today is D-DAY');
assert(daysUntil('2026-09-02T09:00', new Date('2026-09-02T09:00:01')) === -1, 'just expired deadline is negative');
assert(daysUntil('2026-09-02T08:00', new Date('2026-09-02T09:00:00')) === -1, 'expired deadline is negative');
assert(calculateDeadlineScore('2026-09-01', new Date('2026-09-02T09:00:00')) === 0, 'expired deadline score');
const alwaysOpen = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'S' }, { id:'j', company:'회사', role:'Backend', deadline:'2026-09-03', alwaysOpen:true, url:'', description:'', skills:[] });
assert(alwaysOpen.deadline === 0, 'always-open deadline score');
const activeProcess = getPriorityBreakdown({ id:'a', jobId:'j', status:'전형 진행', next:'', careerGrade:'S' }, { id:'j', company:'회사', role:'Backend', deadline:'2099-09-02', url:'', description:'', skills:[] });
assert(activeProcess.deadline === 0, 'active process excludes deadline score');
assert(clampScore(120, 0, 100) === 100, 'upper clamp');
assert(getPriorityLabel(85) === '최우선' && getPriorityLabel(84) === '적극 지원', 'priority threshold');
const job = { id:'j', company:'회사', role:'Backend', deadline:'', url:'', description:'', skills:[] };
const deadlineJob = { ...job, deadline:'2099-06-10T18:00' };
const preparing = { id:'preparing', jobId:'j', status:'지원 준비', next:'' };
const interviewing = { id:'interviewing', jobId:'j', status:'전형 진행', next:'', processSteps:[{ id:'done', name:'서류 마감', date:'2099-06-01T18:00', status:'완료' }, { id:'next', name:'1차 면접', date:'2099-06-09T10:00', status:'예정' }] };
assert(applicationDeadlineForSort(interviewing, deadlineJob) < applicationDeadlineForSort(preparing, deadlineJob), 'next interview is sorted against document deadline');
assert(applicationDeadlineForSort({ ...interviewing, processSteps:[], nextDate:'2099-06-08T10:00' }, deadlineJob) < applicationDeadlineForSort(interviewing, deadlineJob), 'legacy next date is used when steps are absent');
assert(applicationDeadlineForSort({ ...interviewing, processSteps:[{ ...interviewing.processSteps[1], dateTbd:true }] }, deadlineJob) === Infinity, 'undated next step is sorted last');
assert(applicationDeadlineForSort(preparing, { ...deadlineJob, alwaysOpen:true }) === Infinity, 'always-open preparation has no deadline');

const waitNow = new Date('2026-10-08T12:00:00');
const waitingJob = { ...job, deadline:'2026-09-20T18:00' };
const oldWaiting = { id:'old-wait', jobId:'j', status:'전형 진행', next:'', pinned:false, processSteps:[{ id:'doc', name:'서류 마감', date:'2026-09-20T18:00', status:'완료' }, { id:'next', name:'서류 결과', date:'', dateTbd:true, status:'예정' }] };
const recentWaiting = { ...oldWaiting, id:'recent-wait', pinned:true, processSteps:[...oldWaiting.processSteps.slice(0, 1), { id:'test', name:'코딩 테스트', date:'2026-10-05T10:00', status:'완료' }] };
assert(applicationWaitingPeriod(oldWaiting, waitingJob, waitNow)?.days === 17, 'document wait counts full elapsed days from deadline');
assert(applicationWaitingPeriod(oldWaiting, waitingJob, waitNow)?.label === '서류 마감', 'waiting badge identifies its date source');
assert(applicationWaitingPeriod(recentWaiting, waitingJob, waitNow)?.days === 3, 'latest completed stage replaces the document deadline');
assert(compareApplicationWaiting(oldWaiting, waitingJob, recentWaiting, waitingJob, waitNow) < 0, 'longest wait comes first regardless of pinned status');
assert(applicationDeadlineForSort(oldWaiting, waitingJob) === Infinity && compareApplicationWaiting(oldWaiting, waitingJob, recentWaiting, waitingJob, waitNow) < 0, 'undated deadline ties use the waiting duration');
assert(applicationWaitingPeriod(interviewing, deadlineJob, waitNow) === null, 'known next interview is not awaiting a schedule');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[], nextDate:'2026-10-09' }, waitingJob, waitNow) === null, 'legacy dated next step is not waiting');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[...oldWaiting.processSteps.slice(0,1), { id:'tbd', name:'面接', date:'2026-10-10', dateTbd:true, status:'예정' }] }, waitingJob, waitNow)?.days === 17, 'TBD ignores a leftover next date');
assert(applicationWaitingPeriod({ ...oldWaiting, status:'결과 대기' }, waitingJob, waitNow)?.days === 17, 'final result waits can be sorted');
for (const status of ['관심', '지원 준비', '불합격', '탈락', '합격', '포기', '마감']) assert(applicationWaitingPeriod({ ...oldWaiting, status }, waitingJob, waitNow) === null, `${status} is not an active wait`);
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[] }, waitingJob, waitNow)?.label === '서류 마감', 'legacy submissions fall back to a past document deadline');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[], appliedAt:'2026-10-01T09:00' }, { ...waitingJob, alwaysOpen:true }, waitNow)?.days === 7, 'always-open submission falls back to the actual submission date');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[], createdAt:'2026-09-01', updatedAt:'2026-10-07' }, job, waitNow) === null, 'registration and editing dates never fabricate a wait');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[{ id:'unknown', name:'면접', date:'invalid', status:'완료' }] }, waitingJob, waitNow) === null, 'invalid completed-stage dates remain unknown');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[{ id:'future', name:'면접', date:'2026-10-09', status:'완료' }] }, waitingJob, waitNow) === null, 'future completed dates cannot create negative waits');
assert(applicationWaitingPeriod({ ...oldWaiting, processSteps:[{ id:'unknown', name:'면접', date:'2026-10-01', dateTbd:true, status:'완료' }] }, waitingJob, waitNow) === null, 'unknown completed dates do not reuse an earlier stage');
assert(applicationWaitingPeriod({ ...recentWaiting, processSteps:[...recentWaiting.processSteps, { id:'cancelled', name:'취소 단계', date:'2026-10-07', status:'취소' }] }, waitingJob, waitNow)?.days === 3, 'cancelled stages never reset a wait');
assert(compareApplicationWaiting(oldWaiting, waitingJob, preparing, job, waitNow) < 0, 'unknown and non-waiting records follow known waits');
assert(compareApplicationWaiting(preparing, job, preparing, job, waitNow) === 0, 'two unknown waits preserve their existing order');
console.log('PASS application waiting duration and sorting');
// Today's date in the machine's own timezone (toISOString alone gives the UTC date, a day behind in Korea before 9 a.m.).
const localToday = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
// 지원 가치 = 커리어 30 + 직무선호 20 + 연봉 20 + 합격 20 + 근무 10, 단계 비율 5=100% 4=85% 3=65% 2=40% 1=15%
const full = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'S', careerLevel:5, compensationLevel:5, passLevel:5, workLevel:5 }, job);
assert(full.value === 100 && full.missing.length === 0, 'all top levels make 100');
const empty = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'' }, job);
assert(empty.value === 65 && empty.missing.length === 5, 'unentered criteria count as middle, not zero');
const mixed = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'B', careerLevel:4, compensationLevel:3, passLevel:4, workLevel:1 }, job);
assert(mixed.value === 70, 'weighted level calculation (25.5 + 13 + 13 + 17 + 1.5)');
const guessed = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', expectedGrade:'S' }, job);
assert(guessed.levels.preference === 5 && guessed.preferenceExpected && guessed.missing.length === 4, 'the expected grade counts until the user decides');
const decided = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'D', expectedGrade:'S' }, job);
assert(decided.levels.preference === 1 && !decided.preferenceExpected, 'the grade the user sets wins over the expected one');
const urgent = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'D', careerLevel:1, compensationLevel:1, passLevel:1, workLevel:1 }, { ...job, deadline: localToday });
assert(urgent.deadline === 15 && urgent.final === urgent.value + 15 && urgent.sortScore === urgent.final, 'deadline bonus is added to the displayed score and grade');
assert(getPriorityLabel(getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'' }, { ...job, deadline: localToday }).final) === '적극 지원', 'urgent average job moves up one grade (65 + 15)');
assert(urgent.sortScore < full.sortScore, 'deadline cannot lift a low-value job above a high-value one');
const legacy = getPriorityBreakdown({ id:'a', jobId:'j', status:'관심', next:'', careerGrade:'B', applicationFitScore:18, compensationScore:15, companyScore:5, locationScore:10, processScore:8 }, job);
assert(legacy.levels.pass === 4 && legacy.levels.compensation === 5 && legacy.levels.career === 5 && legacy.levels.work === 5, 'legacy numeric scores migrate to levels');
assert(!('adjustment' in legacy), 'manual adjustment excluded');
console.log('PASS priority calculation');

assert(matchesApplicationTab("불합격", "전체"), "rejected applications included in all tab");
assert(matchesApplicationTab("탈락", "전체"), "legacy rejections included in all tab");
assert(!matchesApplicationTab("탈락", "결과 대기"), "legacy rejection excluded from waiting tab");
assert(matchesApplicationTab("탈락", "불합격"), "legacy rejection shown in rejection tab");
assert(matchesApplicationTab("전형 진행", "전체"), "active application remains visible");
const scheduleFixture = { applications: [{id:"a",jobId:"j",status:"불합격",processSteps:[{id:"step",date:"2099-01-01",status:"예정"}]}], archivedApplications: [], jobs:[{id:"j",company:"회사",role:"개발자",deadline:"2099-01-01"},{id:"other",company:"회사",role:"디자이너"}], interviews:[{id:"hidden",company:" 회사 ",role:"개발자",date:"2099-01-01"},{id:"visible",company:"회사",role:"디자이너",date:"2099-01-01"}], tasks:[] };
const filteredSchedule = scheduleWorkspace(scheduleFixture);
assert(filteredSchedule.applications.length === 0, "rejected process dates and todos hidden");
assert(filteredSchedule.jobs.length === 1, "rejected deadline hidden");
assert(filteredSchedule.interviews.length === 1 && filteredSchedule.interviews[0].id === "visible", "only related interviews hidden");
assert(scheduleFixture.applications[0].processSteps.length === 1, "schedule records preserved");
const reopened = scheduleWorkspace({...scheduleFixture,applications:[{...scheduleFixture.applications[0],status:"전형 진행"}]});
assert(reopened.applications.length === 1 && reopened.interviews.length === 2, "reopening restores schedule visibility");
const archivedSchedule = scheduleWorkspace({...scheduleFixture,applications:[],archivedApplications:scheduleFixture.applications});
assert(archivedSchedule.interviews.length === 1, "archiving rejection does not revive interview");

// Execute the production Google Calendar builder and sync against an isolated mock.
const { readFileSync } = await import("node:fs");
const { runInNewContext } = await import("node:vm");
const serverSource = readFileSync(new URL("./server.js", import.meta.url), "utf8");
const calendarCode = serverSource.slice(serverSource.indexOf("function completePastProcessSteps("), serverSource.indexOf("function assertDataDirectoryWritable(")) +
  serverSource.slice(serverSource.indexOf("function checkCalendarConnection("), serverSource.indexOf("function calendarSyncFailure("));
const requests = [];
const context = { structuredClone, AbortSignal, GOOGLE_CLIENT_ID:"", GOOGLE_CLIENT_SECRET:"", URLSearchParams, db:{users:{}}, now:()=>"2099-01-01", saveUser:(user,changes)=>Object.assign(user,changes), fetch:async(url, options)=>{if(url.includes("oauth2."))return Response.json({access_token:"test-token"});requests.push({url,method:options.method}); return {ok:true,status:204};} };
runInNewContext(calendarCode, context);
const built = context.folioCalendarEvents(scheduleFixture);
assert(built.events.length === 1 && built.events[0].key === "interview:visible", "Google calendar excludes rejected deadline, process and interview");
const deadlineFixture = { applications: [{id:"b",jobId:"k",status:"지원 준비",processSteps:[{id:"doc",name:"서류 마감",date:"2099-02-01T18:00",status:"예정"},{id:"moved",name:"서류 마감",date:"2099-02-05",status:"예정"},{id:"int",name:"1차 면접",date:"2099-02-10T14:00",status:"예정"}]}], archivedApplications: [], jobs:[{id:"k",company:"회사",role:"개발자",deadline:"2099-02-01T18:00"}], interviews:[], tasks:[] };
const deadlineKeys = context.folioCalendarEvents(deadlineFixture).events.map((item) => item.key).sort();
assert(JSON.stringify(deadlineKeys) === JSON.stringify(["job:k","process:b:int","process:b:moved"]), "document deadline step is not duplicated when it matches the job deadline");
const user = {id:"u",workspace:{...scheduleFixture,interviews:[scheduleFixture.interviews[0]]},googleCalendar:{refreshToken:"test",eventIds:{"job:j":"deadline-event","process:a:step":"process-event","interview:hidden":"interview-event"}}};
context.db.users.u = user;
const synced = await context.syncGoogleCalendar(user);
assert(Object.keys(user.googleCalendar.eventIds).length === 0 && user.googleCalendar.lastSyncedAt === synced.lastSyncedAt, "calendar save reflects removed entries");
assert(synced.removed === 3 && synced.total === 0, "previously synced rejected events removed");
assert(requests.length === 3 && requests.every(item=>item.method === "DELETE"), "no rejected events recreated");
console.log("PASS rejection filtering and Google Calendar cleanup");

const { applicationStats, documentOutcome } = await import('./src/utils.ts');
const statsFixture = [
  { id: 's1', jobId: 'j1', status: '관심', next: '', documentResult: '합격' },
  { id: 's2', jobId: 'j2', status: '전형 진행', next: '', documentResult: '합격' },
  { id: 's3', jobId: 'j3', status: '불합격', next: '', documentResult: '불합격' },
  { id: 's4', jobId: 'j4', status: '결과 대기', next: '' },
  { id: 's5', jobId: 'j5', status: '결과 대기', next: '', documentResult: '합격' },
  { id: 's6', jobId: 'j6', status: '불합격', next: '', documentResult: '합격' },
  { id: 's7', jobId: 'j7', status: '불합격', next: '' }
];
assert(documentOutcome(statsFixture[0]) === 'not-submitted', 'interested application is not submitted');
assert(documentOutcome(statsFixture[1]) === 'passed', 'manual document pass');
assert(documentOutcome(statsFixture[2]) === 'failed', 'manual document fail');
assert(documentOutcome(statsFixture[3]) === 'pending', 'no result recorded yet is pending');
assert(documentOutcome(statsFixture[5]) === 'passed', 'rejection after interview still passed documents');
assert(documentOutcome(statsFixture[6]) === 'unrecorded', 'rejection without document result is excluded');
const summary = applicationStats(statsFixture);
assert(summary.submitted === 6 && summary.passed === 3 && summary.failed === 1 && summary.pending === 1, 'document stats counts');
assert(summary.passRate === 75, 'document pass rate excludes pending and unrecorded');
assert(summary.milestone === 0 && summary.nextMilestone === 10 && summary.milestoneProgress === 60, 'milestone progress');
assert(applicationStats(Array.from({ length: 23 }, (_, index) => ({ id: `m${index}`, jobId: 'j', status: '결과 대기', next: '' }))).milestone === 20, '10-application milestones');
console.log('PASS document pass rate and milestones');

const { stageResultStats, weeklySubmissions, canonicalStageName, statsApplications } = await import('./src/utils.ts');
const stageFixture = [
  { id: 'a', jobId: 'j', status: '전형 진행', next: '', processSteps: [{ id: '1', name: '1차 면접', date: '', status: '완료', result: '합격' }, { id: '2', name: '코딩 테스트', date: '', status: '완료', result: '불합격' }] },
  { id: 'b', jobId: 'j', status: '불합격', next: '', processSteps: [{ id: '3', name: '1차 면접', date: '', status: '완료', result: '불합격' }, { id: '4', name: '커피챗', date: '', status: '완료', result: '합격' }] }
];
const stageRows = stageResultStats(stageFixture);
assert(stageRows.map((row) => row.name).join(',') === '코딩 테스트,1차 면접,커피챗', 'stages follow process order, custom stages last');
assert(stageRows[1].passed === 1 && stageRows[1].failed === 1, 'stage pass/fail counts');
const weekly = weeklySubmissions([
  { id: 'w1', jobId: 'j', status: '결과 대기', next: '', appliedAt: '2026-09-28T10:00' },
  { id: 'w2', jobId: 'j', status: '전형 진행', next: '', appliedAt: '2026-09-21' },
  { id: 'w3', jobId: 'j', status: '지원 준비', next: '', appliedAt: '2026-09-28' },
  { id: 'w4', jobId: 'j', status: '결과 대기', next: '', appliedAt: '2026-01-01' }
], 4, new Date('2026-09-30T12:00:00'));
assert(weekly.length === 4 && weekly[3].count === 1 && weekly[2].count === 1 && weekly[0].count === 0, 'weekly submissions bucket by Monday week, skip unsubmitted and old');
console.log('PASS stage and weekly statistics');

const stageOf = (steps) => processStageGroup({ id: 's', jobId: 'j', status: '전형 진행', next: '', processSteps: steps.map(([name, status], index) => ({ id: String(index), name, date: '', status })) });
assert(stageOf([['서류 마감', '완료'], ['서류 결과', '예정']]) === '서류 심사', 'document review stage');
assert(stageOf([['서류 결과', '완료'], ['코테', '예정']]) === '테스트', 'coding test grouped as test');
assert(stageOf([['서류 결과', '완료'], ['AI 역량검사', '예정']]) === '테스트', 'AI competency test grouped as test');
assert(stageOf([['인적성 검사', '완료'], ['최종 면접', '진행 중'], ['처우 협의', '예정']]) === '면접', 'in-progress step wins and final interview is an interview');
assert(stageOf([['1차 면접', '완료'], ['처우 협의', '예정']]) === '최종 조율', 'offer stage');
assert(stageOf([['최종 면접', '완료'], ['채용검진', '예정']]) === '최종 조율', 'medical check grouped as final stage');
assert(stageOf([]) === '단계 미등록', 'no steps');
console.log('PASS process stage groups');

const canonical = (name) => canonicalStageName(name);
assert(canonical('1차면접') === '1차 면접' && canonical('1차 실무 면접') === '1차 면접' && canonical('실무면접') === '1차 면접', 'first interview variants merge');
assert(canonical('2차 임원면접') === '2차 면접' && canonical('임원 면접') === '임원 면접' && canonical('최종면접') === '최종 면접', 'numbered interviews win over executive label');
assert(canonical('인적성 검사') === '인적성' && canonical('SKCT') === '인적성' && canonical('GSAT') === '인적성', 'aptitude test variants merge');
assert(canonical('AI 역량검사') === 'AI 역량검사' && canonical('AI면접') === 'AI 역량검사' && canonical('역검') === 'AI 역량검사', 'AI competency variants merge');
assert(canonical('필기 시험') === '필기' && canonical('코테') === '코딩 테스트' && canonical('서류 마감') === '서류' && canonical('채용검진') === '채용검진', 'other well-known stages');
assert(canonical('커피 챗') === '커피 챗', 'unknown stage keeps its name');
const mergedRows = stageResultStats([
  { id: 'x', jobId: 'j', status: '불합격', next: '', processSteps: [{ id: '1', name: '서류 마감', date: '', status: '완료', result: '합격' }, { id: '2', name: '1차면접', date: '', status: '완료', result: '불합격' }] },
  { id: 'y', jobId: 'j', status: '전형 진행', next: '', processSteps: [{ id: '3', name: '서류 결과', date: '', status: '완료', result: '합격' }, { id: '4', name: '1차 면접', date: '', status: '완료', result: '합격' }] }
]);
assert(mergedRows.map((row) => `${row.name}:${row.passed}/${row.failed}`).join(',') === '1차 면접:1/1', 'stage statistics merge similar names and leave documents to the pass rate');
assert(statsApplications({ applications: [{ id: 'active' }], archivedApplications: [{ id: 'archived' }] }).map((item) => item.id).join() === 'active', 'applications moved to the job vault are excluded from statistics');
console.log('PASS well-known stage names and archived exclusion');

const { buildPriorityPrompt, parsePriorityResult } = await import('./src/priority.ts');
const prompt = buildPriorityPrompt({ company: '네이버', role: '백엔드', location: '성남', deadline: '2026-10-03', url: 'https://example.com', description: 'C++ 서버 개발' }, { location: '서울 양천구', skills: ['C++', 'Linux'] });
assert(prompt.includes('커리어 가치 (30점)') && prompt.includes('직무선호도 (20점 · 내가 결정)') && prompt.includes('네이버') && prompt.includes('C++, Linux'), 'prompt includes criteria, job and profile');
const parsed = parsePriorityResult('분석...\n```json\n{"career": 4, "preference_suggestion": "a", "compensation": null, "pass": "5", "work": 9, "check": "근무지 확인"}\n```');
assert(parsed && parsed.levels.career === 4 && parsed.levels.compensation === undefined && parsed.levels.pass === 5 && parsed.levels.work === undefined && parsed.preferenceSuggestion === 'A' && parsed.check === '근무지 확인', 'AI result JSON parsed, invalid levels ignored');
assert(parsePriorityResult('JSON 없음') === null, 'missing JSON reported');
console.log('PASS priority prompt');
