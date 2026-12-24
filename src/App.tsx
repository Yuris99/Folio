import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Celebrations } from './components/Celebration';
import { Layout } from './components/Layout';
import { useFolio } from './hooks/useFolio';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { CalendarPage } from './pages/CalendarPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { HomePage } from './pages/HomePage';
import { InterviewsPage } from './pages/InterviewsPage';
import { JobsPage } from './pages/JobsPage';
import { RecommendationsPage } from './pages/RecommendationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { ConsultationsPage } from './pages/ConsultationsPage';
import { ImportsPage } from './pages/ImportsPage';
import { StatsPage } from './pages/StatsPage';
import { SettingsPage } from './pages/SettingsPage';
import { WatchPage } from './pages/WatchPage';
import type { View } from './types';

const views: View[] = ['settings', 'home', 'applications', 'documents', 'calendar', 'career', 'imports', 'consultations', 'jobs', 'recommendations', 'watch', 'interviews', 'stats'];

const legacyViews: Record<string, View> = { vault: 'settings', };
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
    if (next !== 'jobs') url.searchParams.delete('job');
    if (next !== 'recommendations') url.searchParams.delete('posting');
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
        window.history.replaceState(null, '', url);
      }
      setView(next);
    };
    onPopState();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (folio.loading) return <div className="app-loading"><span className="brand-mark">F</span><p>워크스페이스를 불러오는 중...</p></div>;
  if (!folio.user) return <div className="login-screen"><section className="login-card"><span className="brand-mark login-mark">F</span><h1>취업 준비를<br />한곳에서 관리하세요.</h1><p>지원 현황, 일정, 회사별 문서와 내 이력서를 안전하게 연결합니다.</p>{folio.error && <div className="login-error">{folio.error}</div>}<button className="google-login" onClick={api.loginWithGoogle}><span>G</span> Google로 계속하기</button><small>로그인하면 서비스 이용약관과 개인정보 처리방침에 동의하게 됩니다.</small></section></div>;

  const page = {
    settings: <SettingsPage workspace={folio.workspace} />,
    home: <HomePage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    applications: <ApplicationsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    documents: <DocumentsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    calendar: <CalendarPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    career: <ProfilePage workspace={folio.workspace} mutate={folio.mutate} onDeleteAccount={folio.deleteAccount} />,
    consultations: <ConsultationsPage workspace={folio.workspace} mutate={folio.mutate} />,
    imports: <ImportsPage mutate={folio.mutate} />,
    jobs: <JobsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    recommendations: <RecommendationsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    watch: <WatchPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />,
    stats: <StatsPage workspace={folio.workspace} navigate={navigate} />,
    interviews: <InterviewsPage workspace={folio.workspace} navigate={navigate} mutate={folio.mutate} />
  }[view];

  return <Layout view={view} navigate={navigate} user={folio.user} workspace={folio.workspace} syncState={folio.syncState} error={folio.error} onLogout={() => void folio.logout()}>{page}<Celebrations workspace={folio.workspace} userId={folio.user.id} /></Layout>;
}
