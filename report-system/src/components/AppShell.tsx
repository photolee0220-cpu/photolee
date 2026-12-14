import {
  BookOpen, MessagesSquare, Tv, ScanSearch, FolderOpen, CalendarClock, Link2, CalendarDays, ExternalLink, UsersRound, CalendarRange, ClipboardList, MoreHorizontal, ChevronLeft, ChevronRight, FileText, ListChecks, History, LayoutDashboard, LogOut, Moon, PenLine, Search, Settings, Sun, Users, Eye, BookOpenCheck, Gift, Bot, Calculator, Newspaper } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import logoDiscUrl from '../assets/logo-disc.png';
import logoUrl from '../assets/logo.png';
import { api } from '../lib/client';
import { byId, has, personEntry } from '../lib/derive';
import { currentWeekId, deadlineText, shiftWeek, weekLabel } from '../lib/week';
import { useStore, type View } from '../state/store';
import { canSeeAll, headedDepartments, isReviewer, writesDaily, writesTeamWeekly, writesWeekly } from '../lib/access';
import type { Department } from '../lib/types';
import { NotificationButton, NotificationGate } from './Notifications';
import { NoticeAckGate } from './ReportNotice';
import { talkAvailable, talkBadge, useTalk } from '../pages/talk/useTalk';
import { UrgentGate } from '../pages/talk/Extras';
import { assistantOn, briefingsOn, feasibilityOn, issuesOn, previewOn, welfareOn, workmapOn } from '../lib/preview';
import { isOwner } from '../lib/workmapTypes';
import { useAppSettings } from '../lib/settings';
import { Avatar, Badge, cx, IconButton } from './ui';

type NavItem = { id: View; label: string; icon: ReactNode; badge?: number };

/**
 * 메뉴 순서 (대표님 요청)
 *  · 대표님·관리자: 대시보드 → 주간 보고 → 일일 보고 → 채팅 → 지시사항 → 캘린더 → 자료실 → 지난 보고 → 유튜브
 *  · 직원: 이번 주 작성 → 내 보고 → 일일보고 → 채팅 → 지시사항 → 캘린더 → 자료실 → 지난 보고 → 유튜브
 *  (보고 쓰는·보는 메뉴가 먼저, 소통·자료는 그 뒤)
 */
