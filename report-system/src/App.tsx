import { NewsPage } from './pages/News';
import { useCallback, useEffect, useState } from 'react';
import { AppShell, DemoBar, Toasts } from './components/AppShell';
import { DrawerHost } from './components/Drawers';
import { Spinner } from './components/ui';
import { api, missingServerConfig } from './lib/client';
import type { Member } from './lib/types';
import { AdminPage } from './pages/admin/AdminPage';
import { Dashboard } from './pages/Dashboard';
import { HomePage } from './pages/Home';
import { DailyPage, TeamDailyPage } from './pages/Daily';
import { CalendarPage } from './pages/Calendar';
import { HistoryPage } from './pages/History';
import { ChangePassword, Login } from './pages/Login';
import { DirectivesPage } from './pages/Directives';
import { MyReport } from './pages/MyReport';
import { MyWeek } from './pages/MyWeek';
import { People } from './pages/People';
import { Shared } from './pages/Shared';
import { StoreProvider, useStore } from './state/store';
import { TalkPage } from './pages/talk/TalkPage';
import { BriefingsPage } from './pages/Briefings';
import { LibraryPage } from './pages/Library';
import { WorkMapPage } from './pages/WorkMap';
import { IssuesPage } from './pages/Issues';
import { WelfarePage } from './pages/Welfare';
import { FeasibilityPage } from './pages/Feasibility';
import { AssistantPage } from './pages/Assistant';
import { YouTubePage } from './pages/YouTube';
import { clearTalk } from './pages/talk/useTalk';

const LOGGED_OUT = 'sadakdari-demo-logged-out';

export default function App() {
  const [me, setMe] = useState<Member | null | undefined>(undefined);

  useEffect(() => {
    (async () => {
      let m = await api.getSession();
      // 체험판은 처음 열면 바로 대표님 화면을 보여준다
      if (!m && api.demo && !safeSession(LOGGED_OUT)) {
        const ceo = api.demo.accounts().find((x) => x.isCeo);
        if (ceo) m = await api.demo.signInAs(ceo.id);
      }
      setMe(m);
    })();
  }, []);

  // 다른 사람으로 바뀌면 앞 사람의 소통 기록이 잠깐이라도 보이지 않게 비운다
  const onSignOut = useCallback(() => { safeSession(LOGGED_OUT, '1'); clearTalk(); setMe(null); }, []);
  const onSwitch = useCallback((m: Member) => { clearTalk(); setMe(m); }, []);

  if (missingServerConfig) return <ServerNotConnected />;
  if (me === undefined) return <div className="flex min-h-full items-center justify-center"><Spinner className="h-6 w-6" /></div>;
  if (!me) return <Login onSignedIn={setMe} />;
  if (me.mustChangePassword) return <ChangePassword member={me} onDone={() => setMe({ ...me, mustChangePassword: false })} />;

  return (
    <StoreProvider key={me.id} me={me} onSignOut={onSignOut} onSwitch={onSwitch}>
      <Routes />
    </StoreProvider>
  );
}

function Routes() {
  const { view, me } = useStore();
  if (view === 'admin' && me.isAdmin) {
    return <>{api.mode === 'demo' && <DemoBar />}<AdminPage /><Toasts /></>;
  }
  return (
    <AppShell>
      {view === 'home' && <HomePage />}
      {view === 'dashboard' && <Dashboard />}
      {view === 'daily' && <DailyPage />}
      {view === 'team' && <TeamDailyPage />}
      {view === 'calendar' && <CalendarPage />}
      {view === 'talk' && <TalkPage />}
      {view === 'youtube' && <YouTubePage />}
      {view === 'library' && <LibraryPage />}
      {view === 'briefings' && <BriefingsPage />}
      {view === 'workmap' && <WorkMapPage />}
      {view === 'issues' && <IssuesPage />}
      {view === 'welfare' && <WelfarePage />}
      {view === 'assistant' && <AssistantPage />}
      {view === 'feasibility' && <FeasibilityPage />}
      {view === 'news' && <NewsPage />}
      {view === 'people' && <People tab="weekly" />}
      {view === 'peopleDaily' && <People tab="daily" />}
      {view === 'mine' && <MyWeek />}
      {view === 'shared' && <Shared />}
      {view === 'report' && <MyReport />}
      {view === 'directives' && <DirectivesPage />}
      {view === 'history' && <HistoryPage />}
      <DrawerHost />
    </AppShell>
  );
}

function safeSession(key: string, value?: string): string | null {
  try {
    if (value !== undefined) sessionStorage.setItem(key, value);
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function ServerNotConnected() {
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="max-w-[420px] rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
        <h1 className="text-[19px] font-extrabold">서버 연결 전입니다</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
          사닥다리 업무보고 시스템 서버 연결 정보가 아직 입력되지 않았습니다. 관리자가 연결을 마치면 이 주소에서 바로 로그인할 수 있습니다.
        </p>
      </div>
    </div>
  );
}
