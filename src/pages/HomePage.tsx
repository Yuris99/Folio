import { useEffect, useMemo, useState } from 'react';
import { TodayPlanner } from '../components/TodayPlanner';
import { HomeRecommendations } from '../components/HomeRecommendations';
import { JobCreateModal } from '../components/JobCreateModal';
import type { Mutation } from '../hooks/useFolio';
import type { View, Workspace } from '../types';
import { newWatchPostings } from '../watch';
import { matchesApplicationTab, statsApplications, applicationStats, scheduleWorkspace, normalizedApplicationStatus } from '../utils';

export function HomePage({ workspace: fullWorkspace, navigate, mutate }: { workspace: Workspace; navigate: (view: View, params?: Record<string, string>) => void; mutate: Mutation }) {
  const workspace = useMemo(() => scheduleWorkspace(fullWorkspace), [fullWorkspace]);
  // 일정에서는 불합격을 숨겨도 전체 지원 수는 지원 관리와 같습니다.
  const applicationCount = useMemo(() => fullWorkspace.applications.filter((item) => matchesApplicationTab(item.status, '전체')).length, [fullWorkspace.applications]);
  const [jobOpen, setJobOpen] = useState(false);
  // 날짜가 바뀌거나 마감 시각이 지나면 열어 둔 홈도 갱신합니다.
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const writing = workspace.applications.filter((item) => normalizedApplicationStatus(item.status) === '지원 준비').length;
  const interviews = workspace.applications.filter((item) => normalizedApplicationStatus(item.status) === '전형 진행').length;
  const stats = useMemo(() => applicationStats(statsApplications(fullWorkspace)), [fullWorkspace]);
  const watchNew = newWatchPostings(fullWorkspace);
  const watchNewCompanies = [...new Set(watchNew.map((item) => fullWorkspace.watchCompanies.find((company) => company.id === item.watchId)?.name || item.company))];

  function openPreparingApplications() {
    navigate('applications', { status: '지원 준비', sort: 'deadline' });
  }

  return <>
    <TodayPlanner today={today} workspace={fullWorkspace} navigate={navigate} addJob={() => setJobOpen(true)} />
    <div className="grid stats-grid home-stats">
      <button className="card stat stat-link highlight" onClick={openPreparingApplications}><div className="label">서류 작성 중</div><div className="value">{writing}<span className="unit">건</span></div><span className="stat-arrow">→</span></button>
      <button className="card stat stat-link" onClick={() => navigate('applications')}><div className="label">전체 지원</div><div className="value">{applicationCount}<span className="unit">건</span></div><span className="stat-arrow">→</span></button>
      <button className="card stat stat-link" onClick={() => navigate('applications')}><div className="label">전형 진행</div><div className="value">{interviews}<span className="unit">건</span></div><span className="stat-arrow">→</span></button>
    </div>
    {stats.submitted > 0 && <button type="button" className="home-record" aria-label="지원 성과, 통계로 이동" onClick={() => navigate('stats')}>
      <div className="home-record-rate" title="지원 관리에서 직접 기록한 서류 결과로 계산합니다. 결과 대기 중인 지원은 제외됩니다."><small>서류 합격률</small><b>{stats.passRate === null ? '–' : `${stats.passRate}%`}</b><span>합격 {stats.passed} · 탈락 {stats.failed} · 대기 {stats.pending}</span></div>
      <div className="home-record-milestone"><div><small>제출한 원서</small><b>{stats.submitted}<span className="unit">개</span></b></div><div className="home-record-goal"><span>다음 목표 <b>{stats.nextMilestone}개</b>까지 {stats.nextMilestone - stats.submitted}개 🎉</span><span className="progress"><i style={{ width: `${stats.milestoneProgress}%` }} /></span></div></div>
    </button>}
    {watchNew.length > 0 && <button type="button" className="home-watch-alert" onClick={() => navigate('recommendations', { watch: '1' })}><span aria-hidden="true">★</span><div><strong>관심 기업에 새 공고 {watchNew.length}개</strong><small>{watchNewCompanies.slice(0, 3).join(', ')}{watchNewCompanies.length > 3 ? ` 외 ${watchNewCompanies.length - 3}곳` : ''}</small></div><i>보러 가기 →</i></button>}
    <HomeRecommendations discovery={fullWorkspace.discovery} navigate={navigate} mutate={mutate} />
    {jobOpen && <JobCreateModal mutate={mutate} onClose={() => setJobOpen(false)} onCreated={(job) => navigate('jobs', { job: job.id })} />}
  </>;
}