export function navItems(me: ReturnType<typeof useStore>['me'], hasShared: boolean, departments: Department[] = [], feasibility = false): NavItem[] {
  const items: NavItem[] = [];
  const all = canSeeAll(me);
  const talk = talkAvailable();
  const writer = !!me.departmentId && !isReviewer(me);
  // 부서원(부서 안 보고)·현장 직원: 일일보고만 쓴다 (주간보고·지시사항·지난 보고 메뉴 없음)
  const dailyOnly = writer && !all && !writesWeekly(me, departments);

  if (all) {
    items.push({ id: 'dashboard', label: '대시보드', icon: <LayoutDashboard size={18} /> });
    items.push({ id: 'people', label: '주간 보고', icon: <Users size={18} /> });
    items.push({ id: 'peopleDaily', label: '일일 보고', icon: <ClipboardList size={18} /> });
  }
  if (writer) {
    // 보고를 쓰는 직원(본사·부서원·현장): 내 대시보드 (할 일·공정률·준공·이슈·일정)
    if (!all && (writesDaily(me) || writesWeekly(me, departments) || writesTeamWeekly(me, departments))) items.push({ id: 'home', label: '대시보드', icon: <LayoutDashboard size={18} /> });
    if (!dailyOnly) {
      items.push({ id: 'mine', label: '이번 주 작성', icon: <PenLine size={18} /> });
      items.push({ id: 'report', label: '내 보고', icon: <FileText size={18} /> });
    } else if (writesTeamWeekly(me, departments)) {
      // 부서원 주간보고: 부서장에게만 쓰는 주간보고 (전체 보고 화면·지시사항·지난 보고 메뉴는 없음)
      items.push({ id: 'mine', label: '주간보고', icon: <PenLine size={18} /> });
    }
    // 전체를 보는 사람은 '일일 보고'(전체 보기) 메뉴가 따로 있어서, 내가 쓰는 쪽은 '일일보고 작성'으로 구분
    if (writesDaily(me)) items.push({ id: 'daily', label: all ? '일일보고 작성' : '일일보고', icon: <ClipboardList size={18} /> });
    if (headedDepartments(me, departments).length) items.push({ id: 'team', label: '부서원 보고', icon: <UsersRound size={18} /> });
  }
  // 대표님 보고 신청 (지금은 꺼 둠)
  if (briefingsOn()) items.push({ id: 'briefings', label: me.isCeo ? '보고 일정' : isOwner(me) ? '대표님 보고 일정' : '대표님 보고', icon: <CalendarClock size={18} /> });
  if (talk) items.push({ id: 'talk', label: '채팅', icon: <MessagesSquare size={18} /> });
  if (!dailyOnly && (all || me.departmentId)) items.push({ id: 'directives', label: '지시사항', icon: <ListChecks size={18} /> });
  items.push({ id: 'calendar', label: '캘린더', icon: <CalendarDays size={18} /> });
  // 뉴스: 전 직원 (현장 직원 포함)
  items.push({ id: 'news', label: '건설 뉴스', icon: <Newspaper size={18} /> });
  if (talk) items.push({ id: 'library', label: '자료실', icon: <FolderOpen size={18} /> });
  // 사업성 검토: 관리자 + 관리자가 지정한 사람 (대표님도 지정해야 보인다)
  if (feasibilityOn() && (me.isAdmin || feasibility)) items.push({ id: 'feasibility', label: '사업성 검토', icon: <Calculator size={18} /> });
  if (!dailyOnly && hasShared && !all) items.push({ id: 'shared', label: '함께 보는 부서', icon: <Eye size={18} /> });
  if (!dailyOnly) items.push({ id: 'history', label: '지난 보고', icon: <History size={18} /> });
  if (welfareOn()) items.push({ id: 'welfare', label: '직원 복지', icon: <Gift size={18} /> });
  if (previewOn()) items.push({ id: 'youtube', label: '사닥다리 유튜브', icon: <Tv size={18} /> });
  // 업무 분석: 찐관리자(admin 계정)만
  if (workmapOn() && isOwner(me)) items.push({ id: 'workmap', label: '업무 분석', icon: <ScanSearch size={18} /> });
  if (issuesOn() && isOwner(me)) items.push({ id: 'issues', label: '이슈 기록', icon: <BookOpenCheck size={18} /> });
  if (assistantOn() && isOwner(me)) items.push({ id: 'assistant', label: 'AI 비서', icon: <Bot size={18} /> });
  return items;
}

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(() => {
    try { return (localStorage.getItem('report-theme') as 'light' | 'dark' | null) ?? null; } catch { return null; }
  });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try { if (theme) localStorage.setItem('report-theme', theme); else localStorage.removeItem('report-theme'); } catch { /* 무시 */ }
  }, [theme]);
  const isDark = theme ? theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  return { isDark, toggle: () => setTheme(isDark ? 'light' : 'dark') };
}

export function WeekSwitcher({ className }: { className?: string }) {
  const { weekId, setWeekId } = useStore();
  const cur = currentWeekId();
  return (
    <div className={cx('flex items-center gap-1', className)}>
      <IconButton label="이전 주" onClick={() => setWeekId(shiftWeek(weekId, -1))}><ChevronLeft size={18} /></IconButton>
      <span className="min-w-[96px] text-center text-[14px] font-bold tabular">{weekLabel(weekId)}</span>
      <IconButton label="다음 주" onClick={() => setWeekId(shiftWeek(weekId, 1))} disabled={weekId >= cur} className="disabled:opacity-30">
        <ChevronRight size={18} />
      </IconButton>
      {weekId !== cur && (
        <button onClick={() => setWeekId(cur)} className="ml-1 rounded-md bg-brand-soft px-2 py-1 text-[12px] font-bold text-brand-ink">이번 주</button>
      )}
    </div>
  );
}

export function DeadlineBadge() {
  const { weekId } = useStore();
  const d = deadlineText(weekId);
  return <Badge tone={d.tone === 'soon' ? 'warn' : d.tone === 'over' ? 'neutral' : 'brand'} className="!py-1"><CalendarRange size={12} />{d.text}</Badge>;
}

export function DemoBar() {
  const { me, switchAccount, reload } = useStore();
  const accounts = api.demo!.accounts();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-note-line bg-note px-4 py-2 text-[13px] text-note-ink">
      <span className="font-bold">체험판</span>
      <span className="hidden sm:inline">계정을 바꿔가며 대표님·관리자·직원 화면을 확인해 보세요. 입력한 내용은 이 브라우저에만 저장됩니다.</span>
      <label className="flex items-center gap-1.5">
        <span className="sr-only">보는 계정</span>
        <select
          value={me.id}
          onChange={async (e) => switchAccount(await api.demo!.signInAs(e.target.value))}
          className="h-8 rounded-md border border-note-line bg-surface px-2 text-[13px] font-semibold text-ink"
        >
          {accounts.map((m) => (
            <option key={m.id} value={m.id}>
              {m.isCeo ? '대표님' : m.isAdmin && !m.departmentId ? '관리자 (취합 담당)' : `${m.name} ${m.title}`}
            </option>
          ))}
        </select>
      </label>
      <button className="ml-auto font-semibold underline-offset-2 hover:underline" onClick={() => { api.demo!.reset(); void reload(); }}>처음 상태로</button>
    </div>
  );
}

