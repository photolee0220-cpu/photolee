import { AlertTriangle, BookOpenCheck, Check, CheckCircle2, ChevronRight, CircleDot, Inbox, Lock, Plus, Printer, RefreshCw, Repeat2, Search, Share2, Sparkles, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Avatar, Badge, Button, Card, cx, Empty, Field, Input, Modal, Progress, Segmented, Select, Sheet, Spinner, Toggle } from '../components/ui';
import { writesDaily, writesWeekly } from '../lib/access';
import { api } from '../lib/client';
import { memberOrder } from '../lib/derive';
import {
  EVENT_LABEL, ISSUE_CATEGORIES, NOTE_KIND, categoryLabel, daysBetween, repeats,
  type Activity, type Issue, type IssueCandidate, type IssueCategory, type IssueEvent, type IssueScan, type MemberNote, type NoteKind,
} from '../lib/issueTypes';
import type { Member, Snapshot } from '../lib/types';
import { parseIsoDate, shiftDay, todayIso } from '../lib/week';
import { isOwner } from '../lib/workmapTypes';
import { useStore } from '../state/store';

/** 이슈 기록장: AI가 보고에서 찾은 이슈 후보 → 관리자 확인 → 기록장 / 사람별 기록 (인사평가 참고). 찐관리자(admin)만 */

type Tab = 'inbox' | 'log' | 'people';

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const textareaCls = 'w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-[14px] leading-[1.6] focus:border-brand focus:outline-none';
const kindTone = (k: IssueEvent['kind']) => (k === 'open' ? 'warn' : k === 'resolve' ? 'ok' : k === 'note' ? 'neutral' : 'brand') as 'warn' | 'ok' | 'neutral' | 'brand';
const catTone = (c: IssueCategory) => (c === 'safety' || c === 'complaint' ? 'danger' : c === 'cost' || c === 'client' ? 'warn' : 'neutral') as 'danger' | 'warn' | 'neutral';

function useNames(snap: Snapshot | null) {
  return useMemo(() => {
    const m = new Map((snap?.members ?? []).map((x) => [x.id, x]));
    const s = new Map((snap?.sites ?? []).map((x) => [x.id, x.name]));
    const d = new Map((snap?.departments ?? []).map((x) => [x.id, x.name]));
    return {
      member: (id: string | null | undefined) => (id ? m.get(id) : undefined),
      who: (id: string | null | undefined) => { const x = id ? m.get(id) : undefined; return x ? `${x.name} ${x.title}`.trim() : ''; },
      site: (id: string | null | undefined) => (id ? s.get(id) ?? '' : ''),
      dept: (id: string | null | undefined) => (id ? d.get(id) ?? '' : ''),
    };
  }, [snap]);
}
type Names = ReturnType<typeof useNames>;

/** 근거 보고 한 줄: 10/23 일일보고 · 공무 · 홍길동 이사 */
function sourceLabel(e: IssueEvent, n: Names): string {
  if (!e.source) return '관리자 메모';
  const s = e.source;
  return [`${md(s.date)} ${s.kind === 'daily' ? '일일보고' : '주간보고'}`, n.dept(s.departmentId), n.who(s.memberId)].filter(Boolean).join(' · ');
}

export function IssuesPage() {
  const { me, snap, toast } = useStore();
  const [tab, setTab] = useState<Tab>('inbox');
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [cands, setCands] = useState<IssueCandidate[]>([]);
  const [scans, setScans] = useState<IssueScan[]>([]);
  const [notes, setNotes] = useState<MemberNote[]>([]);
  const [until, setUntil] = useState<string | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const running = scans.find((s) => s.status === 'running') ?? null;

  const reload = useCallback(async () => {
    const [i, c, s, n, u] = await Promise.all([api.issues.list(), api.issues.candidates(), api.issues.scans(), api.issues.notes(), api.issues.scannedUntil()]);
    setIssues(i); setCands(c); setScans(s); setNotes(n); setUntil(u);
  }, []);

  useEffect(() => {
    if (!isOwner(me)) return;
    reload().catch((e) => { setIssues([]); toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error'); });
    api.issues.firstReportDate().then(setFirst).catch(() => undefined);
  }, [me, toast, reload]);

  // 읽는 중이면 자주 확인 (끝나면 후보가 바로 나타난다)
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      api.issues.scans().then(async (s) => {
        setScans(s);
        const r = s.find((x) => x.id === running.id);
        if (r && (r.done !== running.done || r.status !== 'running')) {
          setCands(await api.issues.candidates());
          setUntil(await api.issues.scannedUntil());
          if (r.status === 'done') toast(`보고 읽기를 마쳤습니다. 새 후보 ${r.found}건`);
          if (r.status === 'error') toast(r.error ?? '보고를 읽다가 멈췄습니다.', 'error');
        }
      }).catch(() => undefined);
    }, api.mode === 'demo' ? 1000 : 6000);
    return () => clearInterval(t);
  }, [running, toast]);

  if (!isOwner(me)) return <Empty title="관리자(admin) 계정만 볼 수 있는 화면입니다" icon={<Lock size={22} />} />;
  if (!issues || !snap) return <div className="flex justify-center py-20"><Spinner /></div>;

  const startScan = async (from: string, to: string) => {
    try {
      await api.issues.scan(from, to);
      setScans(await api.issues.scans());
      toast('AI가 보고를 읽기 시작했습니다. 이 화면을 닫아도 계속 읽습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '시작하지 못했습니다.', 'error'); }
  };
  const upsert = (i: Issue) => setIssues((cur) => [i, ...(cur ?? []).filter((x) => x.id !== i.id)]);
  const openCount = issues.filter((i) => i.status === 'open').length;

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title="이슈 기록" right={
        <Segmented<Tab> value={tab} onChange={setTab} options={[
          { id: 'inbox', label: <span className="inline-flex items-center gap-1">확인 대기{cands.length > 0 && <span className="rounded-full bg-brand px-1.5 text-[11px] text-on-brand">{cands.length}</span>}</span> },
          { id: 'log', label: `이슈 기록장 ${issues.length}` },
          { id: 'people', label: '사람별 기록' },
        ]} />
      }>
        <span className="flex items-center gap-1.5 text-[13px] text-ink-3"><Lock size={13} />관리자(admin) 계정만 보는 화면 · AI가 보고에서 이슈를 찾으면, 확인한 것만 기록장에 남습니다</span>
      </PageHeader>
      {api.mode === 'demo' && <p className="-mt-4 mb-4 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-ink-3">체험판은 견본 이슈를 보여 줍니다. 실제 사이트에서는 AI가 매일 밤 전날 일일·주간보고를 읽고 후보를 만듭니다.</p>}

      {tab === 'inbox' && (
        <InboxView cands={cands} issues={issues} until={until} first={first} running={running} lastError={scans.find((s) => s.status === 'error')?.error ?? null}
          onScan={(f, t) => void startScan(f, t)}
          onAccepted={(c, i) => { setCands((cur) => cur.filter((x) => x.id !== c.id)); upsert(i); }}
          onDismissed={(id) => setCands((cur) => cur.filter((x) => x.id !== id))} />
      )}
      {tab === 'log' && <LogView issues={issues} openCount={openCount} onSaved={upsert} onRemoved={(id) => setIssues((cur) => (cur ?? []).filter((x) => x.id !== id))} />}
      {tab === 'people' && <PeopleView issues={issues} notes={notes} onNotes={setNotes} />}
    </div>
  );
}

