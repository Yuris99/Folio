import { nextAction } from '../applicationFlow';
import { DraftCareer } from '../career/CareerFinder';
import { appendSnippet } from '../career/model';
import { DateInput } from '../components/DateInput';
import { matchesInterview } from "../today";
import { useLayoutEffect, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApplicationConflict } from '../api';
import { EmptyState, FormSaveError, PageHead } from '../components/Common';
import { expectedGradeOf } from '../recommendations';
import { clearFieldError, explainFieldError } from '../components/fieldErrors';
import { Modal } from '../components/Modal';
import { DateTimeInput } from '../components/DateTimeInput';
import { DeadlineCountdown } from '../components/DeadlineCountdown';
import { Icon } from '../components/Icon';
import { JobLinks } from '../components/JobLinks';
import { PriorityEditor, type PriorityInput } from '../components/PriorityEditor';
import { JobDeleteDialog, JobWorkspace } from '../components/JobWorkspace';
import { useFormSave, usePendingAction } from '../hooks/usePendingAction';
import type { ApplicationWrites, Mutation } from '../hooks/useFolio';
import type { ApplicationPayload, ApplicationProcessStep, DocumentResult, Job, View, Workspace } from '../types';
import { CAREER_GRADES, PRIORITY_CRITERIA, getPriorityBreakdown, priorityLevels, getPriorityLabel, isClosedApplication, priorityClass } from '../priority';
import { statsApplications, applicationStats, applicationDeadlineForSort, applicationWaitingPeriod, compareApplicationWaiting, currentProcessStep, processStageGroup, processStageGroups, type ProcessStageGroup, isRejected, isSubmitted, matchesApplicationTab, applicationStatuses, dateLabel, dateTimeInputValue, daysUntil, duplicatesJobDeadline, getJob, nextProcesses, normalizedApplicationStatus, statusClass } from '../utils';

const STEP_STATUS_CYCLE: ApplicationProcessStep['status'][] = ['예정', '진행 중', '완료'];
const nextStepStatus = (status: ApplicationProcessStep['status']) => STEP_STATUS_CYCLE[(STEP_STATUS_CYCLE.indexOf(status) + 1) % STEP_STATUS_CYCLE.length];
const documentResultClass = (result?: DocumentResult) => result === '합격' ? 'pass' : result === '불합격' ? 'fail' : 'pending';
const processStepClass = (status: ApplicationProcessStep['status']) => ({ '예정': 'planned', '진행 중': 'active', '완료': 'done', '취소': 'cancelled' })[status];
// POST /applications가 회사·직무로 공고를 찾는 기준과 맞춥니다.
const jobKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

function retainedValue(value?: string) {
  return value && <small className="retained-value" title={value} role="status">기존 값 유지 · {value}</small>;
}

function documentDate(step: ApplicationProcessStep) {
  if (!step.date || step.dateTbd) return '날짜 미정';
  return step.timeTbd ? `${step.date.slice(0, 10)} · 시간 미정` : step.date.replace('T', ' ');
}

type ApplicationSort = 'recent' | 'priority' | 'grade' | 'deadline' | 'waiting' | 'company';

type RecordView = Workspace['applications'][number];

// 다른 탭에서는 단계만 진행했고, 이 창에서는 단계 순서나 결과를 건드리지 않은 경우만 이어 씁니다.
function canKeepDraft(base: RecordView, current: RecordView, draft: ApplicationProcessStep[]) {
  const previous = base.processSteps || [];
  const incoming = current.processSteps || [];
  if (!previous.length || previous.length !== draft.length || previous.length !== incoming.length) return false;
  if (isRejected(base.status) || isRejected(current.status)) return false;
  const unchangedFields = ({ processSteps, status, appliedAt, documentResult, nextProcess, next, nextDate, updatedAt, ...rest }: RecordView) => JSON.stringify(rest);
  if (unchangedFields(base) !== unchangedFields(current)) return false;
  return previous.every((step, i) => {
    const remote = incoming[i];
    if (!step.id || step.id !== remote.id || step.name !== remote.name) return false;
    // 단계명만 옮깁니다. 양쪽이 같은 글이나 할 일을 고쳤다면 자동으로 합치지 않습니다.
    return JSON.stringify({ ...draft[i], name:step.name }) === JSON.stringify(step);
  }) && previous.some((step,i) => step.status !== '완료' && incoming[i].status === '완료');
}

