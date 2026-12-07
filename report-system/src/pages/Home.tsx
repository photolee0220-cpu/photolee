import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronRight, ClipboardList, ListChecks, RotateCcw, Settings2, Star } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageHeader } from '../components/AppShell';
import { MemoPanel } from '../components/MemoPanel';
import { usePendingFeedback } from '../components/PendingFeedback';
import { dueInfo, isImminent } from '../components/SiteCard';
import { Badge, Button, Card, cx, Empty, IconButton, Spinner, Toggle } from '../components/ui';
import { canSeeAll, isWorkday, writesDaily, writesWeekly } from '../lib/access';
import { api } from '../lib/client';
import { activeDirectives, has, hasWritten, isCompleted, memberDirective, visibleSites } from '../lib/derive';
import { DAY_STATUS, DIRECTIVE_STATUS, isBuildStage, type CalendarEvent, type DailySnapshot, type DashboardPrefs, type DashCardId } from '../lib/types';
import { currentWeekId, dday, deadlineText, shiftDay, todayIso } from '../lib/week';
import { useStore } from '../state/store';
import { IssueBoard, ProgressChart } from './Dashboard';

/**
 * 직원 '내 대시보드' (주간보고를 쓰는 직원의 첫 화면)
 *  · 오늘 할 일(고정) + 공정률·준공 임박·이슈·이번 주 일정·내 메모
 *  · [화면 편집]으로 카드를 켜고 끄고 순서를 바꾼다. 설정은 사람별로 서버에 저장 (PC·휴대폰 같음)
 *  · 대표님 화면의 작성 현황·피드백 통계·회계는 넣지 않는다
 */

const CARDS: { id: DashCardId; label: string; desc: string }[] = [
  { id: 'progress', label: '공사 현장 공정률', desc: '★는 우리 부서가 보고한 현장' },
  { id: 'due', label: '준공 임박', desc: '90일 안에 준공 예정·예정일 지남' },
  { id: 'issues', label: '이슈별 현장', desc: '현장마다 붙은 이슈 태그' },
  { id: 'calendar', label: '이번 주 일정', desc: '캘린더에서 볼 수 있는 일정' },
  { id: 'memo', label: '내 메모·할 일', desc: '나만 보는 메모' },
];
/** 저장된 설정을 지금 있는 카드에 맞춘다 (새 카드는 뒤에 붙는다) */
function normalize(p: DashboardPrefs | null | undefined): DashboardPrefs {
  const ids = CARDS.map((c) => c.id);
  const order = (p?.order ?? []).filter((x) => ids.includes(x));
  return { order: [...new Set([...order, ...ids])], hidden: (p?.hidden ?? []).filter((x) => ids.includes(x)) };
}
const WIDE: DashCardId[] = ['progress', 'memo'];

export function HomePage() {
  const { snap, me, weekId, setWeekId, setView, toast } = useStore();
  const ok = !!snap && writesWeekly(me, snap.departments) && !canSeeAll(me);
  const [prefs, setPrefs] = useState<DashboardPrefs>(() => normalize(me.dashboard));
  const [editing, setEditing] = useState(false);

  // 대시보드는 언제나 이번 주 기준
  useEffect(() => { if (weekId !== currentWeekId()) setWeekId(currentWeekId()); }, [weekId, setWeekId]);
  // 주간보고를 쓰지 않는 사람(부서원·현장 직원)은 원래 첫 화면으로
  useEffect(() => { if (snap && !ok) setView(writesDaily(me) ? 'daily' : 'mine'); }, [snap, ok, me, setView]);
  useEffect(() => { const m = snap?.members.find((x) => x.id === me.id); if (m && m.dashboard !== undefined) setPrefs(normalize(m.dashboard)); }, [snap, me.id]);

  if (!snap || !ok) return <div className="flex justify-center py-20"><Spinner /></div>;
  const dept = snap.departments.find((d) => d.id === me.departmentId);

  const save = (next: DashboardPrefs | null) => {
    setPrefs(normalize(next));
    api.saveDashboard(next).catch((e) => toast(e instanceof Error ? e.message : '화면 설정을 저장하지 못했습니다.', 'error'));
  };
  const shown = prefs.order.filter((id) => !prefs.hidden.includes(id));

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title="내 대시보드" right={
        <Button size="sm" tone={editing ? 'primary' : 'secondary'} onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          {editing ? <><Check size={15} />편집 끝내기</> : <><Settings2 size={15} />화면 편집</>}
        </Button>
      }>
        {dept && <Badge tone="neutral" className="!py-1">{dept.name}</Badge>}
        <span className="text-[13px] text-ink-3">{me.name} {me.title}님의 오늘</span>
      </PageHeader>

      {editing && <Editor prefs={prefs} onChange={save} />}

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="lg:col-span-2"><TodoCard /></div>
        {shown.map((id) => (
          <div key={id} className={cx(WIDE.includes(id) && 'lg:col-span-2')}>
            {id === 'progress' && <ProgressCard />}
            {id === 'due' && <DueCard />}
            {id === 'issues' && <IssuesCard />}
            {id === 'calendar' && <WeekCalendarCard />}
            {id === 'memo' && <MemoPanel />}
          </div>
        ))}
      </div>
      {!shown.length && <p className="mt-6 text-center text-[13px] text-ink-3">켜 둔 카드가 없습니다. [화면 편집]에서 보고 싶은 카드를 켜 주세요.</p>}
    </div>
  );
}

