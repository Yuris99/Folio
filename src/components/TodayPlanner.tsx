import { ExampleTour } from './ExampleTour';
import { dashboardRecommendations } from '../recommendations';
import { useMemo, useState } from 'react';
import type { View, Workspace } from '../types';
import { dayKey, timeOf, upcomingEvents, type TodayEvent } from '../today';
import { Icon } from './Icon';
import { scheduleWorkspace } from '../utils';
import './TodayPlanner.css';

type Props = {
  today: Date;
  workspace: Workspace;
  navigate: (view: View, params?: Record<string, string>) => void;
  addJob: () => void;
};

const days = '일월화수목금토';
const dateName = (date: Date) => (date.getMonth() + 1) + '월 ' + date.getDate() + '일';
const eventId = (item: TodayEvent) => [item.interviewId || item.application?.id, item.type, item.step?.id, item.label, item.date].join('-');

function Chevron() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function TodayPlanner({ today, workspace, navigate, addJob }: Props) {
  const [selected, setSelected] = useState('');
  const dates = Array.from({length:7}, (_,i) => new Date(today.getFullYear(), today.getMonth(), today.getDate()+i));
  const date = dates.find(day => dayKey(day) === selected) ?? dates[0];
  const key = dayKey(date);
  const isToday = key === dayKey(today);
  const events = useMemo(() => upcomingEvents(scheduleWorkspace(workspace), today), [workspace, today]);
  const onDay = events.filter(item => item.date.slice(0,10) === key);
  const next = events.filter(item => item.date.slice(0,10) > key).slice(0,5);
  const focus = onDay.find(item => item.type === 'deadline') || onDay[0] || next[0];
  const newUser = !workspace.jobs.length && !workspace.applications.length && !workspace.interviews.length;
  const fresh=newUser?dashboardRecommendations(workspace.discovery.items,today.getTime()).length:0;
  const firstDraft = !workspace.applications.length && workspace.jobs.length > 0;
  const tasks = onDay.flatMap(item => {
    const todos = item.step?.todos?.filter(todo => todo.text.trim());
    if (todos?.length) return todos.map(todo => ({item, label:todo.text, done:todo.done, id:todo.id}));
    return [{item, label:item.label, done:false, id:''}];
  }).sort((a,b) => Number(a.done) - Number(b.done));
  const done = tasks.filter(task => task.done).length;
  const heading = isToday ? '오늘' : dateName(date);
  function open(item: TodayEvent, draft = false) {
    if (item.interviewId) return navigate('interviews', {interview:item.interviewId});
    if (!item.application) return navigate('calendar');
    navigate('applications', { edit:item.application.id, section:draft ? 'draft' : 'process', ...(!draft && item.step?.id && { step:item.step.id }) });
  }
  const focusDate = focus && new Date(focus.date.slice(0,10) + 'T00:00');
  const due = focus?.type === 'deadline';

  return <div className="today-planner">
    <header className="today-title">
      <h1>{dateName(date)} <span>{days[date.getDay()]}요일</span></h1>
      <button className="button" onClick={() => newUser ? navigate('applications', {new:'1'}) : addJob()}>
        <Icon name="plus" size={16} />{newUser ? '지원 추가' : '공고 추가'}
      </button>
    </header>
    <div className="today-grid">
      <div>
        <section className="today-focus" aria-label="가장 먼저 확인할 일정">
          <div>
            {focus ? <>
              <div className="today-kicker">
                <svg width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 5v5l3 2"/></svg>
                {dayKey(focusDate) === dayKey(today) ? '오늘' : dateName(focusDate)} {timeOf(focus) === '미정' ? '시간 미정' : timeOf(focus)} {due ? '마감' : focus.label}
              </div>
              <h2>{focus.company}</h2>
              <p>{focus.role}</p>
              <button onClick={() => open(focus, due)}>{due ? (focus.application?.memo?.trim() ? '이어 쓰기' : '지원서 작성') : (focus.interviewId ? '면접 기록 보기' : '전형 보기')} <Chevron /></button>
            </> : <>
              <div className="today-kicker">{newUser ? '첫 지원 준비' : firstDraft ? '저장한 공고 ' + workspace.jobs.length + '건' : '다가오는 일정'}</div>
              <h2>{newUser ? (fresh?'새 공고 '+fresh+'건이 있어요':'공고부터 저장해 보세요') : firstDraft ? '지원서를 작성해 보세요' : '예정된 일정이 없어요'}</h2>
              <p>{newUser ? (fresh?'관심에 저장하고 바로 지원서를 써 보세요.':'회사명과 직무만 입력해도 시작할 수 있어요.') : firstDraft ? '저장한 공고를 고르면 회사와 직무가 자동으로 채워져요.' : '지원 관리에서 마감일과 전형을 확인해 보세요.'}</p>
              <div className={newUser ? 'onboarding-strip' : undefined}>
                <button onClick={() => newUser ? (fresh?navigate('recommendations'):addJob()) : navigate(firstDraft ? 'jobs' : 'applications')}>{newUser ? (fresh?'새 공고 보기':'공고 저장') : firstDraft ? '공고보관함 열기' : '지원 관리'} <Chevron /></button>
                {newUser&&<ExampleTour/>}
              </div>
            </>}
          </div>
          <img src="/today-paper.svg" width="242" height="190" alt="" />
        </section>
        <section className="today-tasks" aria-labelledby="today-tasks-title">
          <div className="today-heading">
            <h2 id="today-tasks-title">{heading} 할 일 <b>{tasks.length - done}</b></h2>
            {tasks.length > 0 && <small>{done} / {tasks.length} 완료</small>}
          </div>
          {tasks.map(({item,label,done,id},i) => (
            <button key={eventId(item)+'-'+(id||i)} className={'today-row' + (done ? ' is-done' : '')} onClick={() => open(item)}>
              <span className="today-mark" aria-hidden="true">{done && '✓'}</span>
              <time dateTime={item.date}>{timeOf(item)}</time>
              <strong>{label}{done && <small> · 완료</small>}</strong>
              <span className="today-company">{item.company}</span><Chevron />
            </button>
          ))}
          {!tasks.length && <div className="today-empty">
            <p>{newUser ? '마감일이나 면접을 등록하면 여기에 표시돼요.' : heading + '은 등록된 할 일이 없어요.'}</p>
            {!newUser && <button className="text-button" onClick={() => navigate('applications', {new:'1'})}>지원 추가 <Chevron /></button>}
          </div>}
        </section>
      </div>
      <aside className="today-side" aria-label="주간 일정">
        <div className="today-heading"><h2>이번 주</h2><button className="text-button" onClick={() => setSelected('')}>오늘</button></div>
        <div className="today-week">{dates.map(day => {
          const dayId = dayKey(day);
          const count = events.filter(item => item.date.slice(0,10) === dayId).length;
          return <button key={dayId} aria-pressed={key === dayId} aria-label={dateName(day) + ' ' + days[day.getDay()] + '요일, 일정 ' + count + '건'} onClick={() => setSelected(dayId)}>
            {days[day.getDay()]}<b>{day.getDate()}</b><i className={count ? 'has-event' : ''} />
          </button>;
        })}</div>
        <div className="today-heading"><h2>다가오는 일정</h2><button className="text-button" onClick={() => navigate('calendar')}>전체 보기</button></div>
        <div className="today-agenda">
          {next.map((item,i) => {
            const day = new Date(item.date.slice(0,10) + 'T00:00');
            return <button key={eventId(item)+'-'+i} onClick={() => open(item)}>
              <time dateTime={item.date}>{day.getMonth()+1}/{day.getDate()}<small>{days[day.getDay()]}요일</small></time>
              <span className={item.type === 'deadline' ? 'today-event is-due' : 'today-event'}><b>{item.company}</b><small>{item.label} · {timeOf(item) === '미정' ? '시간 미정' : timeOf(item)}</small></span>
              <Chevron />
            </button>;
          })}
          {!next.length && <p>이후 등록된 일정이 없어요.</p>}
        </div>
        <button className="today-saved" onClick={() => navigate('jobs')}><Icon name="bookmark" />공고 보관함 <b>{workspace.jobs.length}</b><Chevron /></button>
      </aside>
    </div>
  </div>;
}
