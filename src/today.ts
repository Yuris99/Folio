import type { Application, ApplicationProcessStep, Interview, Job, Workspace } from './types';
import { duplicatesJobDeadline, isSubmitted } from './utils';
import { isClosedApplication } from './priority';

export type TodayEvent = {
  date: string;
  company: string;
  role: string;
  label: string;
  type: 'deadline' | 'process' | 'interview';
  application?: Application;
  step?: ApplicationProcessStep;
  interviewId?: string;
};

export function dayKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function timeOf(event: TodayEvent) {
  return event.date.slice(11, 16) || (event.type === 'deadline' ? '23:59' : '미정');
}

const jobText = (value: string) => (value || '').trim().replace(/\s+/g, ' ').toLowerCase();

export function matchesInterview(job: Pick<Job, 'company' | 'role'>, label: string, item: Interview) {
  if (!job.company || !job.role || jobText(job.company) !== jobText(item.company) || jobText(job.role) !== jobText(item.role)) return false;
  if (jobText(label) === jobText(item.type)) return true;
  if (!/면접|인터뷰/.test(label) || !/면접|인터뷰/.test(item.type || '면접')) return false;
  // 단계는 '1차 면접', 면접 유형은 '직무 인터뷰'처럼 서로 다른 정보를 담을 수 있습니다.
  return [/\d+차|최종/, /기술|인성|직무|임원|실무/].every(pattern => {
    const a = label.match(pattern)?.[0], b = item.type?.match(pattern)?.[0];
    return !a || !b || a === b;
  });
}

export function upcomingEvents(workspace: Workspace, now: Date) {
  const jobs = new Map(workspace.jobs.map(job => [job.id, job]));
  const events: TodayEvent[] = [];
  const included = new Set<string>();
  for (const application of workspace.applications) {
    if (isClosedApplication(application.status) || application.status === '합격') continue;
    const job = jobs.get(application.jobId);
    const shared = { application, company: job?.company || '회사 미지정', role: job?.role || '직무 미지정' };
    const steps = application.processSteps || [];
    const document = steps.find(step => step.date && duplicatesJobDeadline(step, job));
    const deadline = job?.deadline && !job.alwaysOpen && !isSubmitted(application) &&
      (!document || !['취소','완료'].includes(document.status));
    if (deadline && !included.has(job.id)) {
      events.push({ ...shared, date: job.deadline, label: '지원서 마감', type: 'deadline', step: document });
      included.add(job.id);
    }
    for (const step of steps) {
      if (!step.date || step.dateTbd || ['완료','취소'].includes(step.status)) continue;
      if (duplicatesJobDeadline(step, job) && (deadline || isSubmitted(application))) continue;
      events.push({ ...shared, date: step.timeTbd ? step.date.slice(0, 10) : step.date, type: 'process', label: step.name, step });
    }
    if (!steps.length && application.nextDate) {
      const label = application.nextProcess || application.next || '다음 전형';
      if (!duplicatesJobDeadline({ name:label, date:application.nextDate }, job)) {
        events.push({ ...shared, type:'process', label, date: application.nextDate });
      }
    }
  }
  // Match at most one process per interview. Keep the process tasks and open the interview.
  for (const item of workspace.interviews) {
    const process = events.find(event => event.type === 'process' && !event.interviewId &&
      (event.date.includes('T') || jobText(event.label) === jobText(item.type)) &&
      event.date.slice(0, 16) === item.date?.slice(0, 16) && matchesInterview(event, event.label, item));
    if (process) {
      process.interviewId = item.id;
    } else {
      events.push({ type:'interview', date:item.date, label:item.type || '면접', company:item.company, role:item.role, interviewId:item.id });
    }
  }
  // 시간이 없는 일정은 하루가 끝날 때까지 유지합니다. 날짜만 있는 마감을 자정으로 정렬하지 않습니다.
  const end = (event: TodayEvent) => new Date(event.date.includes('T') ? event.date : event.date + 'T23:59:59.999').getTime();
  return events.filter(event => event.date && end(event) >= now.getTime()).sort((a,b) => end(a) - end(b));
}
