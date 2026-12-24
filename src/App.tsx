import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Celebrations } from './components/Celebration';
import { Layout } from './components/Layout';
import { useFolio } from './hooks/useFolio';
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

const legacyViews: Record<string, View> = { watch: 'recommendations', tasks: 'calendar', documents: 'applications', consultations: 'settings', vault: 'settings', };
function viewFromUrl(): View {
  const value = new URLSearchParams(window.location.search).get('view');
  if (value && Object.hasOwn(legacyViews, value)) return legacyViews[value];
  return views.includes(value as View) ? value as View : 'home';
}

export default function App() {
  const folio = useFolio();
  const [view, setView] = useState<View>(viewFromUrl);
  const navigate = useCallback((next: View, params?: Record<string, string>) => {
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
      {demo && <small>이 PC의 데모 계정에 저장됩니다. 개인 자료를 입력하지 마세요.</small>}
    </section></div>;
  }

  const page = {
    settings: <SettingsPage workspace={folio.workspace} mutate={folio.mutate} />,
    home: <HomePage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    applications: <ApplicationsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    calendar: <CalendarPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    career: <ProfilePage ai={folio.health?.aiConfigured} workspace={folio.workspace} mutate={folio.mutate} onDeleteAccount={folio.deleteAccount} />,
    imports: <ImportsPage mutate={folio.mutate} />,
    jobs: <JobsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    recommendations: <RecommendationsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    stats: <StatsPage workspace={folio.workspace} navigate={navigate} />,
    interviews: <InterviewsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />
  }[view];

  return <Layout view={view} navigate={navigate} user={folio.user} workspace={folio.workspace} syncState={folio.syncState} error={folio.error} onLogout={() => void folio.logout()}>{page}<Celebrations workspace={folio.workspace} userId={folio.user.id} /></Layout>;
}