function SearchPalette() {
  const { snap, me, searchOpen, setSearchOpen, openDrawer, setView } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(!searchOpen); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [searchOpen, setSearchOpen]);

  const results = useMemo(() => {
    if (!snap) return [];
    const depts = byId(snap.departments);
    const term = q.trim();
    const match = (s: string) => !term || s.includes(term);
    const sites = snap.sites.filter((s) => !s.archived && (match(s.name) || match(s.note))).map((s) => ({
      key: s.id, label: s.name, sub: `${snap.stages.find((x) => x.id === s.stage)?.short ?? ''} · ${s.process || s.note}`,
      run: () => openDrawer({ type: 'site', id: s.id }),
    }));
    const people = snap.members.filter((m) => writesWeekly(m, snap.departments) && (match(m.name) || match(depts.get(m.departmentId!)?.name ?? '')))
      .filter((m) => canSeeAll(me) || m.departmentId === me.departmentId || has(personEntry(snap.entries, m.id)?.content))
      .map((m) => ({ key: m.id, label: `${m.name} ${m.title}`, sub: depts.get(m.departmentId!)?.name ?? '', run: () => openDrawer({ type: 'person', id: m.id }) }));
    return [...sites, ...people].slice(0, 12);
  }, [snap, q, me, openDrawer]);

  if (!searchOpen) return null;
  const close = () => { setSearchOpen(false); setQ(''); setSel(0); };
  const go = (i: number) => { const r = results[i]; if (!r) return; close(); if (me.departmentId && !isReviewer(me)) setView(me.isAdmin ? 'dashboard' : 'mine'); setTimeout(r.run, 0); };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]">
      <div className="absolute inset-0 bg-black/30 animate-fade-in" onClick={close} />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-pop animate-pop-in">
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={18} className="text-ink-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              if (e.key === 'Enter') go(sel);
              if (e.key === 'Escape') close();
            }}
            placeholder="현장, 사람, 부서 검색"
            className="h-14 flex-1 bg-transparent text-[15px] focus:outline-none"
          />
          <kbd className="rounded border border-line px-1.5 text-[11px] text-ink-3">ESC</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-ink-3">검색 결과가 없습니다</li>}
          {results.map((r, i) => (
            <li key={r.key}>
              <button onMouseEnter={() => setSel(i)} onClick={() => go(i)}
                className={cx('flex w-full flex-col items-start rounded-lg px-3 py-2 text-left', i === sel && 'bg-sunken')}>
                <span className="font-semibold">{r.label}</span>
                <span className="text-[12px] text-ink-3">{r.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-6">
      {toasts.map((t) => (
        <div key={t.id} role="status" className={cx('rounded-full px-4 py-2.5 text-[13px] font-semibold shadow-pop animate-pop-in',
          t.tone === 'error' ? 'bg-danger text-white' : 'bg-ink text-bg')}>{t.text}</div>
      ))}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { me, snap, view, setView, setSearchOpen, signOut } = useStore();
  const { isDark, toggle } = useTheme();
  const hasShared = !!snap?.grants.some((g) => g.viewerDepartmentId === me.departmentId);
  const talk = useTalk();
  const appSettings = useAppSettings();
  const quickLinks = previewOn() ? (appSettings?.links ?? []).filter((l) => l.label && l.url) : [];
  const badge = talkAvailable() ? talkBadge(talk.data, me) : 0;
  // 홈 화면 앱 아이콘의 숫자 (지원하는 휴대폰·PC에서만)
  useEffect(() => {
    const n = navigator as Navigator & { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
    if (badge > 0) void n.setAppBadge?.(badge).catch(() => undefined);
    else void n.clearAppBadge?.().catch(() => undefined);
  }, [badge]);
  const items = navItems(me, hasShared, snap?.departments ?? [], !!appSettings?.feasibilityIds?.includes(me.id)).map((it) => (it.id === 'talk' ? { ...it, badge } : it));
  const dept = snap?.departments.find((d) => d.id === me.departmentId);

  return (
    <div className="flex min-h-full flex-col">
      {api.mode === 'demo' && <DemoBar />}
      <div className="flex min-h-0 flex-1">
        {/* 왼쪽 메뉴: 화면 높이에 고정. 로고·검색·내 계정은 그대로, 메뉴 목록만 따로 스크롤 (내용 화면과 따로 움직임) */}
        <aside className="sticky top-0 hidden h-screen max-h-[100dvh] w-[248px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
          <div className="flex items-center gap-3 px-5 pb-5 pt-6">
            <Logo size={44} />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[15px] font-bold tracking-[-0.02em]">사닥다리종합건설</p>
              <p className="mt-0.5 text-[12.5px] font-medium text-ink-3">업무보고 시스템</p>
            </div>
          </div>
          <div className="px-3">
            <button onClick={() => setSearchOpen(true)} className="flex h-9 w-full items-center gap-2 rounded-lg bg-sunken px-3 text-[13px] text-ink-3 transition-colors hover:text-ink-2">
              <Search size={15} />현장·사람 검색<kbd className="ml-auto font-sans text-[11px]">Ctrl K</kbd>
            </button>
          </div>
          <nav className="mt-4 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-3 pb-3 scrollbar-thin">
            {items.map((it) => (
              <button key={it.id} onClick={() => setView(it.id)}
                className={cx('flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[14px] font-medium transition-colors',
                  view === it.id ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-ink-2 hover:bg-sunken hover:text-ink')}>
                {it.icon}{it.label}
                {!!it.badge && <span className="ml-auto rounded-full bg-danger px-1.5 text-[11px] font-bold leading-[18px] text-white">{it.badge > 99 ? '99+' : it.badge}</span>}
              </button>
            ))}
            <div className="mx-3 my-3 h-px shrink-0 bg-line" />
            {me.isAdmin && (
              <button onClick={() => setView('admin')}
                className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[14px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink">
                <Settings size={18} />관리자 페이지
              </button>
            )}
            {me.isCeo && <LayersLink className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[14px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink" />}
            {quickLinks.map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer"
                className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[14px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink">
                <Link2 size={18} /><span className="truncate">{l.label}</span>
              </a>
            ))}
            <a href={`${import.meta.env.BASE_URL}guide/`} target="_blank" rel="noopener"
              className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[14px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink">
              <BookOpen size={18} />사용 설명서
            </a>
          </nav>
          <div className="shrink-0 border-t border-line p-3">
            <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
              <Avatar id={me.id} name={me.name} size={32} />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13.5px] font-semibold">{me.name} <span className="font-normal text-ink-3">{me.title}</span></p>
                <p className="truncate text-[12px] text-ink-3">{me.isCeo ? '대표' : me.isExecutive ? me.title || '전체 열람' : dept?.name ?? (me.isAdmin ? '관리자' : '')}</p>
              </div>
              <NotificationButton className="h-8 w-8" size={16} />
              <IconButton label={isDark ? '밝은 화면' : '어두운 화면'} onClick={toggle} className="h-8 w-8">{isDark ? <Sun size={16} /> : <Moon size={16} />}</IconButton>
              <IconButton label="로그아웃" onClick={() => void signOut()} className="h-8 w-8"><LogOut size={16} /></IconButton>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-4 backdrop-blur lg:hidden">
            <Logo size={32} />
            <p className="flex-1 truncate text-[15.5px] font-bold">{items.find((i) => i.id === view)?.label ?? '관리자 페이지'}</p>
            <IconButton label="검색" onClick={() => setSearchOpen(true)}><Search size={18} /></IconButton>
            {me.isCeo && <LayersLink iconOnly />}
            <NotificationButton />
            <IconButton label={isDark ? '밝은 화면' : '어두운 화면'} onClick={toggle}>{isDark ? <Sun size={17} /> : <Moon size={17} />}</IconButton>
            {me.isAdmin && <IconButton label="관리자 페이지" onClick={() => setView('admin')}><Settings size={18} /></IconButton>}
            <IconButton label="로그아웃" onClick={() => void signOut()}><LogOut size={17} /></IconButton>
          </header>
          <main className="min-w-0 flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-14 lg:pt-9">{children}</main>
        </div>
      </div>

      <BottomNav items={items} view={view} setView={setView} links={quickLinks} />
      <SearchPalette />
      <NotificationGate />
      <NoticeAckGate />
      <UrgentGate />
      <Toasts />
    </div>
  );
}

/** 대표님: 레이어스(별도 법인) 시스템을 새 창으로 연다. 주소는 관리자 페이지에서 넣는다 */
function LayersLink({ className, iconOnly }: { className?: string; iconOnly?: boolean }) {
  const { toast } = useStore();
  const open = async () => {
    // 팝업 차단을 피하려고 창을 먼저 연 뒤 주소를 넣는다
    const w = window.open('', '_blank');
    try {
      const url = (await api.getSettings()).layersUrl?.trim();
      if (!url) { w?.close(); toast('레이어스 시스템은 준비 중입니다. 주소가 생기면 이 버튼으로 바로 열립니다.'); return; }
      if (w) w.location.href = url; else window.location.href = url;
    } catch { w?.close(); toast('열지 못했습니다.', 'error'); }
  };
  if (iconOnly) return <IconButton label="레이어스" onClick={() => void open()}><ExternalLink size={17} /></IconButton>;
  return <button onClick={() => void open()} className={className}><ExternalLink size={18} />레이어스</button>;
}

/** 휴대폰 아래 메뉴: 5개가 넘으면 4개만 두고 나머지는 '더보기'로 */
function BottomNav({ items, view, setView, links = [] }: { items: NavItem[]; view: View; setView(v: View): void; links?: { label: string; url: string }[] }) {
  const [more, setMore] = useState(false);
  // 메뉴 링크가 있으면 '더보기' 안에 둔다
  const overflow = items.length > 5 || links.length > 0;
  // 대시보드가 생긴 직원은 아래 메뉴에 채팅이 남도록 '내 보고'를 더보기로 보낸다
  const ordered = overflow && items.some((i) => i.id === 'home') ? [...items.filter((i) => i.id !== 'report'), ...items.filter((i) => i.id === 'report')] : items;
  const shown = overflow ? ordered.slice(0, 4) : ordered;
  const rest = overflow ? ordered.slice(4) : [];
  const restActive = rest.some((i) => i.id === view);
  const btn = 'relative flex flex-1 flex-col items-center gap-1 pb-2 pt-2.5 text-[11px] font-semibold';
  return (
    <>
      {more && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setMore(false)}>
          <div className="absolute inset-x-3 rounded-2xl border border-line bg-surface p-1.5 shadow-pop animate-pop-in"
            style={{ bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))' }} onClick={(e) => e.stopPropagation()}>
            {rest.map((it) => (
              <button key={it.id} onClick={() => { setMore(false); setView(it.id); }}
                className={cx('flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[14px] font-semibold', view === it.id ? 'bg-brand-soft text-brand-ink' : 'text-ink-2 hover:bg-sunken')}>
                {it.icon}{it.label}
              </button>
            ))}
            {links.map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => setMore(false)}
                className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[14px] font-semibold text-ink-2 hover:bg-sunken">
                <Link2 size={18} />{l.label}
              </a>
            ))}
          </div>
        </div>
      )}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface/95 backdrop-blur lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        {shown.map((it) => (
          <button key={it.id} onClick={() => { setMore(false); setView(it.id); }} className={cx(btn, view === it.id ? 'text-brand-ink' : 'text-ink-3')}>
            {view === it.id && <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-brand" />}
            {!!it.badge && <span className="absolute left-1/2 top-1 ml-1.5 rounded-full bg-danger px-1 text-[10px] font-bold leading-[15px] text-white">{it.badge > 99 ? '99+' : it.badge}</span>}
            {it.icon}{it.label}
          </button>
        ))}
        {overflow && (
          <button onClick={() => setMore((v) => !v)} className={cx(btn, restActive || more ? 'text-brand-ink' : 'text-ink-3')} aria-expanded={more}>
            {restActive && <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-brand" />}
            <MoreHorizontal size={18} />{restActive ? rest.find((i) => i.id === view)?.label : '더보기'}
          </button>
        )}
      </nav>
    </>
  );
}

export function Logo({ size, small }: { size?: number; small?: boolean }) {
  const s = size ?? (small ? 32 : 40);
  return (
    <span className="inline-block shrink-0" style={{ width: s, height: s }}>
      <img src={logoUrl} alt="사닥다리종합건설" className="logo-light h-full w-full object-contain" draggable={false} />
      <img src={logoDiscUrl} alt="" aria-hidden className="logo-dark h-full w-full object-contain" draggable={false} />
    </span>
  );
}

export function PageHeader({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[24px] font-bold tracking-[-0.025em]">{title}</h1>
        {children && <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