/* ───────────── 화면 편집 ───────────── */

function Editor({ prefs, onChange }: { prefs: DashboardPrefs; onChange(p: DashboardPrefs | null): void }) {
  const move = (i: number, d: -1 | 1) => {
    const order = [...prefs.order];
    [order[i], order[i + d]] = [order[i + d], order[i]];
    onChange({ ...prefs, order });
  };
  const toggle = (id: DashCardId, on: boolean) => onChange({ ...prefs, hidden: on ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id] });
  return (
    <Card className="mb-5 border-brand/40 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold">화면 편집</h2>
        <span className="text-[12.5px] text-ink-3">켜고 끄거나 ↑↓로 순서를 바꾸면 바로 저장됩니다 (PC·휴대폰 같음)</span>
        <div className="flex-1" />
        <Button size="sm" tone="ghost" onClick={() => onChange(null)}><RotateCcw size={14} />기본으로</Button>
      </div>
      <ol className="divide-y divide-line rounded-xl border border-line">
        <li className="flex items-center gap-3 px-3 py-2.5 text-[14px]">
          <span className="min-w-0 flex-1"><b>오늘 할 일</b> <span className="text-[12.5px] text-ink-3">보고 작성·피드백·지시 (항상 맨 위)</span></span>
          <Badge tone="neutral">고정</Badge>
        </li>
        {prefs.order.map((id, i) => {
          const c = CARDS.find((x) => x.id === id)!;
          const on = !prefs.hidden.includes(id);
          return (
            <li key={id} className={cx('flex items-center gap-2 px-3 py-2', !on && 'bg-sunken/50')}>
              <span className="min-w-0 flex-1 text-[14px]"><b className={cx(!on && 'text-ink-3')}>{c.label}</b> <span className="text-[12.5px] text-ink-3">{c.desc}</span></span>
              <IconButton label={`${c.label} 위로`} onClick={() => move(i, -1)} disabled={i === 0} className="disabled:opacity-30"><ArrowUp size={16} /></IconButton>
              <IconButton label={`${c.label} 아래로`} onClick={() => move(i, 1)} disabled={i === prefs.order.length - 1} className="disabled:opacity-30"><ArrowDown size={16} /></IconButton>
              <Toggle checked={on} onChange={(v) => toggle(id, v)} label={<span className="sr-only">{c.label} 보이기</span>} />
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/* ───────────── 카드 ───────────── */

function CardHead({ icon, title, sub, onMore, more = '자세히' }: { icon: ReactNode; title: string; sub?: ReactNode; onMore?(): void; more?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-brand">{icon}</span>
      <h2 className="text-[15.5px] font-bold">{title}</h2>
      {sub && <span className="text-[12.5px] text-ink-3">{sub}</span>}
      {onMore && <button type="button" onClick={onMore} className="ml-auto inline-flex items-center text-[12.5px] font-semibold text-brand-ink hover:underline">{more}<ChevronRight size={14} /></button>}
    </div>
  );
}

/** 오늘 할 일: 일일보고·주간보고·확인할 피드백·나에게 온 지시 */
function TodoCard() {
  const { snap, me, weekId, setView } = useStore();
  const today = todayIso();
  const [daily, setDaily] = useState<DailySnapshot | null>(null);
  const [dailyPending, setDailyPending] = useState(0);
  const { list: weeklyPending } = usePendingFeedback();
  useEffect(() => {
    const load = () => {
      api.daily.load(today).then(setDaily).catch(() => undefined);
      api.daily.pending().then((x) => setDailyPending(x.length)).catch(() => undefined);
    };
    load();
    return api.subscribe(load);
  }, [today]);
  if (!snap) return null;
  const dept = snap.departments.find((d) => d.id === me.departmentId);
  const mineDaily = writesDaily(me);
  const wroteDaily = !!daily && (daily.reports.some((r) => r.authorId === me.id && has(r.content)) || daily.photos.some((p) => p.authorId === me.id));
  const status = daily?.statuses.find((s) => s.memberId === me.id && s.kind !== 'half');
  const wroteWeekly = hasWritten(snap, me.id);
  const dl = deadlineText(weekId);
  const myDirective = memberDirective(snap.directives, me.id);
  const siteDirectives = dept?.writesSites ? activeDirectives(snap.directives).filter((d) => d.targetKind === 'site' && d.status !== 'done').length : 0;
  const feedback = weeklyPending.length + dailyPending;

  const dailyDone = !mineDaily || wroteDaily || !!status || !isWorkday(today);
  return (
    <Card className="p-4 sm:p-5">
      <CardHead icon={<Check size={18} />} title="오늘 할 일" />
      {mineDaily && !dailyDone && (
        <button type="button" onClick={() => setView('daily')}
          className="mb-3 flex w-full items-center gap-3 rounded-xl bg-brand px-4 py-3.5 text-left text-on-brand shadow-card transition-opacity hover:opacity-95">
          <ClipboardList size={22} className="shrink-0" />
          <span className="min-w-0 flex-1"><b className="block text-[16px]">오늘 일일보고 쓰기</b><span className="text-[12.5px] opacity-90">그날 안에 씁니다 · 오후 6시에 안 쓴 사람에게 알림이 갑니다</span></span>
          <ChevronRight size={20} />
        </button>
      )}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <TodoTile label="일일보고" onClick={() => setView('daily')}
          value={!mineDaily ? '작성 대상 아님' : status ? DAY_STATUS.find((x) => x.id === status.kind)?.label ?? '근무 상태' : !isWorkday(today) ? '쓰는 날 아님' : wroteDaily ? '오늘 작성 완료' : daily ? '아직 안 씀' : '확인 중'}
          tone={!mineDaily || status || !isWorkday(today) ? 'neutral' : wroteDaily ? 'ok' : 'warn'} />
        <TodoTile label="이번 주 주간보고" onClick={() => setView('mine')} value={wroteWeekly ? '작성함' : '아직 안 씀'} sub={dl.text}
          tone={wroteWeekly ? 'ok' : dl.tone === 'soon' || dl.tone === 'over' ? 'danger' : 'warn'} />
        <TodoTile label="확인할 피드백" onClick={() => setView(weeklyPending.length || !dailyPending ? 'mine' : 'daily')}
          value={feedback ? `${feedback}건` : '없음'} sub={feedback ? `주간 ${weeklyPending.length} · 일일 ${dailyPending}` : undefined} tone={feedback ? 'warn' : 'ok'} />
        <TodoTile label="나에게 온 지시" onClick={() => setView('directives')}
          value={has(myDirective?.content) ? DIRECTIVE_STATUS.find((s) => s.id === myDirective!.status)?.label ?? '있음' : siteDirectives ? `현장 지시 ${siteDirectives}건` : '없음'}
          sub={has(myDirective?.content) && siteDirectives ? `현장 지시 ${siteDirectives}건` : undefined}
          tone={has(myDirective?.content) ? (myDirective!.status === 'done' ? 'ok' : 'warn') : siteDirectives ? 'warn' : 'neutral'} />
      </div>
    </Card>
  );
}

function TodoTile({ label, value, sub, tone, onClick }: { label: string; value: string; sub?: string; tone: 'ok' | 'warn' | 'danger' | 'neutral'; onClick(): void }) {
  const color = { ok: 'text-ok', warn: 'text-warn', danger: 'text-danger', neutral: 'text-ink-2' }[tone];
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-sunken/60">
      <span className="block text-[12px] font-semibold text-ink-3">{label}</span>
      <span className={cx('mt-0.5 block text-[15px] font-bold', color)}>{value}</span>
      {sub && <span className="block truncate text-[11.5px] text-ink-3">{sub}</span>}
    </button>
  );
}

/** 우리 부서가 이번 주·지난주 보고한 현장 */
function useMySites(): Set<string> {
  const { snap, me } = useStore();
  return useMemo(() => {
    const out = new Set<string>();
    if (!snap || !me.departmentId) return out;
    snap.siteStatus.filter((x) => x.departmentId === me.departmentId).forEach((x) => out.add(x.siteId));
    // 방금 쓴 현장 칸도 바로 반영 (siteStatus는 주차를 다시 읽을 때 채워진다)
    [...snap.entries, ...snap.prevEntries].filter((e) => e.kind === 'site' && e.departmentId === me.departmentId && e.siteId && has(e.content)).forEach((e) => out.add(e.siteId!));
    if (me.homeSiteId) out.add(me.homeSiteId);
    return out;
  }, [snap, me.departmentId, me.homeSiteId]);
}

function ProgressCard() {
  const { snap, openDrawer } = useStore();
  const mine = useMySites();
  const sites = useMemo(() => (snap ? visibleSites(snap).filter((s) => isBuildStage(s.stage)) : []), [snap]);
  const active = sites.filter((s) => !isCompleted(s) && s.progress != null);
  const avg = active.length ? Math.round(active.reduce((n, s) => n + s.progress!, 0) / active.length) : null;
  return (
    <Card className="p-4 sm:p-5">
      <CardHead icon={<Star size={18} />} title="공사 현장 공정률"
        sub={<>{avg != null && <>공사 중 평균 <b className="text-ink-2">{avg}%</b> · </>}<Star size={11} className="inline fill-brand text-brand" /> 우리 부서 현장 · 막대를 누르면 현장 상세</>} />
      <ProgressChart sites={sites} mark={mine} onOpen={(id) => openDrawer({ type: 'site', id })} />
    </Card>
  );
}

function DueCard() {
  const { snap, openDrawer } = useStore();
  const mine = useMySites();
  if (!snap) return null;
  const sites = visibleSites(snap).filter((s) => isBuildStage(s.stage) && !isCompleted(s));
  const overdue = sites.filter((s) => (dday(s.dueDate) ?? 0) < 0);
  const soon = sites.filter((s) => isImminent(s) && !overdue.includes(s)).sort((a, b) => (dday(a.dueDate) ?? 0) - (dday(b.dueDate) ?? 0));
  const rows = [...overdue, ...soon];
  return (
    <Card className="h-full p-4 sm:p-5">
      <CardHead icon={<CalendarDays size={18} />} title="준공 임박" sub="90일 안 · 예정일 지남" />
      {!rows.length ? <Empty title="임박한 준공이 없습니다" /> : (
        <ul className="divide-y divide-line">
          {rows.map((s) => {
            const d = dueInfo(s);
            const late = overdue.includes(s);
            return (
              <li key={s.id}>
                <button type="button" onClick={() => openDrawer({ type: 'site', id: s.id })} className="flex w-full items-center gap-2 py-2 text-left hover:bg-sunken/50">
                  {mine.has(s.id) && <Star size={12} className="shrink-0 fill-brand text-brand" aria-label="우리 부서 현장" />}
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{s.name}</span>
                  {s.progress != null && <span className="text-[12px] tabular text-ink-3">공정 {s.progress}%</span>}
                  <span className={cx('shrink-0 text-[12.5px] font-bold tabular', late ? 'text-danger' : 'text-warn')}>{late ? '예정일 지남' : d.label.split('· ')[1] ?? d.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function IssuesCard() {
  const { snap, openDrawer } = useStore();
  if (!snap) return null;
  return (
    <Card className="h-full p-4 sm:p-5">
      <CardHead icon={<ListChecks size={18} />} title="이슈별 현장" />
      <IssueBoard sites={visibleSites(snap)} onOpen={(id) => openDrawer({ type: 'site', id })} />
    </Card>
  );
}

function WeekCalendarCard() {
  const { snap, setView } = useStore();
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const monday = currentWeekId();
  const sunday = shiftDay(monday, 6);
  useEffect(() => {
    const load = () => api.calendar.list(monday, sunday).then(setEvents).catch(() => setEvents([]));
    void load();
    return api.subscribe(() => void load());
  }, [monday, sunday]);
  const today = todayIso();
  const sorted = (events ?? []).slice().sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.time || '99').localeCompare(b.time || '99'));
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  const label = (iso: string) => { const d = new Date(`${iso}T00:00:00`); return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; };
  return (
    <Card className="h-full p-4 sm:p-5">
      <CardHead icon={<CalendarDays size={18} />} title="이번 주 일정" onMore={() => setView('calendar')} more="캘린더" />
      {!events ? <div className="flex justify-center py-6"><Spinner /></div> : !sorted.length ? <Empty title="이번 주 일정이 없습니다" /> : (
        <ul className="space-y-1.5">
          {sorted.slice(0, 8).map((e) => {
            const site = e.siteId ? snap?.sites.find((s) => s.id === e.siteId)?.name : null;
            const now = e.startDate <= today && today <= e.endDate;
            return (
              <li key={e.id} className={cx('flex items-baseline gap-2.5 rounded-lg px-2 py-1.5', now && 'bg-brand-soft/60')}>
                <span className={cx('w-[64px] shrink-0 text-[12.5px] font-semibold tabular', now ? 'text-brand-ink' : 'text-ink-3')}>{label(e.startDate)}</span>
                <span className="min-w-0 flex-1 text-[13.5px]">
                  <span className="font-semibold">{e.title}</span>
                  <span className="ml-1.5 text-[12px] text-ink-3">{[e.time, site, e.endDate !== e.startDate ? `~${label(e.endDate)}` : ''].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            );
          })}
          {sorted.length > 8 && <li className="px-2 text-[12px] text-ink-3">외 {sorted.length - 8}건은 캘린더에서</li>}
        </ul>
      )}
    </Card>
  );
}