/* ───────────── 확인 대기 ───────────── */

function InboxView({ cands, issues, until, first, running, lastError, onScan, onAccepted, onDismissed }: {
  cands: IssueCandidate[]; issues: Issue[]; until: string | null; first: string | null; running: IssueScan | null; lastError: string | null;
  onScan(from: string, to: string): void; onAccepted(c: IssueCandidate, i: Issue): void; onDismissed(id: string): void;
}) {
  const yesterday = shiftDay(todayIso(), -1);
  const [range, setRange] = useState(false);
  const [from, setFrom] = useState(until ? shiftDay(until, 1) : first ?? shiftDay(yesterday, -30));
  const [to, setTo] = useState(yesterday);
  const fresh = cands.filter((c) => !c.targetIssueId);
  const updates = cands.filter((c) => c.targetIssueId);

  return (
    <div className="space-y-4">
      <Card className="p-4">
        {running ? (
          <div className="flex items-start gap-3">
            <Spinner className="mt-1" />
            <div className="min-w-0 flex-1">
              <p className="font-bold text-brand-ink">AI가 {md(running.from)} ~ {md(running.to)} 보고를 읽는 중 · {running.done}/{running.total}주</p>
              <Progress value={(running.done / Math.max(1, running.total)) * 100} className="mt-2" />
              <p className="mt-1.5 text-[12.5px] text-ink-3">한 주씩 나눠 읽습니다. 이 화면을 닫아도 계속 읽고, 찾은 후보는 아래에 바로 나타납니다.</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Sparkles size={18} className="shrink-0 text-brand" />
            <div className="min-w-0 flex-1 text-[13.5px]">
              {until ? <p><b>{md(until)}</b>까지 보고를 읽었습니다. 매일 밤 전날 보고를 자동으로 읽습니다.</p>
                : <p><b>아직 읽은 보고가 없습니다.</b> 처음 한 번 지난 보고 전체를 읽으면, 그 뒤로는 매일 밤 자동으로 읽습니다.</p>}
              <p className="text-[12.5px] text-ink-3">사람 이름은 AI에 보내지 않습니다 (부서·현장만). 한 주 읽는 데 보통 100원 안팎이 듭니다.</p>
            </div>
            {!until && first && <Button tone="primary" onClick={() => onScan(first, yesterday)}><Sparkles size={15} />지난 보고 전체 읽기</Button>}
            <Button onClick={() => setRange((v) => !v)}><RefreshCw size={15} />기간 정해 읽기</Button>
          </div>
        )}
        {range && !running && (
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <Field label="시작"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="!w-[160px]" /></Field>
            <Field label="끝"><Input type="date" value={to} min={from} max={yesterday} onChange={(e) => setTo(e.target.value)} className="!w-[160px]" /></Field>
            <Button tone="primary" disabled={!from || !to || from > to} onClick={() => { onScan(from, to); setRange(false); }}>읽기 시작</Button>
            <p className="w-full text-[12px] text-ink-3">이미 읽은 날은 건너뜁니다. 오늘 보고는 고칠 수 있는 날이라 내일 밤에 읽습니다.</p>
          </div>
        )}
        {lastError && !running && <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">지난번 읽기가 멈췄습니다: {lastError}</p>}
      </Card>

      {!cands.length ? (
        <Empty title="확인할 후보가 없습니다" icon={<Inbox size={22} />}>AI가 새 이슈를 찾으면 여기에 나타납니다. 확인한 것만 기록장에 남습니다.</Empty>
      ) : (
        <>
          <p className="text-[13px] text-ink-3">AI가 찾은 후보 {cands.length}건 — 내용을 확인하고 고칠 곳은 고친 뒤 <b>기록장에 넣기</b>를 누르세요. 이슈가 아니면 <b>무시</b>.</p>
          {updates.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[15px] font-bold">기존 이슈에 이어지는 내용 {updates.length}건</h2>
              {updates.map((c) => <CandidateCard key={c.id} c={c} target={issues.find((i) => i.id === c.targetIssueId) ?? null} onAccepted={onAccepted} onDismissed={onDismissed} />)}
            </section>
          )}
          {fresh.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[15px] font-bold">새 이슈 후보 {fresh.length}건</h2>
              {fresh.map((c) => <CandidateCard key={c.id} c={c} target={null} onAccepted={onAccepted} onDismissed={onDismissed} />)}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function CandidateCard({ c, target, onAccepted, onDismissed }: { c: IssueCandidate; target: Issue | null; onAccepted(c: IssueCandidate, i: Issue): void; onDismissed(id: string): void }) {
  const { snap, toast } = useStore();
  const n = useNames(snap);
  const [d, setD] = useState(c);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const evs = d.events.filter((e) => !skip.has(e.id));
  const resolves = evs.some((e) => e.kind === 'resolve');
  const accept = async () => {
    if (!evs.length) { toast('넣을 내용을 하나 이상 남겨 주세요.', 'error'); return; }
    if (resolves && !d.resolution.trim()) { toast('해결된 이슈입니다. 어떻게 해결했는지 적어 주세요.', 'error'); return; }
    setBusy(true);
    try { const i = await api.issues.accept({ ...d, events: evs }); onAccepted(c, i); toast(target ? '이슈에 덧붙였습니다.' : '기록장에 넣었습니다.'); }
    catch (e) { toast(e instanceof Error ? e.message : '넣지 못했습니다.', 'error'); setBusy(false); }
  };
  const dismiss = async () => {
    setBusy(true);
    try { await api.issues.dismiss(c.id); onDismissed(c.id); } catch (e) { toast(e instanceof Error ? e.message : '처리하지 못했습니다.', 'error'); setBusy(false); }
  };
  const sites = (snap?.sites ?? []).filter((s) => !s.archived || s.id === d.siteId);

  return (
    <Card className="p-4">
      {target ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Badge tone="brand"><Repeat2 size={12} />이어지는 내용</Badge>
          <span className="font-bold">{target.title}</span>
          <span className="text-[12.5px] text-ink-3">{n.site(target.siteId)} · {categoryLabel(target.category)} · {target.status === 'open' ? '진행 중' : '해결됨'}</span>
        </div>
      ) : (
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_150px_200px]">
          <Input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="이슈 제목" className="font-bold" />
          <Select value={d.category} onChange={(e) => setD({ ...d, category: e.target.value as IssueCategory })}>
            {ISSUE_CATEGORIES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </Select>
          <Select value={d.siteId ?? ''} onChange={(e) => setD({ ...d, siteId: e.target.value || null })}>
            <option value="">현장 없음</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
      )}
      <ol className="space-y-2">
        {d.events.map((e) => {
          const off = skip.has(e.id);
          return (
            <li key={e.id} className={cx('flex gap-2.5 rounded-lg px-2 py-1.5', off ? 'opacity-40' : 'bg-sunken/60')}>
              <button type="button" aria-label={off ? '다시 넣기' : '빼기'} title={off ? '다시 넣기' : '이 내용은 빼기'}
                onClick={() => setSkip((s) => { const x = new Set(s); if (x.has(e.id)) x.delete(e.id); else x.add(e.id); return x; })}
                className={cx('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border', off ? 'border-line-strong' : 'border-brand bg-brand text-on-brand')}>
                {!off && <Check size={13} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px]"><Badge tone={kindTone(e.kind)} className="mr-1.5">{EVENT_LABEL[e.kind]}</Badge><b>{md(e.date)}</b> {e.text}</p>
                {e.quote && <p className="mt-0.5 border-l-2 border-line-strong pl-2 text-[12.5px] text-ink-2">“{e.quote}”</p>}
                <p className="mt-0.5 text-[11.5px] text-ink-3">{sourceLabel(e, n)}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {(resolves || d.resolution) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Field label="어떻게 해결했나"><textarea rows={2} value={d.resolution} onChange={(e) => setD({ ...d, resolution: e.target.value })} className={textareaCls} placeholder="보고에 근거해 1~2문장" /></Field>
          <Field label="다음에 참고할 점 (선택)"><textarea rows={2} value={d.lesson} onChange={(e) => setD({ ...d, lesson: e.target.value })} className={textareaCls} placeholder="예: 착공 전 주민 안내문 배포" /></Field>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
          담당 {d.memberIds.map((id) => n.member(id)).filter(Boolean).map((m) => (
            <span key={m!.id} className="inline-flex items-center gap-1 rounded-full bg-sunken py-0.5 pl-0.5 pr-1.5 text-ink-2"><Avatar id={m!.id} name={m!.name} size={18} />{m!.name}
              <button type="button" aria-label="담당에서 빼기" onClick={() => setD({ ...d, memberIds: d.memberIds.filter((x) => x !== m!.id) })}><X size={11} /></button></span>
          ))}
          <MemberAdd exclude={d.memberIds} onAdd={(id) => setD({ ...d, memberIds: [...d.memberIds, id] })} />
        </span>
        <Button disabled={busy} onClick={() => void dismiss()}>무시</Button>
        <Button tone="primary" disabled={busy} onClick={() => void accept()}><Check size={15} />{target ? '이슈에 덧붙이기' : '기록장에 넣기'}</Button>
      </div>
    </Card>
  );
}

function MemberAdd({ exclude, onAdd }: { exclude: string[]; onAdd(id: string): void }) {
  const { snap } = useStore();
  const list = (snap?.members ?? []).filter((m) => m.active && m.departmentId && !exclude.includes(m.id)).sort(memberOrder(snap?.departments ?? []));
  return (
    <select value="" onChange={(e) => e.target.value && onAdd(e.target.value)} aria-label="담당 추가"
      className="h-7 rounded-full border border-dashed border-line-strong bg-transparent px-2 text-[12px] text-ink-3 hover:border-brand">
      <option value="">+ 담당</option>
      {list.map((m) => <option key={m.id} value={m.id}>{m.name} {m.title}</option>)}
    </select>
  );
}

/* ───────────── 이슈 기록장 ───────────── */

type StatusFilter = 'open' | 'done' | 'all';

function LogView({ issues, openCount, onSaved, onRemoved }: { issues: Issue[]; openCount: number; onSaved(i: Issue): void; onRemoved(id: string): void }) {
  const { snap } = useStore();
  const n = useNames(snap);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [site, setSite] = useState('');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Issue | null>(null);
  const done = issues.filter((i) => i.status === 'done' && i.closedOn);
  const avg = done.length ? Math.round(done.reduce((s, i) => s + daysBetween(i.openedOn, i.closedOn!), 0) / done.length) : null;
  const usedSites = [...new Set(issues.map((i) => i.siteId).filter(Boolean))] as string[];
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = issues.filter((i) => (status === 'all' || i.status === status) && (!site || i.siteId === site) && (!cat || i.category === cat)
    && words.every((w) => [i.title, i.resolution, i.lesson, n.site(i.siteId), ...i.events.map((e) => `${e.text} ${e.quote}`)].join(' ').toLowerCase().includes(w)));
  const blank = (): Issue => ({ id: '', title: '', category: 'etc', siteId: null, departmentId: null, memberIds: [], status: 'open', openedOn: todayIso(), closedOn: null,
    resolution: '', lesson: '', shared: false, sharedAt: null, events: [], createdAt: '', updatedAt: '' });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="진행 중" value={`${openCount}건`} icon={<CircleDot size={16} />} />
        <Stat label="해결" value={`${done.length}건`} icon={<CheckCircle2 size={16} />} />
        <Stat label="평균 해결 기간" value={avg == null ? '–' : `${avg}일`} icon={<RefreshCw size={16} />} />
        <Stat label="대표님께 공유" value={`${issues.filter((i) => i.shared).length}건`} icon={<Share2 size={16} />} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<StatusFilter> value={status} onChange={setStatus} options={[{ id: 'all', label: '전체' }, { id: 'open', label: '진행 중' }, { id: 'done', label: '해결' }]} />
        <Select value={site} onChange={(e) => setSite(e.target.value)} className="!h-9 !w-auto text-[13px]">
          <option value="">모든 현장</option>
          {usedSites.map((id) => <option key={id} value={id}>{n.site(id)}</option>)}
        </Select>
        <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!h-9 !w-auto text-[13px]">
          <option value="">모든 종류</option>
          {ISSUE_CATEGORIES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </Select>
        <div className="relative min-w-[180px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색 · 예: 민원 해결, 레미콘" className="!h-9 pl-9 text-[13px]" />
        </div>
        <Button onClick={() => setOpen(blank())}><Plus size={15} />직접 등록</Button>
      </div>
      {!shown.length ? <Empty title={issues.length ? '조건에 맞는 이슈가 없습니다' : '아직 기록된 이슈가 없습니다'} icon={<BookOpenCheck size={22} />} /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((i) => <IssueCard key={i.id} i={i} all={issues} n={n} onOpen={() => setOpen(i)} />)}
        </div>
      )}
      {open && <IssueSheet issue={open} all={issues} onClose={() => setOpen(null)} onSaved={(i) => { onSaved(i); setOpen(i); }} onRemoved={(id) => { onRemoved(id); setOpen(null); }} />}
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <Card className="flex items-center gap-3 px-4 py-3">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand-ink">{icon}</span>
      <div><p className="text-[12px] text-ink-3">{label}</p><p className="text-[18px] font-bold leading-tight">{value}</p></div>
    </Card>
  );
}

function IssueCard({ i, all, n, onOpen }: { i: Issue; all: Issue[]; n: Names; onOpen(): void }) {
  const last = i.events[i.events.length - 1];
  const rep = repeats(all, i);
  return (
    <Card onClick={onOpen} className="flex flex-col p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={catTone(i.category)}>{categoryLabel(i.category)}</Badge>
        {i.siteId && <span className="text-[12.5px] font-semibold text-ink-2">{n.site(i.siteId)}</span>}
        {rep >= 2 && <Badge tone="danger"><AlertTriangle size={11} />60일 안 {rep}번째</Badge>}
        <span className="ml-auto flex items-center gap-1.5">
          {i.shared && <Badge tone="note"><Share2 size={11} />공유</Badge>}
          {i.status === 'open' ? <Badge tone="warn">진행 중</Badge> : <Badge tone="ok">해결 · {daysBetween(i.openedOn, i.closedOn ?? i.openedOn)}일</Badge>}
        </span>
      </div>
      <p className="mt-2 font-bold">{i.title}</p>
      <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">{i.status === 'done' && i.resolution ? `해결: ${i.resolution}` : last ? `${md(last.date)} ${last.text}` : ''}</p>
      <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-3">
        <span className="flex -space-x-1.5">{i.memberIds.slice(0, 4).map((id) => { const m = n.member(id); return m ? <Avatar key={id} id={id} name={m.name} size={22} /> : null; })}</span>
        <span>{md(i.openedOn)} 발생{i.closedOn ? ` → ${md(i.closedOn)} 해결` : ''} · 기록 {i.events.length}건</span>
        <ChevronRight size={15} className="ml-auto" />
      </div>
    </Card>
  );
}

function IssueSheet({ issue, all, onClose, onSaved, onRemoved }: { issue: Issue; all: Issue[]; onClose(): void; onSaved(i: Issue): void; onRemoved(id: string): void }) {
  const { snap, toast } = useStore();
  const n = useNames(snap);
  const [d, setD] = useState(issue);
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = !issue.id;
  const dirty = JSON.stringify(d) !== JSON.stringify(issue);
  const save = async (next: Issue = d, msg = '저장했습니다.') => {
    setBusy(true);
    try { const r = await api.issues.save(next); onSaved(r); setD(r); toast(msg); } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    setBusy(false);
  };
  const addMemo = () => {
    if (!memo.trim()) return;
    setD({ ...d, events: [...d.events, { id: `note_${Date.now().toString(36)}`, date: todayIso(), kind: 'note', text: memo.trim(), quote: '', source: null }] });
    setMemo('');
  };
  const remove = async () => {
    if (!confirm('이 이슈를 기록장에서 지울까요? 되돌릴 수 없습니다.')) return;
    try { await api.issues.remove(issue.id); onRemoved(issue.id); toast('지웠습니다.'); } catch (e) { toast(e instanceof Error ? e.message : '지우지 못했습니다.', 'error'); }
  };
  const rep = isNew ? 0 : repeats(all, issue);
  const sites = (snap?.sites ?? []).filter((s) => !s.archived || s.id === d.siteId);

  return (
    <Sheet open onClose={onClose} width={720} title={isNew ? '이슈 직접 등록' : d.title || '이슈'}
      subtitle={isNew ? '보고에 없던 일도 직접 남길 수 있습니다' : `${n.site(d.siteId) || '현장 없음'} · ${categoryLabel(d.category)} · ${md(d.openedOn)} 발생${d.closedOn ? ` → ${md(d.closedOn)} 해결 (${daysBetween(d.openedOn, d.closedOn)}일)` : ''}`}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          {!isNew && <Button tone="ghost" onClick={() => void remove()}><Trash2 size={15} />지우기</Button>}
          <span className="flex-1" />
          {!isNew && (d.status === 'open'
            ? <Button disabled={busy} onClick={() => { if (!d.resolution.trim()) { toast('아래 "어떻게 해결했나"를 먼저 적어 주세요.', 'error'); return; } void save({ ...d, status: 'done', closedOn: todayIso() }, '해결로 닫았습니다.'); }}><CheckCircle2 size={15} />해결로 닫기</Button>
            : <Button disabled={busy} onClick={() => void save({ ...d, status: 'open', closedOn: null }, '다시 진행 중으로 바꿨습니다.')}>다시 열기</Button>)}
          <Button tone="primary" disabled={busy || (!dirty && !isNew)} onClick={() => void save()}>{isNew ? '등록' : '저장'}</Button>
        </div>
      }>
      <div className="space-y-5">
        {rep >= 2 && <p className="flex items-center gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger"><AlertTriangle size={15} />같은 현장에서 같은 종류 이슈가 60일 안에 {rep}번 나왔습니다. 근본 원인을 확인해 보세요.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="제목"><Input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field></div>
          <Field label="종류">
            <Select value={d.category} onChange={(e) => setD({ ...d, category: e.target.value as IssueCategory })}>{ISSUE_CATEGORIES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select>
          </Field>
          <Field label="현장">
            <Select value={d.siteId ?? ''} onChange={(e) => setD({ ...d, siteId: e.target.value || null })}>
              <option value="">현장 없음</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          {isNew && <Field label="발생일"><Input type="date" value={d.openedOn} max={todayIso()} onChange={(e) => setD({ ...d, openedOn: e.target.value })} /></Field>}
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">담당</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {d.memberIds.map((id) => n.member(id)).filter(Boolean).map((m) => (
                <span key={m!.id} className="inline-flex items-center gap-1 rounded-full bg-sunken py-0.5 pl-0.5 pr-2 text-[13px]"><Avatar id={m!.id} name={m!.name} size={20} />{m!.name} {m!.title}
                  <button type="button" aria-label="담당에서 빼기" onClick={() => setD({ ...d, memberIds: d.memberIds.filter((x) => x !== m!.id) })}><X size={12} /></button></span>
              ))}
              <MemberAdd exclude={d.memberIds} onAdd={(id) => setD({ ...d, memberIds: [...d.memberIds, id] })} />
            </div>
          </div>
        </div>

        <section>
          <h3 className="mb-2 text-[14px] font-bold">진행 기록</h3>
          {!d.events.length && <p className="text-[13px] text-ink-3">아직 기록이 없습니다. 아래에 메모를 남겨 보세요.</p>}
          <ol className="relative space-y-3 border-l-2 border-line pl-4">
            {d.events.map((e) => (
              <li key={e.id} className="relative">
                <span className={cx('absolute -left-[23px] top-1 h-3 w-3 rounded-full ring-4 ring-bg', e.kind === 'resolve' ? 'bg-ok' : e.kind === 'open' ? 'bg-warn' : 'bg-line-strong')} />
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px]"><Badge tone={kindTone(e.kind)} className="mr-1.5">{EVENT_LABEL[e.kind]}</Badge><b>{md(e.date)}</b> {e.text}</p>
                    {e.quote && <p className="mt-0.5 border-l-2 border-line-strong pl-2 text-[12.5px] text-ink-2">“{e.quote}”</p>}
                    <p className="mt-0.5 text-[11.5px] text-ink-3">{sourceLabel(e, n)}</p>
                  </div>
                  <button type="button" aria-label="이 기록 빼기" title="이 기록 빼기" onClick={() => setD({ ...d, events: d.events.filter((x) => x.id !== e.id) })} className="text-ink-3 hover:text-danger"><X size={14} /></button>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex gap-2">
            <Input value={memo} onChange={(e) => setMemo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addMemo(); }} placeholder="관리자 메모 추가 (예: 발주처와 통화, 다음 주 재협의)" className="!h-9 text-[13px]" />
            <Button size="sm" className="!h-9" onClick={addMemo}>추가</Button>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="어떻게 해결했나" hint="해결로 닫을 때 꼭 적어 주세요. 사례집이 됩니다.">
            <textarea rows={3} value={d.resolution} onChange={(e) => setD({ ...d, resolution: e.target.value })} className={textareaCls} />
          </Field>
          <Field label="다음에 참고할 점" hint="새 현장에서 같은 일을 막으려면?">
            <textarea rows={3} value={d.lesson} onChange={(e) => setD({ ...d, lesson: e.target.value })} className={textareaCls} />
          </Field>
        </section>

        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <Toggle checked={d.shared} onChange={(v) => setD({ ...d, shared: v })} label={<span><b>대표님께 공유</b> <span className="text-[12.5px] text-ink-3">켜고 저장하면 대표님 대시보드의 '관리자 공유'에 나옵니다</span></span>} />
        </div>
      </div>
    </Sheet>
  );
}

/* ───────────── 사람별 기록 ───────────── */

type Period = 'month' | 'lastMonth' | 'half' | 'year' | 'custom';

function periodRange(p: Period, today: string, custom: [string, string]): [string, string] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const pad = (x: number) => String(x).padStart(2, '0');
  if (p === 'month') return [`${y}-${pad(m)}-01`, today];
  if (p === 'lastMonth') { const ly = m === 1 ? y - 1 : y; const lm = m === 1 ? 12 : m - 1; return [`${ly}-${pad(lm)}-01`, shiftDay(`${y}-${pad(m)}-01`, -1)]; }
  if (p === 'half') return m <= 6 ? [`${y}-01-01`, today] : [`${y}-07-01`, today];
  if (p === 'year') return [`${y}-01-01`, today];
  return custom;
}

/** 근태로 빠지는 날 (반차는 그날도 씀) */
const EXCUSED = new Set(['annual', 'vacation', 'off', 'trip', 'training']);

interface PersonStat {
  m: Member;
  dailyExpected: number; dailyDone: number;
  weeklyExpected: number; weeklyDone: number;
  dirTotal: number; dirDone: number; dirAvgDays: number | null;
  issues: Issue[]; issuesDone: number;
  notes: MemberNote[];
}

function computeStats(members: Member[], snap: Snapshot, act: Activity, issues: Issue[], notes: MemberNote[], from: string, to: string): PersonStat[] {
  const end = to < todayIso() ? to : todayIso();
  const weekdays: string[] = [];
  for (let d = from; d <= end; d = shiftDay(d, 1)) { const w = parseIsoDate(d).getDay(); if (w !== 0 && w !== 6) weekdays.push(d); }
  const mondays = weekdays.filter((d) => parseIsoDate(d).getDay() === 1);
  return members.map((m) => {
    const off = new Set<string>();
    act.leaves.filter((l) => l.memberId === m.id && EXCUSED.has(l.kind)).forEach((l) => { for (let d = l.startDate; d <= l.endDate; d = shiftDay(d, 1)) off.add(d); });
    const dailyExpected = writesDaily(m) ? weekdays.filter((d) => !off.has(d)).length : 0;
    const dailyDays = new Set(act.daily.filter((x) => x.memberId === m.id && x.date >= from && x.date <= end).map((x) => x.date));
    const weeklyExpected = writesWeekly(m, snap.departments) ? mondays.length : 0;
    const weeklyDone = new Set(act.weekly.filter((x) => x.memberId === m.id && x.weekId >= from && x.weekId <= end).map((x) => x.weekId)).size;
    const dirs = act.directives.filter((x) => x.memberId === m.id);
    const done = dirs.filter((x) => x.status === 'done' && x.statusAt);
    const took = done.map((x) => Math.max(0, daysBetween(x.weekId, x.statusAt!.slice(0, 10))));
    const mine = issues.filter((i) => i.memberIds.includes(m.id) && i.openedOn <= end && (!i.closedOn || i.closedOn >= from));
    return {
      m, dailyExpected, dailyDone: Math.min(dailyDays.size, Math.max(dailyExpected, dailyDays.size)), weeklyExpected, weeklyDone: Math.min(weeklyDone, weeklyExpected),
      dirTotal: dirs.length, dirDone: done.length, dirAvgDays: took.length ? Math.round((took.reduce((a, b) => a + b, 0) / took.length) * 10) / 10 : null,
      issues: mine, issuesDone: mine.filter((i) => i.status === 'done' && i.closedOn && i.closedOn >= from && i.closedOn <= end).length,
      notes: notes.filter((x) => x.memberId === m.id && x.date >= from && x.date <= end),
    };
  });
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const rateTone = (p: number | null) => (p == null ? 'text-ink-3' : p >= 90 ? 'text-ok' : p >= 75 ? 'text-ink' : 'text-danger');

function PeopleView({ issues, notes, onNotes }: { issues: Issue[]; notes: MemberNote[]; onNotes(n: MemberNote[]): void }) {
  const { snap, toast } = useStore();
  const today = todayIso();
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState<[string, string]>([shiftDay(today, -90), today]);
  const [from, to] = periodRange(period, today, custom);
  const [act, setAct] = useState<Activity | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [print, setPrint] = useState(false);

  useEffect(() => {
    setAct(null);
    api.issues.activity(from, to).then(setAct).catch((e) => toast(e instanceof Error ? e.message : '기록을 불러오지 못했습니다.', 'error'));
  }, [from, to, toast]);

  const members = useMemo(() => (snap ? snap.members.filter((m) => m.active && m.departmentId && !m.isCeo && !m.isExecutive && (writesDaily(m) || writesWeekly(m, snap.departments))).sort(memberOrder(snap.departments)) : []), [snap]);
  const stats = useMemo(() => (snap && act ? computeStats(members, snap, act, issues, notes, from, to) : null), [members, snap, act, issues, notes, from, to]);
  if (!snap) return null;
  const n = { dept: (id: string | null) => snap.departments.find((d) => d.id === id)?.name ?? '' };
  const cur = stats?.find((s) => s.m.id === open) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Period> value={period} onChange={setPeriod} options={[
          { id: 'month', label: '이번 달' }, { id: 'lastMonth', label: '지난달' }, { id: 'half', label: Number(today.slice(5, 7)) <= 6 ? '상반기' : '하반기' }, { id: 'year', label: '올해' }, { id: 'custom', label: '직접' },
        ]} />
        {period === 'custom' && (
          <span className="flex items-center gap-1.5">
            <Input type="date" value={custom[0]} max={custom[1]} onChange={(e) => setCustom([e.target.value, custom[1]])} className="!h-9 !w-[150px] text-[13px]" />~
            <Input type="date" value={custom[1]} min={custom[0]} max={today} onChange={(e) => setCustom([custom[0], e.target.value])} className="!h-9 !w-[150px] text-[13px]" />
          </span>
        )}
        <span className="text-[13px] text-ink-3">{md(from)} ~ {md(to < today ? to : today)}</span>
        <span className="flex-1" />
        <Button disabled={!stats} onClick={() => setPrint(true)}><Printer size={15} />전체 인쇄</Button>
      </div>
      <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-ink-3">
        숫자는 보고 기록에서 자동으로 나옵니다. 작성률은 평일 기준이고 연차·휴가·휴무·출장·교육일은 뺐습니다 (공휴일은 빼지 않으니 감안해 주세요).
        평가는 사람이 하고, 이 자료는 참고용입니다.
      </p>
      {!stats ? <div className="flex justify-center py-12"><Spinner /></div> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13.5px]">
            <thead className="border-b border-line text-left text-[12px] text-ink-3">
              <tr>
                <th className="px-4 py-2.5 font-semibold">이름</th>
                <th className="px-3 py-2.5 font-semibold">일일보고</th>
                <th className="px-3 py-2.5 font-semibold">주간보고</th>
                <th className="px-3 py-2.5 font-semibold">지시 처리</th>
                <th className="px-3 py-2.5 font-semibold">담당 이슈</th>
                <th className="px-3 py-2.5 font-semibold">관리자 메모</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => {
                const dp = pct(s.dailyDone, s.dailyExpected);
                const wp = pct(s.weeklyDone, s.weeklyExpected);
                const good = s.notes.filter((x) => x.kind === 'good').length;
                const bad = s.notes.filter((x) => x.kind === 'concern').length;
                return (
                  <tr key={s.m.id} onClick={() => setOpen(s.m.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-sunken/60">
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2"><Avatar id={s.m.id} name={s.m.name} size={26} />
                        <span><b>{s.m.name}</b> <span className="text-ink-3">{s.m.title}</span><span className="block text-[11.5px] text-ink-3">{n.dept(s.m.departmentId)}</span></span></span>
                    </td>
                    <td className={cx('px-3 py-2.5 font-semibold', rateTone(dp))}>{dp == null ? '–' : `${dp}%`}<span className="ml-1 text-[11.5px] font-normal text-ink-3">{s.dailyExpected ? `${s.dailyDone}/${s.dailyExpected}일` : ''}</span></td>
                    <td className={cx('px-3 py-2.5 font-semibold', rateTone(wp))}>{wp == null ? '–' : `${wp}%`}<span className="ml-1 text-[11.5px] font-normal text-ink-3">{s.weeklyExpected ? `${s.weeklyDone}/${s.weeklyExpected}주` : ''}</span></td>
                    <td className="px-3 py-2.5">{s.dirTotal ? <>{s.dirDone}/{s.dirTotal}건 완료{s.dirAvgDays != null && <span className="ml-1 text-[11.5px] text-ink-3">평균 {s.dirAvgDays}일</span>}</> : <span className="text-ink-3">–</span>}</td>
                    <td className="px-3 py-2.5">{s.issues.length ? <>{s.issues.length}건<span className="ml-1 text-[11.5px] text-ink-3">해결 {s.issuesDone}</span></> : <span className="text-ink-3">–</span>}</td>
                    <td className="px-3 py-2.5">{good + bad + s.notes.length ? <span className="flex gap-1">{good > 0 && <Badge tone="ok">잘한 점 {good}</Badge>}{bad > 0 && <Badge tone="warn">아쉬운 점 {bad}</Badge>}{s.notes.length - good - bad > 0 && <Badge>메모 {s.notes.length - good - bad}</Badge>}</span> : <span className="text-ink-3">–</span>}</td>
                    <td className="pr-3 text-ink-3"><ChevronRight size={15} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {cur && <PersonSheet s={cur} from={from} to={to < today ? to : today} allNotes={notes} onNotes={onNotes} onClose={() => setOpen(null)} />}
      {print && stats && <PrintModal stats={stats} from={from} to={to < today ? to : today} onClose={() => setPrint(false)} />}
    </div>
  );
}

function PersonSheet({ s, from, to, allNotes, onNotes, onClose }: { s: PersonStat; from: string; to: string; allNotes: MemberNote[]; onNotes(n: MemberNote[]): void; onClose(): void }) {
  const { snap, toast } = useStore();
  const names = useNames(snap);
  const [kind, setKind] = useState<NoteKind>('good');
  const [text, setText] = useState('');
  const [date, setDate] = useState(to);
  const [share, setShare] = useState(false);
  const [print, setPrint] = useState(false);
  const add = async () => {
    try {
      const r = await api.issues.saveNote({ id: '', memberId: s.m.id, date, kind, text, shared: share, createdAt: '' });
      onNotes([r, ...allNotes]); setText(''); toast('메모를 남겼습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
  };
  const toggleShare = async (x: MemberNote) => {
    try { const r = await api.issues.saveNote({ ...x, shared: !x.shared }); onNotes(allNotes.map((y) => (y.id === r.id ? r : y))); } catch (e) { toast(e instanceof Error ? e.message : '바꾸지 못했습니다.', 'error'); }
  };
  const remove = async (x: MemberNote) => {
    if (!confirm('이 메모를 지울까요?')) return;
    try { await api.issues.removeNote(x.id); onNotes(allNotes.filter((y) => y.id !== x.id)); } catch (e) { toast(e instanceof Error ? e.message : '지우지 못했습니다.', 'error'); }
  };
  const dp = pct(s.dailyDone, s.dailyExpected);
  const wp = pct(s.weeklyDone, s.weeklyExpected);

  return (
    <Sheet open onClose={onClose} width={680} title={<span className="flex items-center gap-2"><Avatar id={s.m.id} name={s.m.name} size={30} />{s.m.name} {s.m.title}</span>}
      subtitle={`${names.dept(s.m.departmentId)} · ${md(from)} ~ ${md(to)} 기록`}
      headerRight={<Button size="sm" onClick={() => setPrint(true)}><Printer size={14} />평가 참고 자료</Button>}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Mini label="일일보고" value={dp == null ? '–' : `${dp}%`} sub={s.dailyExpected ? `${s.dailyDone}/${s.dailyExpected}일` : '대상 아님'} tone={rateTone(dp)} />
          <Mini label="주간보고" value={wp == null ? '–' : `${wp}%`} sub={s.weeklyExpected ? `${s.weeklyDone}/${s.weeklyExpected}주` : '대상 아님'} tone={rateTone(wp)} />
          <Mini label="지시 처리" value={s.dirTotal ? `${s.dirDone}/${s.dirTotal}` : '–'} sub={s.dirAvgDays != null ? `평균 ${s.dirAvgDays}일` : ''} />
          <Mini label="담당 이슈" value={`${s.issues.length}건`} sub={`해결 ${s.issuesDone}건`} />
        </div>

        <section>
          <h3 className="mb-2 text-[14px] font-bold">담당 이슈</h3>
          {!s.issues.length ? <p className="text-[13px] text-ink-3">이 기간에 담당한 이슈가 없습니다.</p> : (
            <ul className="space-y-1.5">
              {s.issues.map((i) => (
                <li key={i.id} className="rounded-lg bg-sunken/60 px-3 py-2 text-[13px]">
                  <span className="flex flex-wrap items-center gap-1.5"><Badge tone={catTone(i.category)}>{categoryLabel(i.category)}</Badge><b>{i.title}</b>
                    <span className="text-ink-3">{names.site(i.siteId)}</span>{i.status === 'open' ? <Badge tone="warn">진행 중</Badge> : <Badge tone="ok">해결 {daysBetween(i.openedOn, i.closedOn ?? i.openedOn)}일</Badge>}</span>
                  {i.resolution && <p className="mt-1 text-ink-2">{i.resolution}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-[14px] font-bold">관리자 메모</h3>
          <div className="rounded-xl border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<NoteKind> value={kind} onChange={setKind} options={NOTE_KIND} />
              <Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className="!h-8 !w-[150px] text-[13px]" />
            </div>
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} className={cx(textareaCls, 'mt-2')} placeholder="사실 위주로 짧게. 예: 10/15 주차 민원 당일 주민 방문해 직접 해결" />
            <div className="mt-2 flex items-center gap-2">
              <Toggle checked={share} onChange={setShare} label={<span className="text-[13px]">대표님께 공유</span>} />
              <span className="flex-1" />
              <Button size="sm" tone="primary" disabled={!text.trim()} onClick={() => void add()}><Plus size={14} />남기기</Button>
            </div>
          </div>
          <ul className="mt-2 space-y-1.5">
            {s.notes.map((x) => (
              <li key={x.id} className="flex items-start gap-2 rounded-lg px-1 py-1.5 text-[13px]">
                <Badge tone={x.kind === 'good' ? 'ok' : x.kind === 'concern' ? 'warn' : 'neutral'}>{NOTE_KIND.find((k) => k.id === x.kind)?.label}</Badge>
                <span className="min-w-0 flex-1"><b>{md(x.date)}</b> {x.text}</span>
                <button type="button" onClick={() => void toggleShare(x)} title={x.shared ? '공유 끄기' : '대표님께 공유'} className={cx('shrink-0', x.shared ? 'text-brand' : 'text-ink-3 hover:text-ink')}><Share2 size={14} /></button>
                <button type="button" onClick={() => void remove(x)} title="지우기" className="shrink-0 text-ink-3 hover:text-danger"><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {print && <PrintModal stats={[s]} from={from} to={to} onClose={() => setPrint(false)} />}
    </Sheet>
  );
}

function Mini({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <p className="text-[12px] text-ink-3">{label}</p>
      <p className={cx('text-[19px] font-bold leading-tight', tone)}>{value}</p>
      <p className="text-[11.5px] text-ink-3">{sub}</p>
    </div>
  );
}

/* ───────────── 인쇄 (평가 참고 자료) ───────────── */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function printHtml(stats: PersonStat[], from: string, to: string, deptName: (id: string | null) => string, siteName: (id: string | null) => string): string {
  const one = (s: PersonStat) => {
    const dp = pct(s.dailyDone, s.dailyExpected);
    const wp = pct(s.weeklyDone, s.weeklyExpected);
    const iss = s.issues.map((i) => `<li><b>[${esc(categoryLabel(i.category))}] ${esc(i.title)}</b> ${esc(siteName(i.siteId))} · ${i.status === 'open' ? '진행 중' : `해결 (${daysBetween(i.openedOn, i.closedOn ?? i.openedOn)}일)`}${i.resolution ? `<br><span class="mut">해결: ${esc(i.resolution)}</span>` : ''}</li>`).join('');
    const notes = s.notes.map((x) => `<li><span class="tag ${x.kind}">${esc(NOTE_KIND.find((k) => k.id === x.kind)?.label ?? '')}</span> ${md(x.date)} ${esc(x.text)}</li>`).join('');
    return `<section><h2>${esc(s.m.name)} ${esc(s.m.title)} <span class="mut">${esc(deptName(s.m.departmentId))}</span></h2>
      <table><tr><th>일일보고 작성</th><th>주간보고 작성</th><th>지시 처리</th><th>담당 이슈</th></tr>
      <tr><td>${dp == null ? '대상 아님' : `${dp}% (${s.dailyDone}/${s.dailyExpected}일)`}</td><td>${wp == null ? '대상 아님' : `${wp}% (${s.weeklyDone}/${s.weeklyExpected}주)`}</td>
      <td>${s.dirTotal ? `${s.dirDone}/${s.dirTotal}건 완료${s.dirAvgDays != null ? `, 평균 ${s.dirAvgDays}일` : ''}` : '없음'}</td><td>${s.issues.length}건 (해결 ${s.issuesDone})</td></tr></table>
      ${iss ? `<p class="lbl">담당 이슈</p><ul>${iss}</ul>` : ''}${notes ? `<p class="lbl">관리자 메모</p><ul>${notes}</ul>` : ''}</section>`;
  };
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>사람별 업무 기록</title><style>
    body{font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#1d2430;max-width:760px;margin:32px auto;padding:0 24px;line-height:1.6;font-size:13.5px}
    h1{font-size:20px;margin:0}h2{font-size:15.5px;margin:26px 0 8px;border-bottom:2px solid #1d2430;padding-bottom:4px}
    .mut{color:#6b7380;font-size:12.5px;font-weight:400}table{border-collapse:collapse;width:100%;margin:6px 0}th,td{border:1px solid #d8dde5;padding:6px 8px;text-align:left;font-size:12.5px}th{background:#f4f6f9}
    ul{padding-left:18px;margin:4px 0}li{margin:3px 0}.lbl{font-weight:700;margin:10px 0 0}.tag{font-size:11px;font-weight:700;padding:1px 6px;border-radius:8px;background:#eef0f3}.tag.good{background:#e3f4ea;color:#1f8a5b}.tag.concern{background:#fdf0dc;color:#a35f00}
    section{page-break-inside:avoid}@media print{body{margin:0}}
  </style></head><body>
    <h1>사람별 업무 기록 (평가 참고 자료)</h1>
    <p class="mut">기간 ${from} ~ ${to} · ${new Date().toLocaleDateString('ko-KR')} 출력 · 관리자 전용</p>
    ${stats.map(one).join('')}
    <p class="mut" style="margin-top:24px">※ 작성률은 보고 기록에서 자동으로 계산했습니다 (평일 기준, 연차·휴가·휴무·출장·교육일 제외, 공휴일 미반영). 담당 이슈는 관리자가 확인한 이슈 기록장 기준입니다. 평가는 사람이 하며 이 자료는 참고용입니다.</p>
  </body></html>`;
}

function PrintModal({ stats, from, to, onClose }: { stats: PersonStat[]; from: string; to: string; onClose(): void }) {
  const { snap } = useStore();
  const n = useNames(snap);
  const html = useMemo(() => printHtml(stats, from, to, n.dept, n.site), [stats, from, to, n]);
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };
  return (
    <Modal open onClose={onClose} title={stats.length === 1 ? `${stats[0].m.name} 평가 참고 자료` : '사람별 업무 기록'} width={860}
      footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" onClick={print}><Printer size={15} />인쇄·PDF로 저장</Button></>}>
      <p className="mb-2 text-[12.5px] text-ink-3">[인쇄·PDF로 저장]에서 'PDF로 저장'을 고르면 파일로 받을 수 있습니다. 개인 평가 자료이니 보관에 주의해 주세요.</p>
      <iframe title="미리보기" srcDoc={html} className="h-[60vh] w-full rounded-lg border border-line bg-white" />
    </Modal>
  );
}

/* ───────────── 대표님: 관리자 공유 ───────────── */

/** 대표님 대시보드: 관리자가 공유한 이슈·메모 (없으면 안 보인다) */
export function SharedIssuesCard() {
  const { me, snap } = useStore();
  const n = useNames(snap);
  const [data, setData] = useState<{ issues: Issue[]; notes: MemberNote[] } | null>(null);
  const [open, setOpen] = useState<Issue | null>(null);
  useEffect(() => {
    if (!me?.isCeo) return;
    api.issues.shared().then(setData).catch(() => setData(null));
  }, [me]);
  if (!me?.isCeo || !data || (!data.issues.length && !data.notes.length)) return null;
  return (
    <Card className="mb-6 p-4">
      <div className="mb-3 flex items-center gap-2">
        <Share2 size={16} className="text-brand" />
        <h2 className="text-[15px] font-bold">관리자 공유</h2>
        <span className="text-[12.5px] text-ink-3">관리자가 정리해 올린 이슈 {data.issues.length}건{data.notes.length ? ` · 메모 ${data.notes.length}건` : ''}</span>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {data.issues.slice(0, 6).map((i) => (
          <button key={i.id} type="button" onClick={() => setOpen(i)} className="rounded-xl border border-line px-3 py-2.5 text-left hover:border-line-strong">
            <span className="flex flex-wrap items-center gap-1.5 text-[12.5px]"><Badge tone={catTone(i.category)}>{categoryLabel(i.category)}</Badge>{n.site(i.siteId)}
              {i.status === 'open' ? <Badge tone="warn">진행 중</Badge> : <Badge tone="ok">해결</Badge>}</span>
            <p className="mt-1 font-bold">{i.title}</p>
            {i.resolution && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-ink-2">{i.resolution}</p>}
          </button>
        ))}
      </div>
      {data.notes.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[13px]">
          {data.notes.slice(0, 5).map((x) => (
            <li key={x.id} className="flex items-start gap-2"><Users size={14} className="mt-0.5 shrink-0 text-ink-3" />
              <span><b>{n.who(x.memberId)}</b> · {md(x.date)} {x.text}</span></li>
          ))}
        </ul>
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={open.title} width={640}>
          <p className="mb-3 text-[13px] text-ink-3">{n.site(open.siteId)} · {categoryLabel(open.category)} · {md(open.openedOn)} 발생{open.closedOn ? ` → ${md(open.closedOn)} 해결` : ''}</p>
          <ol className="space-y-2">
            {open.events.map((e) => (
              <li key={e.id} className="text-[13.5px]"><Badge tone={kindTone(e.kind)} className="mr-1.5">{EVENT_LABEL[e.kind]}</Badge><b>{md(e.date)}</b> {e.text}
                <span className="block text-[11.5px] text-ink-3">{sourceLabel(e, n)}</span></li>
            ))}
          </ol>
          {open.resolution && <p className="mt-3 rounded-lg bg-ok-soft px-3 py-2 text-[13.5px]"><b>해결</b> {open.resolution}</p>}
          {open.lesson && <p className="mt-2 rounded-lg bg-sunken px-3 py-2 text-[13.5px]"><b>다음에 참고</b> {open.lesson}</p>}
        </Modal>
      )}
    </Card>
  );
}
