import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Celebrations } from './components/Celebration';
import { RefreshJobList } from './components/JobWorkspace';
import { Modal } from './components/Modal';
import { Layout } from './components/Layout';
import { useFolio } from './hooks/useFolio';
import { ExampleTour } from './components/ExampleTour';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { CalendarPage } from './pages/CalendarPage';
import { HomePage } from './pages/HomePage';
import { InterviewsPage } from './pages/InterviewsPage';
import { JobsPage } from './pages/JobsPage';
import { RecommendationsPage } from './pages/RecommendationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { ImportsPage } from './pages/ImportsPage';
import { StatsPage } from './pages/StatsPage';
import { SettingsPage } from './pages/SettingsPage';
import type { View } from './types';

const views: View[] = ['settings', 'home', 'applications', 'calendar', 'career', 'imports', 'jobs', 'recommendations', 'interviews', 'stats'];

const legacyViews: Record<string, View> = { watch: 'recommendations', tasks: 'calendar', documents: 'settings', consultations: 'settings', vault: 'settings', };
function viewFromUrl(): View {
  const value = new URLSearchParams(window.location.search).get('view');
  if (value && Object.hasOwn(legacyViews, value)) return legacyViews[value];
  return views.includes(value as View) ? value as View : 'home';
}

export default function App() {
  const folio = useFolio();
  async function refreshJobs() {
    // Another tab may have changed accounts while the deletion dialog was open.
    if ((await api.session()).id === folio.user?.id) return folio.retryRefresh();
  }
  const [view, setView] = useState<View>(viewFromUrl);
  const leaveGuard = useRef<(() => boolean) | null>(null);
  const navigate = useCallback((next: View, params?: Record<string, string>) => {
    if (leaveGuard.current && !leaveGuard.current()) return;
    setView(next);
    const url = new URL(window.location.href);
    if (next === 'home') url.searchParams.delete('view'); else url.searchParams.set('view', next);
    if (next !== 'applications') { url.searchParams.delete('status'); url.searchParams.delete('sort'); }
    url.searchParams.delete('new');
    if (next !== 'jobs') url.searchParams.delete('job');
    if (next !== 'recommendations') { url.searchParams.delete('posting'); url.searchParams.delete('watch'); }
    for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, value);
    window.history.pushState(null, '', url);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (leaveGuard.current && !leaveGuard.current()) return;
      const next = viewFromUrl();
      const url = new URL(window.location.href);
      const old = url.searchParams.get('view');
      if (old && Object.hasOwn(legacyViews, old)) {
        url.searchParams.set('view', next);
        if (old === 'watch') url.searchParams.set('watch', '1');
        window.history.replaceState(null, '', url);
      }
      setView(next);
    };
    onPopState();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (folio.loading) return <div className="app-loading"><span className="brand-mark">F</span><p>워크스페이스를 불러오는 중...</p></div>;
  if (!folio.user) {
    const demo = folio.health?.demo;
    return <div className="login-screen"><section className="login-card">
      <span className="brand-mark login-mark">F</span>
      <h1>공고부터 면접까지<br />한곳에서 관리하세요.</h1>
      <p>회사와 직무만 적으면 첫 지원을 기록할 수 있습니다.</p>
      {folio.error && <div className="login-error">{folio.error}</div>}
      {demo || folio.health?.googleConfigured
        ? <button className="google-login" onClick={api.loginWithGoogle}>{demo ? '로컬 데모로 시작' : 'Google로 계속하기'}</button>
        : <p>{folio.health ? '서버에 Google 로그인이 설정되지 않았습니다.' : '서버 연결 상태를 확인하세요.'}</p>}
      <ExampleTour/>
      {demo && <small>이 PC의 데모 계정에 저장됩니다. 개인 자료를 입력하지 마세요.</small>}
    </section></div>;
  }

  const page = {
    settings: <SettingsPage onDeleteAccount={folio.deleteAccount} workspace={folio.workspace} mutate={folio.mutate} />,
    home: <HomePage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    applications: <ApplicationsPage owner={folio.user.id} leaveGuard={leaveGuard} writes={folio.applicationWrites} workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    calendar: <CalendarPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    career: <ProfilePage workspace={folio.workspace} mutate={folio.mutate} leaveGuard={leaveGuard} owner={folio.user.id} />,
    imports: <ImportsPage mutate={folio.mutate} />,
    jobs: <JobsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    recommendations: <RecommendationsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    stats: <StatsPage workspace={folio.workspace} navigate={navigate} />,
    interviews: <InterviewsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />
  }[view];

  return <Layout view={view} navigate={navigate} user={folio.user} workspace={folio.workspace} syncState={folio.syncState} error={folio.error} onLogout={() => { if (!leaveGuard.current || leaveGuard.current()) void folio.logout(); }}>
    {view !== 'applications' && !folio.refreshFailed && !folio.logoutMessage && folio.applicationWrites.message && <div className="toast show application-save-notice" role="status">
      <span>지원 기록 · {folio.applicationWrites.message}</span>
      <button type="button" onClick={folio.applicationWrites.clearCheck}>닫기</button>
    </div>}
    <RefreshJobList.Provider value={refreshJobs}>{page}</RefreshJobList.Provider>
    <Celebrations workspace={folio.workspace} userId={folio.user.id} />
    {(folio.refreshFailed === 'conflict' || folio.refreshFailed === 'unknown') && <Modal title="최신 목록을 불러오지 못했습니다" kicker="FOLIO" compact onClose={folio.dismissRefresh}>
      <p role="alert">{folio.refreshFailed === 'unknown' ? '응답이 끊겨 저장 여부를 확인할 수 없습니다.' : '지원 기록이 바뀌어 이번 요청을 중단했습니다.'} 입력한 내용은 그대로 두고 목록만 다시 불러올 수 있습니다.</p>
      <div className="modal-actions">
        <button className="button ghost" onClick={folio.dismissRefresh}>닫기</button>
        <button className="button primary" disabled={folio.retrying} onClick={folio.retryRefresh}>{folio.retrying ? '불러오는 중…' : '목록 다시 불러오기'}</button>
      </div>
    </Modal>}
    {folio.refreshFailed === 'saved' && <Modal title="변경 사항은 저장됐어요" kicker="FOLIO" compact>
      <p role="alert">최신 목록을 불러오지 못했습니다. 다시 저장할 필요 없이 목록만 불러오세요.</p>
      <div className="modal-actions">
        <button className="button ghost" onClick={() => window.location.reload()}>페이지 새로고침</button>
        <button className="button primary" disabled={folio.retrying} onClick={folio.retryRefresh}>{folio.retrying ? '불러오는 중…' : '목록 다시 불러오기'}</button>
      </div>
    </Modal>}
    {folio.logoutMessage && <Modal title="로그아웃" kicker="FOLIO" compact>
      <p role="status">{folio.logoutMessage}</p>
    </Modal>}
  </Layout>;
}