export function ApplicationsPage({ owner, workspace, navigate, mutate, writes, leaveGuard }: {
  owner: string;
  leaveGuard: { current: (() => boolean) | null };
  workspace: Workspace;
  navigate: (view: View, params?: Record<string, string>) => void;
  mutate: Mutation;
  writes: ApplicationWrites;
}) {
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  // 목록을 다시 받아도 작성 중인 양식이 최신 기록을 기준으로 저장된 것처럼 바뀌지 않아야 합니다.
  const [snapshot, setSnapshot] = useState<{ application: RecordView; job?: Job; initialStatus: string }>();
  const editing = snapshot?.application;
  const editingId = editing?.id;
  const save = useFormSave(mutate);
  const [modalOpen, setModalOpen] = useState(false);
  const scoring = workspace.preferences.scoring === 'junior';
  const stageChoices = workspace.preferences.stages === 'simple' ? ['서류 마감', '면접', '최종 결과'] : nextProcesses;
  const [processSteps, setProcessSteps] = useState<ApplicationProcessStep[]>([]);
  const [alignStepId, setAlignStepId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [editStatus, setEditStatus] = useState('관심');
  const [rejectApplication, setRejectApplication] = useState<Workspace['applications'][number]>();
  const [rejectReason, setRejectReason] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);
  // 불합격한 단계: 'documents'(서류) · 단계 id · ''(기록 안 함)
  const [rejectStage, setRejectStage] = useState('');
  const [calendarWarning, setCalendarWarning] = useState('');
  // 방금 넘긴 단계를 되돌릴 수 있게 넘기기 전 값을 잠시 보관합니다.
  const [advanceMessage, setAdvanceMessage] = useState('');
  const [lastDraft,setLastDraft]=useState('')
  useEffect(()=>{
    if(!lastDraft||modalOpen)return
    const row=Array.from(document.querySelectorAll<HTMLElement>('.app-card')).find(card=>card.dataset.application===lastDraft)
    if(!row)return
    row.focus({preventScroll:true})
    row.scrollIntoView({block:'center'})
    setLastDraft('')
  },[lastDraft,modalOpen,workspace.applications])
  const undoTarget = useRef<{ after: RecordView; before: Partial<ApplicationPayload> } | null>(null);
  const undoing = usePendingAction();
  const { enqueue, unconfirmed, clearCheck } = writes;
  const dialogId = modalOpen ? editingId : rejectApplication?.id;
  const showCheck = unconfirmed && ((!modalOpen && !rejectApplication) || unconfirmed.item.id === dialogId);
  const verified = showCheck && writes.verified;
  const checkNotice = showCheck && <p role="status" className={`calendar-sync-state application-write-check${verified ? '' : ' error'}`}>
    <span>{writes.message}</span>
    {!modalOpen && !rejectApplication && <button type="button" className="text-button" onClick={clearCheck}>닫기</button>}
  </p>;
  useEffect(() => {
    if (verified && unconfirmed.changes === undoTarget.current?.before) setAdvanceMessage('');
  }, [verified, unconfirmed]);

  function togglePin(item: RecordView) {
    return enqueue(item, async current => {
      const saved = await mutate(current.pinned ? '상단 고정 해제' : '상단 고정',
        () => api.updateApplication(current, { pinned: !current.pinned }));
      // 이 탭에서 연달아 바꾼 별표만 인정합니다. 목록에서 읽은 시각은 다른 탭의 것일 수 있습니다.
      const target = undoTarget.current;
      if (target && target.after.id === current.id && target.after.updatedAt === current.updatedAt) target.after = saved;
      return saved;
    });
  }

  function changeDocumentResult(item: RecordView, documentResult: DocumentResult) {
    return enqueue(item, current => mutate('서류 결과 기록', () => api.updateApplication(current, { documentResult })));
  }

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [statusFilter, setStatusFilter] = useState(() => new URLSearchParams(window.location.search).get('status') || '전체');
  const [gradeFilter, setGradeFilter] = useState('전체');
  const [priorityFilter, setPriorityFilter] = useState('전체');
  const [sortBy, setSortBy] = useState<ApplicationSort>(() => { const value = new URLSearchParams(window.location.search).get('sort'); return (scoring || !['priority','grade'].includes(value || '')) && ['recent', 'priority', 'grade', 'deadline', 'waiting', 'company'].includes(value || '') ? value as ApplicationSort : 'deadline'; });
  const [pinFirst, setPinFirst] = useState(true);
  const [consideringOnly, setConsideringOnly] = useState(false);
  const [deleting, setDeleting] = useState<Job>();
  const [workspaceJobId, setWorkspaceJobId] = useState<string | null>(null);
  const [jobDraft, setJobDraft] = useState<Partial<Job>>({});
  const [appliedAt, setAppliedAt] = useState('');
  const [memo, setMemo] = useState('');
  const initial = useRef<{ steps: ApplicationProcessStep[]; priority: PriorityInput } | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState('');
  const [documentResult, setDocumentResult] = useState<DocumentResult>('');
  const [priorityInput, setPriorityInput] = useState<PriorityInput>({ careerGrade: '', expectedGrade: '', careerLevel: 0, compensationLevel: 0, passLevel: 0, workLevel: 0 });
  const latest = editing && workspace.applications.find(item => item.id === editing.id);
  const stale = editing && (!latest || editing.updatedAt !== latest.updatedAt);
  // 서합율: 서류 결과를 기록한 원서 중 합격 비율. 공고보관함으로 옮긴 지원은 뺍니다.
  const docStats = useMemo(() => applicationStats(statsApplications(workspace)), [workspace]);
  const docDecided = docStats.passed + docStats.failed;
  const statusCounts = useMemo(() => Object.fromEntries(['전체', ...applicationStatuses].map((status) => [status, workspace.applications.filter((item) => matchesApplicationTab(item.status, status)).length])), [workspace.applications]);
  const activeFilterCount = [gradeFilter !== '전체', priorityFilter !== '전체', consideringOnly].filter(Boolean).length;
  // 전형 진행은 상태를 늘리지 않고, 지금 단계 이름으로 묶어서 한 번 더 거릅니다.
  const [stageFilter, setStageFilter] = useState<ProcessStageGroup | ''>('');
  const stageCounts = useMemo(() => {
    const counts = new Map<ProcessStageGroup, number>();
    for (const application of workspace.applications) if (normalizedApplicationStatus(application.status) === '전형 진행') { const group = processStageGroup(application); counts.set(group, (counts.get(group) || 0) + 1); }
    return processStageGroups.filter((group) => counts.get(group)).map((group) => ({ group, count: counts.get(group)! }));
  }, [workspace.applications]);
  const completedCount = processSteps.filter((step) => step.status === '완료').length;
  const todoCount = processSteps.reduce((count, step) => count + (step.todos?.length || 0), 0);
  const { company = '', role = '' } = jobDraft;
  const fromJob = !editingId && Boolean(jobDraft.id);
  const matchedJob = useMemo(() => {
    if (fromJob) return workspace.jobs.find(job => job.id === jobDraft.id);
    if (editingId || !company.trim() || !role.trim()) return;
    const companyKey = jobKey(company), roleKey = jobKey(role);
    return workspace.jobs.find((job) => jobKey(job.company) === companyKey && jobKey(job.role) === roleKey);
  }, [editingId, company, role, workspace.jobs, fromJob, jobDraft.id]);
  // 추가 창에서만 같은 공고의 값을 기본으로 보여 줍니다. 회사·직무를 바꾸면 이전 공고의 기본값도 빠집니다.
  const { deadline: deadlineInput = '', location = '', url = '', notionUrl = '', alwaysOpen = false } = { ...matchedJob, ...jobDraft };
  const deadline = alwaysOpen ? '' : deadlineInput || matchedJob?.deadline || '';
  const retainedUrl = url.trim() ? undefined : matchedJob?.url;
  const retainedNotionUrl = notionUrl.trim() ? undefined : matchedJob?.notionUrl;
  const originalJob = editing && getJob(workspace, editing);
  const conflictMessage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if ((stale || showCheck) && modalOpen) conflictMessage.current?.scrollIntoView({block:'center'});
  }, [stale, modalOpen, save.pending, showCheck]);
  const canContinue = stale && latest && !alignStepId && editStatus === snapshot.initialStatus &&
    appliedAt === (editing.appliedAt || '') && documentResult === (editing.documentResult || '') &&
    JSON.stringify(snapshot?.job) === JSON.stringify(originalJob) && canKeepDraft(editing, latest, processSteps);

  function continueDraft() {
    if (!canContinue || !latest?.processSteps || !initial.current) return;
    const steps = latest.processSteps;
    initial.current.steps = steps;
    setProcessSteps(steps.every((step,i) => step.name === processSteps[i].name) ? steps :
      steps.map((step,i) => step.name === processSteps[i].name ? step : { ...step, name:processSteps[i].name }));
    setSnapshot({application:latest, job:originalJob, initialStatus:latest.status});
    setAppliedAt(latest.appliedAt || '');
    setDocumentResult(latest.documentResult || '');
    setEditStatus(latest.status);
    save.clearError();
    clearCheck();
  }
  // 이미 비어 있던 마감(상시 포함)은 별도로 기록한 전형 날짜를 지우라는 뜻이 아닙니다.
  const deadlineEdited = deadline !== (originalJob?.deadline || '') || (alwaysOpen && !originalJob?.alwaysOpen);
  // 공고 쪽에서 옮긴 마감과 따로 입력한 서류 일정을 구별할 수 없어 수정 창의 변경만 반영합니다.
  function automaticallyFollowsDeadline(step: ApplicationProcessStep) {
    const previous = editing?.processSteps?.[0];
    const historical = previous?.id === step.id && previous?.status === step.status && ['완료', '취소'].includes(step.status);
    return !historical && (!editing || deadlineEdited);
  }
  const firstStep = processSteps[0];
  const separateDate = firstStep?.name.trim() === '서류 마감' && !automaticallyFollowsDeadline(firstStep) &&
    ((firstStep.dateTbd ? '' : firstStep.date) !== deadline || (firstStep.timeTbd && deadline.includes('T')));
  const canAlign = separateDate && Boolean(deadline) && ['예정', '진행 중'].includes(firstStep.status);
  const aligning = canAlign && alignStepId === firstStep.id;
  // FormData includes the uncontrolled checkbox and rejection memo. Steps and scores live outside named fields.
  const formRef = useRef<HTMLFormElement>(null);
  const originalDraft = useRef('');
  const submittedDraft = useRef('');
  function draftValue() {
    const fields = formRef.current ? Object.fromEntries(new FormData(formRef.current)) : {};
    return JSON.stringify({ fields, alwaysOpen, processSteps, priorityInput, aligning });
  }
  function changed() {
    return modalOpen && draftValue() !== originalDraft.current;
  }
  function mayLeave() {
    return !save.pending && (!changed() || window.confirm('저장하지 않은 지원서 내용이 사라집니다. 변경 사항을 버릴까요?'));
  }
  function closeDraft() {
    if (mayLeave()) setModalOpen(false);
  }
  useLayoutEffect(() => {
    submittedDraft.current = '';
    if (modalOpen) originalDraft.current = draftValue();
  }, [modalOpen]);
  useLayoutEffect(() => {
    // 응답이 끊겼다면 목록에서 실제 저장이 확인된 요청만 비교 기준으로 삼습니다.
    if (verified && submittedDraft.current) originalDraft.current = submittedDraft.current;
  }, [verified]);
  useLayoutEffect(() => {
    if (!modalOpen) return;
    const url = window.location.href;
    leaveGuard.current = () => {
      if (!mayLeave()) {
        if (window.location.href !== url) window.history.pushState(null, '', url);
        return false;
      }
      setModalOpen(false);
      return true;
    };
    function warn(event: BeforeUnloadEvent) {
      if (!changed()) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      leaveGuard.current = null;
      window.removeEventListener('beforeunload', warn);
    };
  });

  function followsDeadline(step: ApplicationProcessStep) {
    return automaticallyFollowsDeadline(step) || (aligning && step.id === firstStep.id);
  }
  const jobsById = useMemo(() => new Map(workspace.jobs.map(job => [job.id, job])), [workspace.jobs]);
  const visibleApplications = useMemo(() => workspace.applications.filter((application) => {
    const job = jobsById.get(application.jobId) ?? getJob(workspace, application);
    const matchesQuery = `${job.company} ${job.role} ${job.location || ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
    const matchesStatus = matchesApplicationTab(application.status, statusFilter);
    const matchesGrade = gradeFilter === '전체' || application.careerGrade === gradeFilter;
    const matchesPriority = priorityFilter === '전체' || getPriorityLabel(getPriorityBreakdown(application, job).final) === priorityFilter;
    const matchesStage = statusFilter !== '전형 진행' || !stageFilter || processStageGroup(application) === stageFilter;
    return matchesQuery && matchesStatus && matchesStage && matchesGrade && matchesPriority && (!consideringOnly || application.considering);
  }).sort((a, b) => {
    const closedOrder = Number(isClosedApplication(a.status)) - Number(isClosedApplication(b.status));
    if (closedOrder) return closedOrder;
    if (!['deadline', 'waiting'].includes(sortBy) && pinFirst && Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const aJob = jobsById.get(a.jobId) ?? getJob(workspace, a);
    const bJob = jobsById.get(b.jobId) ?? getJob(workspace, b);
    if (sortBy === 'priority') { const score = getPriorityBreakdown(b, bJob).sortScore - getPriorityBreakdown(a, aJob).sortScore; if (score) return score; return (aJob.deadline || '9999').localeCompare(bJob.deadline || '9999'); }
    if (sortBy === 'grade') return (a.careerGrade ? CAREER_GRADES.indexOf(a.careerGrade) : 99) - (b.careerGrade ? CAREER_GRADES.indexOf(b.careerGrade) : 99);
    if (sortBy === 'company') return aJob.company.localeCompare(bJob.company, 'ko');
    if (sortBy === 'waiting') return compareApplicationWaiting(a, aJob, b, bJob, new Date(currentTime));
    if (sortBy === 'deadline') {
      const aDeadline = applicationDeadlineForSort(a, aJob);
      const bDeadline = applicationDeadlineForSort(b, bJob);
      return aDeadline < bDeadline ? -1 : aDeadline > bDeadline ? 1 : compareApplicationWaiting(a, aJob, b, bJob, new Date(currentTime));
    }
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  }), [workspace, jobsById, query, statusFilter, stageFilter, gradeFilter, priorityFilter, sortBy, pinFirst, consideringOnly, currentTime]);

  function changeStatusFilter(status: string) {
    setStatusFilter(status);
    setStageFilter('');
    if (status === '지원 준비') setSortBy('deadline');
    const url = new URL(window.location.href);
    if (status === '전체') url.searchParams.delete('status');
    else url.searchParams.set('status', status);
    window.history.replaceState(null, '', url);
  }

  function showAll() {
    changeStatusFilter('전체');
    setQuery('');
    setGradeFilter('전체');
    setPriorityFilter('전체');
    setConsideringOnly(false);
    setMobileFiltersOpen(false);
  }

  // 저장 중에 연 수정 창도 같은 탭의 이전 버전을 들고 시작하지 않도록 목록 갱신까지 기다립니다.
  const [deferredEditor, setDeferredEditor] = useState<{ id: string; reject: boolean; draft: boolean }>();
  function deferEditor(id: string, reject: boolean, draft=false) {
    const pending = writes.pending(id);
    if (!pending) return false;
    void pending.then(() => setDeferredEditor({ id, reject, draft }), () => undefined);
    return true;
  }
  useEffect(() => {
    if (!deferredEditor) return;
    setDeferredEditor(undefined);
    const { id, reject } = deferredEditor;
    if (modalOpen || rejectApplication || !workspace.applications.some(item => item.id === id)) return;
    if (reject) openRejection(id);
    else open(id, undefined, deferredEditor.draft);
  }, [deferredEditor]);

  function open(id?: string, source?: Job, draft=false) {
    if (id && deferEditor(id, false, draft)) return;
    const application = id ? workspace.applications.find((item) => item.id === id) : undefined;
    const legacyStep = application?.nextProcess || application?.next;
    const applicationJob = application ? getJob(workspace, application) : source;
    const deadline = applicationJob?.deadline || '';
    const stepDate = legacyStep ? application?.nextDate || '' : deadline;
    const steps: ApplicationProcessStep[] = application?.processSteps?.length ? application.processSteps : application && !legacyStep ? [] : [
      { id: crypto.randomUUID(), name: legacyStep || '서류 마감', date: stepDate, dateTbd: !stepDate, status: '예정' }
    ];
    setProcessSteps(steps);
    setAlignStepId(null);
    setJobDraft(source ? { id: source.id, company: source.company, role: source.role } : applicationJob || {});
    setAppliedAt(application?.appliedAt || '');
    setMemo(application?.memo || '');
    // 작성 바로가기가 미리 고른 '지원 준비'는 사용자가 바꾼 상태가 아니다.
    const initialStatus = draft && application?.status==='관심' ? '지원 준비' : application?.status || (source ? '지원 준비' : '관심');
    setEditStatus(initialStatus);
    save.clearError();
    setSnapshot(application && {application, job:applicationJob, initialStatus});
    setExpandedStepId('');
    setDocumentResult(application?.documentResult || '');
    // 예전 점수는 5단계로 표시하되 평가를 직접 바꿀 때만 변환해 저장합니다.
    const levels = application ? priorityLevels(application) : undefined;
    const priority: PriorityInput = { careerGrade: application?.careerGrade || '', expectedGrade: application?.expectedGrade || '', careerLevel: levels?.career || 0, compensationLevel: levels?.compensation || 0, passLevel: levels?.pass || 0, workLevel: levels?.work || 0 };
    if (source?.recommendation) {
      const rec = source.recommendation;
      priority.expectedGrade = expectedGradeOf(rec) || '';
      priority.careerLevel = rec.careerLevel || 0;
      priority.compensationLevel = rec.compensationLevel || 0;
      priority.passLevel = rec.passLevel || 0;
      priority.workLevel = rec.workLevel || 0;
    }
    initial.current = { steps, priority };
    setPriorityInput(priority);
    setEntrySection(draft?'memo':'');
    setModalOpen(true);
  }

  // 홈에서 고른 지원 한 건만 열고, 기존 수정 양식의 해당 입력란으로 이동합니다.
  const [entrySection, setEntrySection] = useState('');
  const memoInput = useRef<HTMLTextAreaElement>(null);
  const processSection = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!modalOpen || !entrySection) return;
    if (entrySection === 'memo') {
      memoInput.current?.focus();
      memoInput.current?.scrollIntoView({ block:'center' });
    } else {
      const section = processSection.current;
      (section?.querySelector('.pstep.expanded') || section)?.scrollIntoView({ block:'start' });
    }
  }, [modalOpen, entrySection]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const edit = url.searchParams.get('edit');
    if (edit) {
      const step = url.searchParams.get('step');
      const section = url.searchParams.get('section');
      for (const name of ['edit','step','section']) url.searchParams.delete(name);
      window.history.replaceState(null, '', url);
      const item = workspace.applications.find(application => application.id === edit);
      if (!item) return;
      open(item.id, undefined, section==='draft');
      if(section!=='draft')setEntrySection(section === 'memo' ? 'memo' : 'process');
      if (step && item.processSteps?.some(row => row.id === step)) setExpandedStepId(step);
      return;
    }
    const jobId = url.searchParams.get('fromJob');
    if (url.searchParams.get('new') !== '1' && !jobId) return;
    url.searchParams.delete('new');
    url.searchParams.delete('fromJob');
    window.history.replaceState(null, '', url);
    if (!jobId) return open();
    const source = workspace.jobs.find(job => job.id === jobId);
    if (!source) return;
    const existing = workspace.applications.find(item => item.jobId === jobId);
    if (existing) open(existing.id);
    else if (!workspace.archivedApplications.some(item => item.jobId === jobId)) open(undefined, source);
  }, []);

  function addProcessStep(name = '') {
    const id = crypto.randomUUID();
    setProcessSteps((steps) => [...steps, { id, name, date: '', dateTbd: true, status: '예정' }]);
    setExpandedStepId(id);
  }

  function updateProcessStep(id: string, patch: Partial<ApplicationProcessStep>) {
    setProcessSteps((steps) => steps.map((step) => step.id === id ? { ...step, ...patch } : step));
  }

  function setStepResult(step: ApplicationProcessStep, result: DocumentResult) {
    // 결과가 나온 단계는 완료로 넘기고, 서류 단계 결과는 서합율용 서류 결과에도 반영합니다.
    updateProcessStep(step.id, result ? { result, status: '완료' } : { result });
    if (step.name.includes('서류')) setDocumentResult(result);
  }

  function moveProcessStep(index: number, direction: -1 | 1) {
    setProcessSteps((steps) => {
      const target = index + direction;
      if (target < 0 || target >= steps.length) return steps;
      const reordered = [...steps];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
      return reordered;
    });
  }

  function addProcessTodo(stepId: string) {
    setProcessSteps((steps) => steps.map((step) => step.id === stepId ? { ...step, todos: [...(step.todos || []), { id: crypto.randomUUID(), text: '', done: false }] } : step));
  }

  function updateProcessTodo(stepId: string, todoId: string, patch: { text?: string; done?: boolean }) {
    setProcessSteps((steps) => steps.map((step) => step.id === stepId ? { ...step, todos: (step.todos || []).map((todo) => todo.id === todoId ? { ...todo, ...patch } : todo) } : step));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale) return;
    const data = new FormData(event.currentTarget);
    void save.run(() => persist(data));
  }

  async function persist(data: FormData) {
    submittedDraft.current = draftValue();
    const stepsEdited = processSteps !== initial.current?.steps;
    // 전형을 직접 편집한 경우에만 이름과 할 일을 정리합니다.
    const originalSteps = initial.current?.steps || [];
    const savedSteps = stepsEdited ? processSteps.flatMap((step) => {
      if (originalSteps.includes(step)) return [step];
      const previous = originalSteps.find(item => item.id === step.id);
      const name = previous?.name === step.name ? step.name : step.name.trim();
      if (!name) return [];
      const edited = { ...step, name };
      if (step.todos && step.todos !== previous?.todos) {
        edited.todos = step.todos.filter(todo => todo.text.trim()).map(todo => ({ ...todo, text: todo.text.trim() }));
      }
      return [edited];
    }) : [...processSteps];
    const first = savedSteps[0];
    const syncDeadline = first?.name.trim() === '서류 마감' && followsDeadline(first);
    if (syncDeadline) savedSteps[0] = { ...first, date: deadline, dateTbd: !deadline, ...(first.timeTbd && { timeTbd: false }) };
    const nextStep = savedSteps.find((step) => step.status === '진행 중') || savedSteps.find((step) => step.status === '예정');
    const stepFields = { nextProcess: nextStep?.name || '', nextDate: nextStep?.dateTbd ? '' : nextStep?.date || '', processSteps: savedSteps, next: nextStep?.name || '' };
    const priorityFields = {
      careerGrade: priorityInput.careerGrade || undefined, expectedGrade: priorityInput.expectedGrade || undefined,
      careerLevel: priorityInput.careerLevel, compensationLevel: priorityInput.compensationLevel, passLevel: priorityInput.passLevel, workLevel: priorityInput.workLevel,
      applicationFitScore: 0, compensationScore: 0, companyScore: 0, locationScore: 0, processScore: 0
    };
    const submitted = isSubmitted({ id: '', jobId: '', next: '', status: editStatus });
    const fields = {
      company, role, status: editStatus, considering: data.get('considering') === 'on',
      appliedAt, deadline, alwaysOpen, location, url, notionUrl: notionUrl.trim(), memo,
      documentResult: submitted ? documentResult : editing?.documentResult ?? '',
      rejectionReason: String(data.get('rejectionReason') ?? editing?.rejectionReason ?? '')
    } satisfies Partial<ApplicationPayload>;
    if (editing) {
      // 옛 nextProcess/nextDate만 있는 기록은 보존하고, 실제로 연결된 서류 단계만 맞춥니다.
      const changes: Partial<ApplicationPayload> = {};
      const documentNext = (editing.nextProcess || editing.next)?.trim() === '서류 마감';
      if (stepsEdited) Object.assign(changes, stepFields);
      else if (editing.processSteps?.length && syncDeadline) {
        changes.processSteps = savedSteps;
        if (nextStep === savedSteps[0] && (documentNext || !(editing.nextProcess || editing.next || editing.nextDate))) changes.nextDate = deadline;
      } else if (!editing.processSteps?.length && syncDeadline && documentNext) {
        changes.nextDate = deadline;
      }
      const before = initial.current?.priority;
      if (before && scoring) {
        // Clearing one grade must not convert unrelated legacy scores to the new scale.
        if (priorityInput.careerGrade !== before.careerGrade) changes.careerGrade = priorityInput.careerGrade;
        if (priorityInput.expectedGrade !== before.expectedGrade) changes.expectedGrade = priorityInput.expectedGrade;
        for (const key of ['careerLevel', 'compensationLevel', 'passLevel', 'workLevel'] as const) {
          if (priorityInput[key] === before[key]) continue;
          changes[key] = priorityInput[key];
          if (!changes[key]) {
            if (key === 'careerLevel') changes.companyScore = 0;
            if (key === 'compensationLevel') changes.compensationScore = 0;
            if (key === 'passLevel') changes.applicationFitScore = changes.processScore = 0;
            if (key === 'workLevel') changes.locationScore = 0;
          }
        }
      }
      const previous = {
        ...editing, ...originalJob,
        considering: Boolean(editing.considering), alwaysOpen: Boolean(originalJob?.alwaysOpen)
      };
      const editedFields = Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
        value !== (previous[key as keyof typeof previous] ?? '')));
      await enqueue(editing, () => save.request('지원 수정', () => api.updateApplication(editing, { ...editedFields, ...changes })));
    } else await save.request('지원 추가', async () => {
      // 새 지원에서 비운 공고 필드는 POST에서 생략합니다. 수정 창은 지운 값을 그대로 PATCH합니다.
      const payload = {
        ...fields, ...priorityFields, ...stepFields, jobId: matchedJob?.id,
        location: jobDraft.location?.trim() || undefined, url: jobDraft.url?.trim() || undefined,
        notionUrl: jobDraft.notionUrl?.trim() || undefined, deadline: jobDraft.deadline || undefined,
        alwaysOpen: jobDraft.alwaysOpen
      };
      return api.createApplication(payload);
    });
    if (!editing) showAll();
    else if(entrySection==='memo'){
      if(!matchesApplicationTab(editStatus,statusFilter))showAll()
      setLastDraft(editing.id)
    }
    setModalOpen(false);
    void syncCalendarAfterStatusChange();
  }

  async function syncCalendarAfterStatusChange() {
    setCalendarWarning('');
    try {
      const connection = await api.calendarStatus();
      if (!connection.connected) return;
      const result = await api.syncGoogleCalendar();
      if (result.failed) setCalendarWarning('지원 상태는 저장했지만 일부 Google Calendar 일정을 정리하지 못했습니다. 일정 화면에서 다시 동기화해 주세요.');
    } catch { setCalendarWarning('지원 상태는 저장했지만 Google Calendar 동기화에 실패했습니다. 일정 화면에서 다시 동기화해 주세요.'); }
  }

  function openRejection(id: string) {
    if (deferEditor(id, true)) return;
    const application = workspace.applications.find((item) => item.id === id);
    setRejectApplication(application);
    setRejectReason(application?.rejectionReason || '');
    const current = application ? currentProcessStep(application) : undefined;
    setRejectStage(application?.documentResult !== '합격' ? 'documents' : current && !current.name.includes('서류') ? current.id : '');
  }

  // 서류가 아닌, 취소되지 않은 단계만 '어느 단계에서 떨어졌나요?' 선택지로 보여 줍니다.
  const rejectionStale = rejectApplication && !workspace.applications.some(item => item.id === rejectApplication.id && item.updatedAt === rejectApplication.updatedAt);
  const rejectStageOptions = [
    { value: 'documents', label: '서류' },
    ...(rejectApplication?.processSteps || []).filter((step) => step.status !== '취소' && !step.name.includes('서류') && step.name.trim()).map((step) => ({ value: step.id, label: step.name })),
    { value: '', label: '기록 안 함' }
  ];

  // 고른 단계에 불합격, 그 앞 단계 중 결과가 비어 있는 곳에는 합격을 기록합니다.
  function rejectionResult(application: typeof rejectApplication): Pick<ApplicationPayload, 'documentResult' | 'processSteps'> {
    const steps = application?.processSteps || [];
    if (rejectStage === 'documents') {
      const documentIndex = steps.map((step) => step.status !== '취소' && step.name.includes('서류')).lastIndexOf(true);
      return { documentResult: '불합격', processSteps: steps.map((step, index) => index === documentIndex ? { ...step, result: '불합격', status: '완료' } : step) };
    }
    const failedIndex = steps.findIndex((step) => step.id === rejectStage);
    if (failedIndex < 0) return { documentResult: application?.documentResult || '', processSteps: steps };
    return {
      documentResult: '합격',
      processSteps: steps.map((step, index) => index === failedIndex ? { ...step, result: '불합격', status: '완료' } : index < failedIndex && step.status !== '취소' && !step.result ? { ...step, result: '합격', status: '완료' } : step)
    };
  }

  async function changeApplicationStatus(application: Workspace['applications'][number], status: string) {
    if (isRejected(status)) { openRejection(application.id); return; }
    await enqueue(application, current => mutate('지원 상태 변경', () => api.updateApplication(current, { status })));
    await syncCalendarAfterStatusChange();
  }

  async function saveRejection() {
    if (!rejectApplication || rejectionStale) return;
    setRejectSaving(true);
    try {
      await enqueue(rejectApplication, () => mutate('불합격 사유 저장', () => api.updateApplication(rejectApplication, { status: '불합격', rejectionReason: rejectReason.trim(), ...rejectionResult(rejectApplication) })));
      setRejectApplication(undefined);
      await syncCalendarAfterStatusChange();
    } catch { /* The mutation error is shown by the layout; keep the memo open. */ }
    finally { setRejectSaving(false); }
  }

  async function remove(id: string) {
    if (!mayLeave()) return;
    await mutate('공고보관함으로 이동', () => api.deleteApplication(id));
    await syncCalendarAfterStatusChange();
    setModalOpen(false);
  }

  const advancing = usePendingAction();
  async function advance(item: RecordView, expectedStepId: string) {
    await enqueue(item, async application => {
      const before: Partial<ApplicationPayload> = { status: application.status, processSteps: application.processSteps || [], nextProcess: application.nextProcess || '', next: application.next || '', nextDate: application.nextDate || '', documentResult: application.documentResult || '', appliedAt: application.appliedAt || '' };
      const result = await mutate('전형 단계 넘기기', () => api.advanceApplication(application, { expectedStepId }));
      const company = getJob(workspace, application).company;
      undoTarget.current = { after: result.application, before };
      setAdvanceMessage(`${company} · ${result.completed.name} ${result.completed.result === '합격' ? '통과' : '완료'} → ${result.next ? `다음: ${result.next.name}${result.next.date ? ` (${dateLabel(result.next.date)})` : ''}` : '남은 단계 없음'}`);
      return result.application;
    });
    void syncCalendarAfterStatusChange();
    // 응답 직후 같은 자리에 나타난 다음 단계가 두 번째 클릭을 받지 않게 합니다.
    await new Promise(resolve => window.setTimeout(resolve, 600));
  }

  async function undoAdvance() {
    const target = undoTarget.current;
    if (!target) return;
    // 대기 중에 완료된 별표 변경은 반영하되 전형을 바꾼 다른 요청의 시각은 이어받지 않습니다.
    try {
      await enqueue(target.after, () => mutate('단계 넘기기 되돌리기', () => api.updateApplication(target.after, target.before)));
    } catch (error) {
      if (error instanceof ApplicationConflict && undoTarget.current === target) setAdvanceMessage('');
      throw error;
    }
    if (undoTarget.current === target) setAdvanceMessage('');
    await syncCalendarAfterStatusChange();
  }

  // 작성 창에 입력할 때는 배경의 지원 카드와 전형 계산을 다시 만들지 않습니다.
  const cards = useMemo(() => visibleApplications.map((application) => {
    const job = jobsById.get(application.jobId) ?? getJob(workspace, application);
    const breakdown = getPriorityBreakdown(application, job), priorityLabel = getPriorityLabel(breakdown.final), closed = isClosedApplication(application.status);
    const deadlineDays = job.deadline ? daysUntil(job.deadline, new Date(currentTime)) : null;
    const normalizedStatus = normalizedApplicationStatus(application.status);
    const waiting = applicationWaitingPeriod(application, job, new Date(currentTime));
    const processStepsForProgress = application.processSteps || [];
    const completedSteps = processStepsForProgress.filter((step) => step.status === '완료').length;
    const processProgress = processStepsForProgress.length ? Math.round((completedSteps / processStepsForProgress.length) * 100) : 0;
    const activeProcessStep = processStepsForProgress.find((step) => step.status === '진행 중') || processStepsForProgress.find((step) => step.status === '예정');
    const legacyProcessDate = processStepsForProgress.length ? '' : application.nextDate;
    const stage = activeProcessStep?.name || (processStepsForProgress.length ? '' : application.nextProcess || application.next);
    const action = nextAction(application,stage||'',!!activeProcessStep);
    const recordedDate = activeProcessStep?.dateTbd ? '' : activeProcessStep?.date || legacyProcessDate;
    const interview = action==='interview'
      ? workspace.interviews.filter(item => item.date && (!recordedDate || item.date.slice(0,10)===recordedDate.slice(0,10)) && matchesInterview(job, stage || '면접', item) &&
          new Date(item.date.includes('T') ? item.date : item.date + 'T23:59:59').getTime() >= currentTime)
        .sort((a, b) => a.date.localeCompare(b.date))[0]
      : undefined;
    const activeProcessDate = recordedDate || interview?.date;
    const activeProcessDateLabel = recordedDate && activeProcessStep?.timeTbd
      ? `${dateLabel(recordedDate)} · 시간 미정`
      : activeProcessDate ? dateLabel(activeProcessDate) : '';
    const processDays = activeProcessDate ? daysUntil(activeProcessDate, new Date(currentTime)) : null;
    const scoreTitle = `${PRIORITY_CRITERIA.map((criterion) => `${criterion.label} ${breakdown.points[criterion.key]}/${criterion.weight}${breakdown.levels[criterion.key] ? '' : '(미입력)'}`).join(' · ')}${breakdown.deadline ? ` · 마감 보너스 +${breakdown.deadline}` : ''}`;
    const nextLabel = stage || interview?.type || '미정';
    const urgentDeadline = deadlineDays !== null && deadlineDays <= 3 && deadlineDays >= 0;
    const nextUrgent = processDays !== null && processDays >= 0 && processDays <= 3;
    const ddayText = (days: number) => days === 0 ? 'D-DAY' : `D-${days}`;
    // 다음 전형이 곧 공고 마감이면 마감 칸을 따로 두지 않습니다.
    const deadlineIsNext = Boolean(activeProcessStep && duplicatesJobDeadline(activeProcessStep, job));
    const stageGroup = normalizedStatus === '전형 진행' ? processStageGroup(application) : '';
    const received = application.appliedAt ? dateLabel(application.appliedAt) : isSubmitted(application) ? '접수일 미정' : '접수 전';
    const documentSelect = isSubmitted(application) ? <span className="cell-doc"><select className={`document-result-chip doc-${documentResultClass(application.documentResult)}`} value={application.documentResult || ''} onChange={(event) => void changeDocumentResult(application, event.target.value as DocumentResult).catch(() => undefined)} aria-label={`${job.company} 서류 결과`} title="서류 결과를 기록하면 서류 합격률에 반영돼요."><option value="">서류 대기</option><option value="합격">서류 합격</option><option value="불합격">서류 탈락</option></select></span> : null;
    return <article data-application={application.id} className={`app-card ${scoring ? 'priority-card-' + priorityClass(breakdown.final) : ''} ${closed ? 'is-closed' : ''} ${application.pinned ? 'is-pinned' : ''}`} key={application.id} role="button" tabIndex={0} onClick={(event) => { if (!(event.target as HTMLElement).closest('button, a, select, input, textarea, label')) setWorkspaceJobId(job.id); }} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setWorkspaceJobId(job.id); } }}>
      <div className="app-card-company">
        <div className="company-logo">{job.company[0]}</div>
        <div className="app-card-title">
          <strong>{job.company}{application.considering && <span className="considering-badge">고민 중</span>}</strong>
          <small>{job.role}{job.location ? ` · ${job.location}` : ''}</small>
          <JobLinks job={job} onAddNotion={() => open(application.id)} />
        </div>
      </div>
      <div className="app-card-badges">
        {scoring && <span className="priority-tooltip-wrap"><button type="button" className={`priority-score priority-${priorityClass(breakdown.final)}`} aria-describedby={`priority-${application.id}`}><b>{breakdown.final}</b><span>{priorityLabel}</span></button><span className="priority-tooltip" id={`priority-${application.id}`} role="tooltip"><strong>{breakdown.final}점 · {priorityLabel}{breakdown.deadline ? ` (지원 가치 ${breakdown.value} + 마감 ${breakdown.deadline})` : ''}</strong>{scoreTitle}</span></span>}
        <div className="app-card-chips">
          <span className={`status status-${statusClass(application.status)}`}>{normalizedStatus}{stageGroup && !['기타', '단계 미등록'].includes(stageGroup) && <em> · {stageGroup}</em>}</span>
          {scoring && (!application.careerGrade && application.expectedGrade ? <span className="career-grade grade-none expected" title={`예상 직무선호도 ${application.expectedGrade} · 아직 직접 정하지 않음`}>{application.expectedGrade}?</span> : <span className={`career-grade grade-${application.careerGrade || 'none'}`} title="직무선호도">{application.careerGrade || '–'}</span>)}
        </div>
      </div>
      {isRejected(application.status) ? <div className="app-card-reason"><small>불합격 사유</small><p>{application.rejectionReason || '아직 남긴 사유가 없습니다.'}</p><button className="text-button" onClick={() => openRejection(application.id)}>사유 수정</button></div> : <>
        <div className={`app-card-cell app-card-next ${nextUrgent ? 'is-urgent' : ''}`}><small>다음 전형</small><strong className="cell-line"><span className="cell-text">{nextLabel === '미정' || nextLabel === '없음' ? '다음 전형 미정' : nextLabel}</span>{processDays !== null && processDays >= 0 && <em className="dday">{ddayText(processDays)}</em>}</strong><span>{activeProcessDateLabel || '날짜 미정'}</span>{waiting && <span className="app-waiting" title={`${dateLabel(new Date(waiting.since).toISOString())} 기준`}>{waiting.label} 후 <b>{waiting.days}일 대기</b></span>}{deadlineIsNext && <DeadlineCountdown deadline={job.deadline} compact />}
          {action==='draft'&&<button type="button" className="button small draft-link" onClick={()=>open(application.id,undefined,true)}>지원서 작성</button>}
          {action==='rejected'&&<button type="button" className="text-button interview-shortcut" onClick={()=>openRejection(application.id)}>불합격 처리</button>}
          {action==='interview'&&<button type="button" className="text-button interview-shortcut" onClick={() => navigate('interviews', interview?{interview:interview.id}:{fromJob:job.id})}>{interview?'면접 일정 보기':'면접 일정 추가'}</button>}
          {action!=='closed'&&action!=='rejected'&&activeProcessStep&&<button type="button" className="advance-step" disabled={advancing.pending} onClick={() => void advancing.run(() => advance(application, activeProcessStep.id))} title={`${activeProcessStep.name} 단계를 끝내고 다음 단계로 넘깁니다`}>{activeProcessStep.name.includes('서류') ? '제출 완료 기록' : '통과 → 다음 단계'}</button>}</div>
        {normalizedStatus === '전형 진행'
          ? <div className="app-card-cell app-card-date"><small>전형 진행</small>{processStepsForProgress.length ? <><span className="app-card-progress"><strong>{completedSteps} / {processStepsForProgress.length}단계</strong><span className="process-progress-track"><i style={{ width: `${processProgress}%` }} /></span></span>{processStepsForProgress.some((step) => step.result) && <span className="step-result-chain">{processStepsForProgress.filter((step) => step.result).map((step) => <i key={step.id} className={`doc-${documentResultClass(step.result)}`}>{step.name} {step.result === '합격' ? '✓' : '✕'}</i>)}</span>}</> : <strong className="muted-value">단계 미등록</strong>}{documentSelect}</div>
          : deadlineIsNext || (!job.deadline && !job.alwaysOpen)
            ? <div className="app-card-cell app-card-date"><small>접수</small><strong>{received}</strong>{job.alwaysOpen && <span>상시 채용</span>}{documentSelect}</div>
            : <div className={`app-card-cell app-card-date ${urgentDeadline ? 'is-urgent' : ''}`}><small>{urgentDeadline ? '공고 마감 임박' : '공고 마감'}</small><strong className="cell-line"><span className="cell-text">{job.alwaysOpen ? '상시 채용' : dateLabel(job.deadline)}</span>{!job.alwaysOpen && deadlineDays !== null && <em className="dday">{deadlineDays >= 0 ? ddayText(deadlineDays) : '마감'}</em>}</strong><span>{application.appliedAt ? '접수 ' : ''}{received}</span><DeadlineCountdown deadline={job.deadline} compact />{documentSelect}</div>}
      </>}
      <div className="app-card-actions">{application.status === '관심' && <button type="button" className="button small danger delete-job" onClick={() => setDeleting(job)}>삭제</button>}<select value={normalizedStatus} onChange={(event) => void changeApplicationStatus(application, event.target.value).catch(() => undefined)} aria-label="상태 변경">{applicationStatuses.map((status) => <option key={status}>{status}</option>)}</select><button className={`icon-btn pin ${application.pinned ? 'active' : ''}`} onClick={() => void togglePin(application).catch(() => undefined)} aria-label={application.pinned ? '상단 고정 해제' : '상단 고정'} title={application.pinned ? '상단 고정 해제' : '상단에 고정'}><Icon name="star" size={15} /></button><button className="icon-btn" onClick={() => open(application.id)} aria-label="지원 수정" title="수정"><Icon name="edit" size={15} /></button></div>
    </article>;
  }),
    [visibleApplications, workspace, jobsById, scoring, currentTime, advancing.pending, mutate, navigate]);

  return <>
    <PageHead kicker="APPLICATIONS" title="지원 관리" description="작성 중인 서류부터 종료된 지원까지 모두 기록합니다." />
    {!modalOpen && !rejectApplication && checkNotice}
    {calendarWarning && <p className="calendar-sync-state error" role="status">{calendarWarning}</p>}
    {advanceMessage && <p className="calendar-sync-state advance-notice" role="status"><span>{advanceMessage}</span><span className="advance-notice-actions"><button type="button" className="text-button" disabled={undoing.pending} onClick={() => void undoing.run(undoAdvance)}>되돌리기</button><button type="button" className="text-button" onClick={() => setAdvanceMessage('')} aria-label="알림 닫기">닫기</button></span></p>}
    {rejectApplication && <Modal title="불합격 사유" kicker="APPLICATION RESULT" onClose={() => { if (!rejectSaving) setRejectApplication(undefined); }}><form onSubmit={(event) => { event.preventDefault(); void saveRejection(); }}><label>사유 메모 (선택)<textarea autoFocus rows={5} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} placeholder="안내받은 사유나 다음 지원에 참고할 내용을 적어 주세요." /></label><fieldset className="reject-stage"><legend>어느 단계에서 불합격했나요?</legend><div>{rejectStageOptions.map((option) => <label key={option.value || 'none'} className={rejectStage === option.value ? 'active' : ''}><input type="radio" name="rejectStage" checked={rejectStage === option.value} onChange={() => setRejectStage(option.value)} />{option.label}</label>)}</div><small>{rejectStage ? '고른 단계에 불합격, 그 앞 단계에는 합격이 기록돼 통계에 반영돼요.' : '단계별 통과율에는 반영되지 않아요.'}</small></fieldset><p className="empty-note">전체와 불합격 탭에 표시되고 관련 일정은 숨겨집니다.</p>{checkNotice}{rejectionStale && !verified && <p role="alert">지원이 바뀌었습니다. 사유를 복사한 뒤 최신 기록에서 다시 열어 주세요.</p>}<div className="modal-actions"><button type="button" className="button ghost" disabled={rejectSaving} onClick={() => setRejectApplication(undefined)}>취소</button><button className="button primary" disabled={rejectSaving || rejectionStale}>{rejectSaving ? '저장 중…' : '불합격으로 저장'}</button></div></form></Modal>}
    <div className="view-actions"><strong>지원 현황</strong><div className="view-actions-buttons"><button className="button ghost" onClick={() => navigate('jobs')}>공고보관함</button><button className="button primary" onClick={() => open()}><Icon name="plus" size={16} />지원 추가</button></div></div>
    {workspace.applications.length > 0 && <>
    <section className="app-overview" aria-label="지원 요약">
      <button type="button" className="app-pass-rate" onClick={() => navigate('stats')} title="통계에서 자세히 보기">
        <span className="app-pass-label">서류 합격률</span>
        <strong>{docStats.passRate === null ? '–' : docStats.passRate}<small>{docStats.passRate === null ? '' : '%'}</small></strong>
        <span className="app-pass-bar" aria-hidden="true">{docStats.passed > 0 && <i className="pass" style={{ flexGrow: docStats.passed }} />}{docStats.failed > 0 && <i className="fail" style={{ flexGrow: docStats.failed }} />}{docStats.pending > 0 && <i className="pending" style={{ flexGrow: docStats.pending }} />}</span>
        <span className="app-pass-detail">{docStats.submitted ? <>제출 {docStats.submitted} · <em className="pass">합격 {docStats.passed}</em> · <em className="fail">탈락 {docStats.failed}</em> · 대기 {docStats.pending}</> : '원서를 제출하면 계산돼요'}</span>
        {docDecided === 0 && docStats.submitted > 0 && <span className="app-pass-hint">서류 결과를 기록하면 계산돼요</span>}
      </button>
      <div className="app-status-tabs" role="tablist" aria-label="지원 상태">
        {['전체', ...applicationStatuses].map((status) => <button type="button" role="tab" aria-selected={statusFilter === status} className={`${statusFilter === status ? 'active' : ''} ${status === '불합격' ? 'rejected' : ''}`} key={status} onClick={() => changeStatusFilter(status)}><b>{statusCounts[status]}</b><span>{status}</span></button>)}
      </div>
    </section>
    {statusFilter === '전형 진행' && (stageCounts.length > 1 || stageFilter) && <div className="app-stage-chips" role="group" aria-label="전형 단계">
      <button type="button" className={!stageFilter ? 'active' : ''} onClick={() => setStageFilter('')}>전체 <b>{statusCounts['전형 진행']}</b></button>
      {stageCounts.map(({ group, count }) => <button type="button" key={group} className={stageFilter === group ? 'active' : ''} onClick={() => setStageFilter(stageFilter === group ? '' : group)}>{group} <b>{count}</b></button>)}
    </div>}
    <div className="app-toolbar">
      <label className="app-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회사 또는 직무 검색" /></label>
      <select className="app-sort" value={sortBy} onChange={(event) => setSortBy(event.target.value as ApplicationSort)} aria-label="지원 정렬">{scoring && <option value="priority">우선순위순</option>}<option value="deadline">마감 임박순</option><option value="waiting">대기 오래된순</option>{scoring && <option value="grade">직무선호도순</option>}<option value="recent">최근 추가순</option><option value="company">회사명순</option></select>
      <button type="button" className={`app-filter-toggle ${mobileFiltersOpen || activeFilterCount ? 'active' : ''}`} aria-expanded={mobileFiltersOpen} onClick={() => setMobileFiltersOpen((value) => !value)}><Icon name="sliders" size={16} />필터{activeFilterCount > 0 && <b>{activeFilterCount}</b>}</button>
    </div>
    {mobileFiltersOpen && <div className="app-filter-panel">
      {scoring && <label>직무선호도<select value={gradeFilter} onChange={(event) => setGradeFilter(event.target.value)}><option>전체</option>{CAREER_GRADES.map((grade) => <option key={grade}>{grade}</option>)}</select></label>}
      {scoring && <label>우선순위<select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}><option>전체</option>{['최우선', '적극 지원', '지원 검토', '후순위', '낮음'].map((label) => <option key={label}>{label}</option>)}</select></label>}
      <label className="inline-check"><input type="checkbox" checked={consideringOnly} onChange={(event) => setConsideringOnly(event.target.checked)} />고민 중인 공고만</label>
      {!['deadline', 'waiting'].includes(sortBy) && <label className="inline-check"><input type="checkbox" checked={pinFirst} onChange={(event) => setPinFirst(event.target.checked)} />고정한 지원 먼저</label>}
      {activeFilterCount > 0 && <button type="button" className="text-button" onClick={() => { setGradeFilter('전체'); setPriorityFilter('전체'); setConsideringOnly(false); }}>필터 초기화</button>}
    </div>}
    {sortBy === 'waiting' && <p className="app-sort-help">다음 일정이 없는 지원을 마지막 완료 전형부터 오래 기다린 순서로 표시합니다. 완료 전형이 없으면 서류 마감일·접수일을 사용하며, 기준일이 없으면 뒤에 표시합니다.</p>}
    </>}
    <div className="app-list">
      {cards}
      {!workspace.applications.length && <EmptyState title="아직 등록한 지원이 없습니다."
        description={workspace.jobs.length ? '공고보관함에서 공고를 선택하면 회사와 직무를 다시 입력할 필요가 없어요.' : '지원 추가에서 회사와 직무를 입력하세요. 접수일과 마감은 나중에 기록해도 됩니다.'}
        action={workspace.jobs.length?<button className="button primary" onClick={()=>navigate('jobs')}>저장한 공고에서 시작</button>
          :<button className="button primary" onClick={()=>open()}>첫 지원 추가</button>} />}
      {!!workspace.applications.length && !visibleApplications.length && <EmptyState title="조건에 맞는 지원이 없습니다." description="검색어나 필터를 바꾸거나 전체 지원을 확인하세요." action={<button className="button" onClick={showAll}>전체 지원 보기</button>} />}
    </div>
    {deleting && <JobDeleteDialog job={deleting} mutate={mutate} onClose={() => setDeleting(undefined)} />}
    {workspaceJobId && (() => { const job = workspace.jobs.find((item) => item.id === workspaceJobId); return job ? <Modal title={`${job.company} · ${job.role}`} kicker="JOB INFO & NOTES" wide onClose={() => setWorkspaceJobId(null)}><JobWorkspace job={job} attachments={workspace.attachments} mutate={mutate} onBack={() => setWorkspaceJobId(null)} /></Modal> : null; })()}
    {modalOpen && <Modal title={editing ? '지원 수정' : fromJob ? '지원서 작성' : '지원 추가'} kicker="APPLICATION" onClose={save.pending ? undefined : closeDraft}><form ref={formRef} className="application-form" key={editingId || 'new'} onSubmit={submit} aria-busy={save.pending} inert={save.pending}
      onInput={clearFieldError} onInvalidCapture={(event) => {
        explainFieldError(event);
        const section = (event.target as HTMLElement).closest('details');
        if (section) section.open = true;
      }}>
      <datalist id="company-suggestions">{[...new Set(workspace.jobs.map((job) => job.company))].map((company) => <option key={company} value={company} />)}</datalist>
      {fromJob ? <div className="application-source">
        <strong>{company} · {role}</strong>
        <p>저장한 초안은 회사로 전송되지 않습니다.</p>
        <input type="hidden" name="company" value={company} />
        <input type="hidden" name="role" value={role} />
      </div> : <div className="form-grid two"><label>회사명<input required pattern=".*\S.*" name="company" list="company-suggestions" value={company} onChange={(event) => setJobDraft({ ...jobDraft, company: event.target.value })} /></label><label>직무명<input required pattern=".*\S.*" name="role" value={role} onChange={(event) => setJobDraft({ ...jobDraft, role: event.target.value })} /></label></div>}
      {!fromJob && matchedJob && <p className="form-help">같은 공고를 찾았습니다. 비워 둔 칸은 기존 공고의 값을 유지합니다.</p>}
      <div className="form-grid two application-basics">
        <label>현재 상태<select name="status" value={editStatus} onChange={(event) => setEditStatus(event.target.value)}>
          {editing?.status && !applicationStatuses.includes(editing.status) && <option>{editing.status}</option>}
          {applicationStatuses.map((status) => <option key={status}>{status}</option>)}
        </select></label>
        <label>서류 마감 일시 (24시간) {!alwaysOpen && !deadline && <small>미정</small>}
          <DateTimeInput name="deadline" ariaLabel="서류 마감 일시" value={deadlineInput} onChange={(date) => setJobDraft({ ...jobDraft, deadline: date, alwaysOpen: false })} disabled={alwaysOpen} />
          {!deadlineInput && !alwaysOpen && retainedValue(matchedJob?.deadline?.replace('T', ' '))}
        </label>
        {separateDate && <div className="document-deadline">
          <small role="status">{aligning
            ? `저장할 서류 단계 일시 · ${deadline.replace('T', ' ')}`
            : `공고 마감과 다름 · 서류 단계는 ${documentDate(firstStep)} 유지`}</small>
          {canAlign && <button type="button" className="button small" onClick={() => setAlignStepId(aligning ? null : firstStep.id)}>
            {aligning ? '맞추기 취소' : '서류 단계도 이 날짜로 맞추기'}
          </button>}
        </div>}
      </div>
      <div className="application-options">
        <label className="inline-check" title="마감일 없음"><input type="checkbox" checked={alwaysOpen} onChange={(event) => setJobDraft({ ...jobDraft, alwaysOpen: event.target.checked })} /> 상시 채용</label>
        <label className="inline-check" title="아직 지원할지 결정하지 않은 공고로 표시합니다."><input type="checkbox" name="considering" defaultChecked={Boolean(editing?.considering)} /> 지원 여부 고민 중</label>
      </div>
      <label>근무지역<input name="location" value={location} onChange={(event) => setJobDraft({ ...jobDraft, location: event.target.value })} placeholder="예: 서울 강남구 · 주 2회 재택" />
        {!location.trim() && retainedValue(matchedJob?.location)}
      </label>
      {scoring && <PriorityEditor collapsible value={priorityInput} onChange={setPriorityInput} job={{ deadline, alwaysOpen }} status={editStatus} profile={workspace.profile} description={jobDraft.description || matchedJob?.description} />}
      <details className="application-section" ref={processSection} open={entrySection === 'process'}>
        <summary>상세 전형<small>
          {appliedAt ? '접수일 입력됨' : '접수일 미정'} · {completedCount}/{processSteps.length}단계 완료
          {todoCount > 0 && ` · 할 일 ${todoCount}개`}{documentResult && ` · 서류 ${documentResult}`}
          {isRejected(editStatus) && editing?.rejectionReason && ' · 사유 있음'}
        </small></summary>
        <label>서류 접수 일시 (24시간)<DateTimeInput name="appliedAt" ariaLabel="서류 접수 일시" value={appliedAt} onChange={setAppliedAt} /></label>
        {isSubmitted({ id: '', jobId: '', next: '', status: editStatus }) && <fieldset className="document-result-field"><legend>서류 결과 <small>발표가 나면 직접 기록하세요 · ‘서류’ 단계 결과와 연동돼요</small></legend><div>{([['', '대기'], ['합격', '합격'], ['불합격', '탈락']] as const).map(([value, label]) => <label key={value} className={`doc-${documentResultClass(value)}`}><input type="radio" name="documentResult" value={value} checked={documentResult === value} onChange={() => setDocumentResult(value)} /><span>{label}</span></label>)}</div></fieldset>}
        {isRejected(editStatus) && <label>불합격 사유<textarea name="rejectionReason" rows={3} defaultValue={editing?.rejectionReason || ''} placeholder="안내받은 사유나 돌아볼 점을 남겨 두세요. (선택)" /></label>}
        <div className="form-section-label process-section-head"><span>채용 프로세스</span><small>{processSteps.length ? `${completedCount} / ${processSteps.length}단계 완료` : ''}</small></div>
        <p className="form-help">상태 버튼은 예정 → 진행 중 → 완료 순으로 바뀌고, 발표가 나면 단계마다 합격·불합격을 고르세요. 일정·할 일은 날짜를 눌러 펼치세요.</p>
        <datalist id="process-suggestions">{nextProcesses.map((process) => <option key={process} value={process} />)}</datalist>
        <div className="pstep-list">{processSteps.map((step, index) => {
          const expanded = expandedStepId === step.id;
          const isDocument = index === 0 && step.name.trim() === '서류 마감';
          const syncDate = isDocument && followsDeadline(step);
          const todos = step.todos || [];
          const openTodos = todos.filter((todo) => !todo.done).length;
          const when = isDocument
            ? syncDate ? deadline.replace('T', ' ') || '날짜 미정' : documentDate(step)
            : step.dateTbd || !step.date ? '날짜 미정' : step.timeTbd ? `${dateLabel(step.date.slice(0, 10))} · 시간 미정` : dateLabel(step.date);
          const label = step.name || `${index + 1}번째 단계`;
          return <div className={`pstep pstep-${processStepClass(step.status)} ${expanded ? 'expanded' : ''}`} key={step.id}>
            <div className="pstep-main">
              <button type="button" className="pstep-status" onClick={() => updateProcessStep(step.id, { status: nextStepStatus(step.status) })} aria-label={`${label} 상태 ${step.status}, 눌러서 변경`}>{step.status}</button>
              <input className="pstep-name" aria-label={`${index + 1}번째 단계명`} list="process-suggestions" value={step.name} onChange={(event) => updateProcessStep(step.id, { name: event.target.value })} placeholder="단계명 (예: 1차 면접)" />
              {/마감|제출/.test(step.name) ? <span aria-hidden="true" /> : <select className={`pstep-result doc-${documentResultClass(step.result)}`} value={step.result || ''} onChange={(event) => setStepResult(step, event.target.value as DocumentResult)} aria-label={`${label} 결과`}><option value="">결과 대기</option><option value="합격">합격</option><option value="불합격">불합격</option></select>}
              <button type="button" className="pstep-when" aria-expanded={expanded} onClick={() => setExpandedStepId(expanded ? '' : step.id)}><span>{when}</span>{openTodos > 0 && <em>할 일 {openTodos}</em>}<i className="pstep-chevron" aria-hidden="true" /></button>
              <button type="button" className="pstep-remove" aria-label={`${label} 삭제`} onClick={() => setProcessSteps((steps) => steps.filter((item) => item.id !== step.id))}>×</button>
            </div>
            {expanded && <div className="pstep-detail">
              {isDocument ? <p className="pstep-note">{syncDate ? '위의 서류 마감 일시로 저장합니다.'
                : ['완료', '취소'].includes(step.status) ? '이미 끝난 단계의 날짜는 그대로 둡니다.'
                : canAlign ? '위에서 공고 마감에 맞추거나 현재 날짜를 유지할 수 있습니다.'
                : '이 창에서 마감을 바꾸면 서류 날짜도 바뀝니다.'}</p> : <div className="pstep-date">
                {step.dateTbd ? <span className="process-date-placeholder">아직 정해지지 않음</span> : step.timeTbd ? <DateInput aria-label={`${label} 날짜`} type="date" value={step.date.slice(0, 10)} onChange={(event) => updateProcessStep(step.id, { date: event.target.value })} /> : <DateTimeInput ariaLabel={`${label} 일시`} value={dateTimeInputValue(step.date)} onChange={(value) => updateProcessStep(step.id, { date: value })} />}
                <div className="pstep-date-options"><label><input type="checkbox" checked={Boolean(step.dateTbd)} onChange={(event) => updateProcessStep(step.id, { dateTbd: event.target.checked, timeTbd: event.target.checked ? false : step.timeTbd, date: '' })} /> 날짜 미정</label><label><input type="checkbox" disabled={Boolean(step.dateTbd)} checked={!step.dateTbd && Boolean(step.timeTbd)} onChange={(event) => updateProcessStep(step.id, { timeTbd: event.target.checked, date: event.target.checked ? step.date.slice(0, 10) : step.date ? `${step.date.slice(0, 10)}T00:00` : '' })} /> 시간 미정</label></div>
              </div>}
              <div className="pstep-todos"><strong>이 단계 할 일</strong>{todos.map((todo) => <label key={todo.id}><input type="checkbox" checked={todo.done} onChange={(event) => updateProcessTodo(step.id, todo.id, { done: event.target.checked })} /><input aria-label={`${label} 할 일`} value={todo.text} onChange={(event) => updateProcessTodo(step.id, todo.id, { text: event.target.value })} placeholder="예: 예상 질문 정리" /><button type="button" aria-label="할 일 삭제" onClick={() => updateProcessStep(step.id, { todos: todos.filter((item) => item.id !== todo.id) })}>×</button></label>)}<button type="button" className="text-button" onClick={() => addProcessTodo(step.id)}>+ 할 일 추가</button></div>
              <div className="pstep-tools"><button type="button" disabled={index === 0} onClick={() => moveProcessStep(index, -1)}>↑ 위로</button><button type="button" disabled={index === processSteps.length - 1} onClick={() => moveProcessStep(index, 1)}>↓ 아래로</button><button type="button" className={step.status === '취소' ? 'active' : ''} onClick={() => updateProcessStep(step.id, { status: step.status === '취소' ? '예정' : '취소' })}>{step.status === '취소' ? '취소 해제' : '이 단계 취소됨'}</button></div>
            </div>}
          </div>;
        })}</div>
        <div className="pstep-add"><span>단계 추가</span>{stageChoices.filter((process) => process !== '없음' && !processSteps.some((step) => step.name.trim() === process)).map((process) => <button type="button" key={process} onClick={() => addProcessStep(process)}>+ {process}</button>)}<button type="button" className="custom" onClick={() => addProcessStep()}>+ 직접 입력</button></div>
      </details>
      <details className="application-section" open={fromJob || entrySection === 'memo'}>
        <summary>지원서 초안 · 참고 링크<small>{[(url.trim() || retainedUrl) && '공고', (notionUrl.trim() || retainedNotionUrl) && '노션', memo && '초안'].filter(Boolean).join(' · ') || '미입력'}</small></summary>
        <p className="form-help">채용 사이트에서 직접 접수한 뒤 지원 관리에서 제출 완료를 기록하세요.{editing?.status==='관심'&&editStatus==='지원 준비'?' 저장하면 관심에서 지원 준비로 옮겨요.':''}</p>
        <DraftCareer key={owner} owner={owner} applicationId={editingId} insert={text=>{
          setMemo(previous=>appendSnippet(previous,text));
          requestAnimationFrame(()=>{
            const area=memoInput.current;
            if(!area)return;
            area.focus();
            area.setSelectionRange(area.value.length,area.value.length);
            area.scrollIntoView({block:'center'});
          });
        }}/>
        <label>지원서 초안<textarea ref={memoInput} name="memo" rows={6} value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="지원 동기나 문항별 답변, 지원 과정에서 기억할 내용을 적으세요." /></label>
        <label>공고 URL<input name="url" type="url" value={url} onChange={(event) => setJobDraft({ ...jobDraft, url: event.target.value })} placeholder="https://..." />
          {retainedValue(retainedUrl)}
        </label>
        <label>노션 URL<input name="notionUrl" type="url" value={notionUrl} onChange={(event) => setJobDraft({ ...jobDraft, notionUrl: event.target.value })} placeholder="https://www.notion.so/..." />
          {retainedValue(retainedNotionUrl)}
        </label>
      </details>
      {checkNotice && <div ref={conflictMessage}>{checkNotice}</div>}
      {stale && !verified ? <div className="form-save-error" role="alert" ref={checkNotice ? undefined : conflictMessage}>
        <span>목록의 지원 기록이 바뀌었습니다. {latest ? '최신 전형 · ' + (currentProcessStep(latest)?.name || latest.nextProcess || latest.status) : '목록에 없는 지원입니다.'}
          <br />{canContinue ? '입력한 글과 단계명을 유지하고 최신 진행 상태를 불러올 수 있습니다.' : '입력한 내용을 복사한 뒤 최신 기록에서 다시 열어 주세요.'}
        </span>
        {canContinue && <button type="button" className="text-button" onClick={continueDraft}>이어서 수정</button>}
      </div> : <FormSaveError message={save.error} onDismiss={save.clearError} />}
      <div className="modal-actions application-modal-actions">{editing && !stale && <button type="button" className="button danger" onClick={() => void remove(editing.id)}>보관함으로 이동</button>}<span /><button type="button" className="button ghost" onClick={closeDraft}>{verified ? '닫기' : '취소'}</button><button className="button primary" disabled={save.pending || stale}>{save.pending ? '저장 중…' : '저장'}</button></div>
    </form></Modal>}
  </>;
}
