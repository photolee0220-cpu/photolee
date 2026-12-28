import { Check, ChevronRight, Copy, FileText, Lock, Plus, Printer, Sparkles, Trash2, Wrench } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Badge, Button, Card, cx, Empty, Input, Modal, Segmented, Select, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import { activeDepartments } from '../lib/derive';
import type { Department, WeekId } from '../lib/types';
import { parseIsoDate, shiftDay, todayIso } from '../lib/week';
import {
  APPROACH_LABEL, GRADE_LABEL, IDEA_STATUS, LEVEL_LABEL, MIN_WEEKS, PERIOD_OPTIONS, REPLACE_LABEL, ideaScore, isOwner,
  type AiBudget, type IdeaLevel, type IdeaStatus, type WorkAnalysis, type WorkFeature, type WorkIdea, type WorkIdeaSuggestion, type WorkJob, type WorkPlan, type WorkQuery,
} from '../lib/workmapTypes';
import { useStore } from '../state/store';

/** 보고일(월) 기준 그 앞 한 주 */
export function workWeekLabel(w: WeekId): string {
  const a = parseIsoDate(shiftDay(w, -7));
  const b = parseIsoDate(shiftDay(w, -2));
  return `${a.getMonth() + 1}/${a.getDate()}~${b.getMonth() + 1}/${b.getDate()} 업무`;
}
const md = (iso: string) => { const d = parseIsoDate(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };
/** 기간 이름 (예: 12/1~12/28 · 4주) */
export const periodLabel = (j: Pick<WorkJob, 'from' | 'to'>) => `${md(j.from)}~${md(j.to)} · ${Math.round((parseIsoDate(j.to).getTime() - parseIsoDate(j.from).getTime()) / (7 * 86400000) + 1 / 7)}주`;

const levelTone = (l: IdeaLevel) => (l === 'replace' ? 'brand' : l === 'assist' ? 'ok' : 'neutral') as 'brand' | 'ok' | 'neutral';
const ideaKey = (deptId: string, task: string) => `${deptId}|${task}`;

type Tab = 'period' | 'features' | 'ideas' | 'old';

/** 업무 분석: 요청할 때만, 최소 4주 보고로 부서의 실제 일을 줄이거나 대신할 방법을 찾는다. 찐관리자(admin)만 */
export function WorkMapPage() {
  const { me, snap, toast } = useStore();
  const [tab, setTab] = useState<Tab>('period');
  const [jobs, setJobs] = useState<WorkJob[] | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [results, setResults] = useState<WorkAnalysis[]>([]);
  const [ideas, setIdeas] = useState<WorkIdea[]>([]);
  const [report, setReport] = useState(false);
  const [budget, setBudget] = useState<AiBudget | null>(null);
  const depts = useMemo(() => (snap ? activeDepartments(snap) : []), [snap]);
  const running = (jobs ?? []).filter((j) => j.status === 'digesting' || j.status === 'running');
  const job = (jobs ?? []).find((j) => j.id === jobId) ?? (jobs ?? []).find((j) => j.status === 'done') ?? null;

  const reload = useCallback(async () => {
    const j = await api.workmap.jobs();
    setJobs(j);
    return j;
  }, []);

  useEffect(() => {
    if (!isOwner(me)) return;
    reload().catch((e) => { setJobs([]); toast(e instanceof Error ? e.message : '분석을 불러오지 못했습니다.', 'error'); });
    api.workmap.ideas().then(setIdeas).catch(() => undefined);
    api.workmap.budget().then(setBudget).catch(() => undefined);
  }, [me, toast, reload]);

  useEffect(() => {
    if (!job || job.status !== 'done') { setResults([]); return; }
    api.workmap.results(job.id).then(setResults).catch(() => setResults([]));
  }, [job?.id, job?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // 진행 중인 분석이 있으면 15초마다 확인 (끝나면 바로 화면에 나온다)
  useEffect(() => {
    if (!running.length) return;
    const t = setInterval(() => {
      reload().then((j) => {
        if (j.filter((x) => x.status === 'digesting' || x.status === 'running').length < running.length) {
          api.workmap.budget().then(setBudget).catch(() => undefined);
          setJobId(j.find((x) => x.status === 'done')?.id ?? null);
          toast('분석이 끝났습니다.');
        }
      }).catch(() => undefined);
    }, api.mode === 'demo' ? 2000 : 15000);
    return () => clearInterval(t);
  }, [running.length, toast, reload]);

  if (!isOwner(me)) return <Empty title="관리자(admin) 계정만 볼 수 있는 화면입니다" icon={<Lock size={22} />} />;
  if (!jobs) return <div className="flex justify-center py-20"><Spinner /></div>;

  const added = new Set(ideas.map((i) => ideaKey(i.departmentId, i.task)));
  const addIdea = async (deptId: string, s: WorkIdeaSuggestion) => {
    try {
      const saved = await api.workmap.saveIdea({ ...s, id: '', departmentId: deptId, status: 'idea', note: '', weekId: job?.to ?? '', jobId: job?.id, createdAt: '', updatedAt: '' });
      setIdeas((cur) => [saved, ...cur]);
      toast('개선 목록에 담았습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '담지 못했습니다.', 'error'); }
  };
  const addFeature = (f: WorkFeature) => {
    const deptId = depts.find((d) => f.departments.includes(d.name))?.id ?? depts[0]?.id ?? '';
    void addIdea(deptId, {
      task: f.title, title: f.title, level: 'assist', approach: 'system', effort: f.effort, impact: f.hoursSaved >= 3 ? 'high' : 'mid',
      how: f.does, system: [f.where && `화면: ${f.where}`, f.input && `넣는 것: ${f.input}`, f.does && `하는 일: ${f.does}`, f.output && `결과: ${f.output}`, f.notify && `알림: ${f.notify}`].filter(Boolean).join(' / '),
      hoursSaved: f.hoursSaved, savingsBasis: `도움 받는 부서: ${f.departments.join(', ')}`,
    });
  };
  const started = (j: WorkJob) => { setJobs((cur) => [j, ...(cur ?? [])]); setJobId(j.id); toast('분석을 시작했습니다. 끝나면 여기에 바로 나타납니다.'); };
  const removeJob = async (j: WorkJob) => {
    if (!confirm(`${periodLabel(j)} 분석 결과를 지울까요?`)) return;
    try { await api.workmap.removeJob(j.id); setJobs((cur) => (cur ?? []).filter((x) => x.id !== j.id)); setJobId(null); } catch (e) { toast(e instanceof Error ? e.message : '지우지 못했습니다.', 'error'); }
  };

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title="업무 분석" right={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<Tab> value={tab} onChange={setTab} options={[
            { id: 'period', label: '기간 분석' }, { id: 'features', label: `만들면 좋은 기능${job?.features.length ? ` ${job.features.length}` : ''}` },
            { id: 'ideas', label: `개선 목록${ideas.length ? ` ${ideas.length}` : ''}` }, { id: 'old', label: '예전 주간 분석' },
          ]} />
          <Button tone="primary" onClick={() => setReport(true)} disabled={!results.length}><FileText size={15} />대표님 보고서</Button>
        </div>
      }>
        <span className="flex items-center gap-1.5 text-[13px] text-ink-3"><Lock size={13} />관리자(admin) 계정만 보는 화면 · 요청할 때만 분석합니다 · 최소 {MIN_WEEKS}주 보고로 부서의 실제 일을 줄이거나 대신할 방법을 찾습니다</span>
      </PageHeader>
      {api.mode === 'demo' && <p className="-mt-4 mb-4 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-ink-3">체험판은 정해진 견본 분석을 보여 줍니다. 실제 사이트에서는 AI가 고른 기간의 보고를 읽고 만듭니다.</p>}
      {budget && <BudgetBar b={budget} onChange={setBudget} />}

      {tab === 'period' && (<>
        <NewAnalysis depts={depts} disabled={running.length > 0} onStarted={started} />
        {running.map((r) => (
          <div key={r.id} className="mb-4 flex items-start gap-3 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3">
            <Spinner className="mt-0.5" />
            <div className="text-[13.5px]">
              <p className="font-bold text-brand-ink">{periodLabel(r)} 분석 중 · {r.status === 'digesting' ? `1단계 주별 요약 ${r.done}/${r.total}` : `2단계 부서별 분석 ${r.done}/${r.total}`}</p>
              <p className="mt-0.5 text-ink-2">보통 몇 분, 길면 1시간쯤 걸립니다. 이 화면을 닫아도 계속 진행되고, 끝나면 여기에 나타납니다.</p>
            </div>
          </div>
        ))}
        {jobs.filter((j) => j.status === 'error' && j.error).slice(0, 1).map((j) => (
          <p key={j.id} className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">{periodLabel(j)} 분석 중 문제: {j.error}</p>
        ))}
        {!jobs.some((j) => j.status === 'done') ? <Empty title={running.length ? '첫 분석을 만들고 있습니다' : '아직 분석이 없습니다'} icon={<Sparkles size={22} />}>위에서 기간과 부서를 고르고 [분석 시작]을 누르세요.</Empty> : job && (
          <PeriodView job={job} jobs={jobs.filter((j) => j.status === 'done')} onJob={setJobId} onRemove={(j) => void removeJob(j)} results={results} depts={depts} added={added} onAdd={(d, s) => void addIdea(d, s)} />
        )}
      </>)}
      {tab === 'features' && <FeaturesView job={job} added={added} onAdd={addFeature} />}
      {tab === 'ideas' && <IdeasView ideas={ideas} depts={depts} onChange={(i) => setIdeas((cur) => cur.map((x) => (x.id === i.id ? i : x)))} onRemove={(id) => setIdeas((cur) => cur.filter((x) => x.id !== id))} />}
      {tab === 'old' && <OldWeeks depts={depts} />}
      {report && job && <ReportModal all={results} label={periodLabel(job)} features={job.features} depts={depts} ideas={ideas} onClose={() => setReport(false)} />}
    </div>
  );
}

/** 지난 일요일까지 n주 (월요일 ~ 일요일) */
function lastWeeks(n: number): { from: string; to: string } {
  const t = todayIso();
  const dow = parseIsoDate(t).getDay();
  const to = shiftDay(t, dow === 0 ? -7 : -dow);
  return { from: shiftDay(to, -(n * 7 - 1)), to };
}

/** 새 분석: 기간(최소 4주) · 부서 · 정밀 분석 → 미리보기(예상 비용) → 시작 */
function NewAnalysis({ depts, disabled, onStarted }: { depts: Department[]; disabled: boolean; onStarted(j: WorkJob): void }) {
  const { toast } = useStore();
  const [preset, setPreset] = useState<string>('4');
  const [custom, setCustom] = useState(() => lastWeeks(8));
  const [picked, setPicked] = useState<string[]>([]);
  const [deep, setDeep] = useState(false);
  const [plan, setPlan] = useState<WorkPlan | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const range = preset === 'x' ? custom : lastWeeks(Number(preset));
  const q: WorkQuery = { ...range, departmentIds: picked, deep };
  const key = JSON.stringify(q);
  useEffect(() => {
    let alive = true;
    setErr('');
    const t = setTimeout(() => {
      api.workmap.plan(q).then((p) => { if (alive) setPlan(p); }).catch((e) => { if (alive) { setPlan(null); setErr(e instanceof Error ? e.message : '미리보기를 만들지 못했습니다.'); } });
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = plan?.departments.filter((d) => !d.skip) ?? [];
  const over = !!plan && plan.estimateKrw > plan.leftKrw;
  const start = async () => {
    setBusy(true);
    try { onStarted(await api.workmap.start(q)); } catch (e) { toast(e instanceof Error ? e.message : '분석을 시작하지 못했습니다.', 'error'); } finally { setBusy(false); }
  };
  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <Card className="mb-4 p-5">
      <h3 className="text-[16px] font-bold">새 분석</h3>
      <p className="mt-0.5 text-[12.5px] text-ink-3">보고를 잘 쓰는 법이 아니라, 보고에 적힌 실제 일을 보고 그 부서의 일을 줄이거나 대신할 방법(SD오피스 새 기능 포함)을 찾습니다. 기간은 최소 {MIN_WEEKS}주, 월요일~일요일 단위입니다.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-ink-2">기간</span>
        <Segmented<string> value={preset} onChange={setPreset} options={[...PERIOD_OPTIONS.map((n) => ({ id: String(n), label: `최근 ${n}주` })), { id: 'x', label: '직접 지정' }]} />
        {preset === 'x' && (
          <span className="flex items-center gap-1.5 text-[13px]">
            <Input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="!h-9 !w-auto" aria-label="시작일" />~
            <Input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="!h-9 !w-auto" aria-label="끝일" />
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[13px] font-semibold text-ink-2">부서</span>
        <button onClick={() => setPicked([])} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', !picked.length ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>전체</button>
        {depts.map((d) => <button key={d.id} onClick={() => toggle(d.id)} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', picked.includes(d.id) ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{d.name}</button>)}
      </div>
      <div className="mt-3"><Toggle checked={deep} onChange={setDeep} label={<>정밀 분석 <span className="text-ink-3">(가장 좋은 모델 · 비용 약 3배)</span></>} /></div>
      <div className="mt-4 rounded-xl bg-sunken/70 px-4 py-3 text-[13px]">
        {err ? <p className="text-danger">{err}</p> : !plan ? <Spinner /> : (<>
          <p><b>{md(plan.from)}~{md(plan.to)} · {plan.weeks}주</b> · 부서 {active.length}곳 · 보고 {active.reduce((n, d) => n + d.reports, 0).toLocaleString()}건 · 주별 요약 새로 {plan.newDigests}개{plan.reusedDigests ? ` / 지난번 것 재사용 ${plan.reusedDigests}개` : ''}</p>
          {plan.departments.some((d) => d.skip) && <p className="mt-1 text-ink-3">건너뜀: {plan.departments.filter((d) => d.skip).map((d) => `${d.name} (${d.skip!.replace('보고가 적어 건너뜀 ', '보고 ')})`).join(', ')}</p>}
          <p className={cx('mt-1 font-semibold', over ? 'text-danger' : 'text-ink')}>예상 비용 약 {plan.estimateKrw.toLocaleString()}원 <span className="font-normal text-ink-3">· 이번 달 남은 예산 {plan.leftKrw.toLocaleString()}원{over ? ' — 예산을 늘리거나 기간·부서를 줄여 주세요' : ''}</span></p>
        </>)}
      </div>
      <div className="mt-3 flex justify-end">
        <Button tone="primary" disabled={disabled || busy || !plan || !!err || !active.length || over} onClick={() => void start()}>{busy ? <Spinner /> : <Sparkles size={15} />}{disabled ? '진행 중인 분석이 끝나면 시작할 수 있습니다' : '분석 시작'}</Button>
      </div>
    </Card>
  );
}

/** 한 번의 기간 분석 결과 */
function PeriodView({ job, jobs, onJob, onRemove, results, depts, added, onAdd }: {
  job: WorkJob; jobs: WorkJob[]; onJob(id: string): void; onRemove(j: WorkJob): void; results: WorkAnalysis[]; depts: Department[]; added: Set<string>;
  onAdd(deptId: string, s: WorkIdeaSuggestion): void;
}) {
  const [dept, setDept] = useState('');
  const name = (id: string) => depts.find((d) => d.id === id)?.name ?? '';
  const shown = results.filter((a) => !dept || a.departmentId === dept);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={job.id} onChange={(e) => onJob(e.target.value)} className="!h-9 !w-auto text-[13px]" aria-label="분석">
          {jobs.map((j) => <option key={j.id} value={j.id}>{periodLabel(j)}{j.deep ? ' · 정밀' : ''} · {new Date(j.createdAt).toLocaleDateString('ko-KR')} 분석</option>)}
        </Select>
        <span className="text-[13px] text-ink-3">보고 {results.reduce((n, a) => n + a.reportCount, 0).toLocaleString()}건 · {results.length}개 부서</span>
        <Button size="sm" tone="ghost" className="ml-auto text-danger" onClick={() => onRemove(job)}><Trash2 size={14} />이 분석 지우기</Button>
      </div>
      <div className="mb-4 flex flex-wrap gap-1">
        {[{ id: '', name: '모든 부서' }, ...results.map((a) => ({ id: a.departmentId, name: name(a.departmentId) }))].map((d) => (
          <button key={d.id || 'all'} onClick={() => setDept(d.id)} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', dept === d.id ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{d.name}</button>
        ))}
      </div>
      <div className="space-y-4">
        {shown.map((a) => <DeptCard key={a.departmentId} a={a} name={name(a.departmentId)} added={added} onAdd={(s) => onAdd(a.departmentId, s)} />)}
      </div>
    </>
  );
}

/** SD오피스에 만들면 좋은 기능 (여러 부서의 시스템 개선안을 합친 목록) */
function FeaturesView({ job, added, onAdd }: { job: WorkJob | null; added: Set<string>; onAdd(f: WorkFeature): void }) {
  if (!job) return <Empty title="아직 분석이 없습니다" icon={<Wrench size={22} />}>[기간 분석]에서 분석을 먼저 해 주세요.</Empty>;
  if (!job.features.length) return <Empty title="이 분석에서는 새로 만들 기능 제안이 없습니다" icon={<Wrench size={22} />}>이미 있는 기능으로 되는 일이거나, 외부 도구·업무 방식 개선으로 제안됐습니다.</Empty>;
  return (
    <Card className="p-5">
      <h3 className="flex items-center gap-1.5 text-[16px] font-bold"><Wrench size={16} className="text-brand-ink" />SD오피스에 만들면 좋은 기능</h3>
      <p className="mb-3 mt-0.5 text-[12.5px] text-ink-3">{periodLabel(job)} 분석에서 나온 부서별 제안을 합친 목록 · 효과가 크고 여러 부서에 쓰이는 것부터. 고르셔서 "이거 만들어줘"라고 하시면 됩니다.</p>
      <ul className="space-y-3">
        {job.features.map((f, i) => (
          <li key={f.title} className="rounded-xl border border-line p-3.5">
            <div className="flex flex-wrap items-start gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12.5px] font-bold text-brand-ink">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[14.5px] font-bold">{f.title}</p>
                <p className="mt-0.5 flex flex-wrap gap-1">{f.departments.map((d) => <Badge key={d}>{d}</Badge>)}</p>
              </div>
              <span className="shrink-0 text-right text-[12.5px]"><b className="text-ok">주 {hours(f.hoursSaved)} 절감</b><br /><span className="text-ink-3">만들기 {GRADE_LABEL[f.effort]}</span></span>
            </div>
            <dl className="mt-2 grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[88px_1fr]">
              {([['붙일 화면', f.where], ['넣는 것', f.input], ['하는 일', f.does], ['결과', f.output], ['저장·알림', f.notify]] as [string, string][]).filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="contents"><dt className="font-semibold text-ink-3">{k}</dt><dd className="text-ink-2">{v}</dd></div>
              ))}
            </dl>
            <div className="mt-2 flex justify-end">
              {added.has(`${''}|${f.title}`) || [...added].some((k) => k.endsWith(`|${f.title}`))
                ? <span className="flex items-center gap-1 text-[12.5px] font-semibold text-ok"><Check size={14} />개선 목록에 있음</span>
                : <Button size="sm" onClick={() => onAdd(f)}><Plus size={14} />개선 목록에 담기</Button>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** 예전 주간 분석 (읽기만) */
function OldWeeks({ depts }: { depts: Department[] }) {
  const [all, setAll] = useState<WorkAnalysis[] | null>(null);
  const [week, setWeek] = useState<WeekId | null>(null);
  useEffect(() => { api.workmap.list().then((x) => { setAll(x); setWeek(x[0]?.weekId ?? null); }).catch(() => setAll([])); }, []);
  if (!all) return <div className="flex justify-center py-10"><Spinner /></div>;
  const weeks = [...new Set(all.map((a) => a.weekId))].sort().reverse();
  if (!weeks.length) return <Empty title="예전 주간 분석이 없습니다" />;
  return <WeekView all={all} weeks={weeks} week={week ?? weeks[0]} onWeek={setWeek} depts={depts} added={new Set()} onAdd={() => undefined} />;
}

const FEATURE_LABEL: Record<string, string> = { workmap: '업무 분석', 'workmap-digest': '업무 분석(주별 요약)', 'workmap-feature': '업무 분석(기능 합치기)', ask: '대표 AI 질문', safety: '안전 당부 초안', ocr: 'PDF 글자 읽기', site: '현장 요약', summary: '주간 요약', 'library-ask': '자료실 AI 질문', 'library-summary': '자료실 AI 요약', issues: '이슈 기록 읽기', assistant: '관리자 AI 비서' };

/** 이번 달 AI 사용액 / 예산 */
function BudgetBar({ b, onChange }: { b: AiBudget; onChange(b: AiBudget): void }) {
  const { toast } = useStore();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(String(b.monthlyKrw));
  const pct = b.monthlyKrw ? Math.min(100, (b.spentKrw / b.monthlyKrw) * 100) : 100;
  const save = async () => {
    const n = Number(v.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(n)) return;
    try { onChange(await api.workmap.setBudget(n)); setEdit(false); toast('예산을 바꿨습니다.'); } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
  };
  return (
    <div className="mb-4 rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
        <span className="font-bold">이번 달 AI 사용</span>
        <span className={cx('font-bold', pct >= 90 ? 'text-danger' : pct >= 70 ? 'text-warn' : 'text-ink')}>약 {Math.round(b.spentKrw).toLocaleString('ko-KR')}원</span>
        <span className="text-ink-3">/ 예산 {b.monthlyKrw.toLocaleString('ko-KR')}원</span>
        {edit ? (
          <span className="ml-auto flex items-center gap-1.5">
            <Input value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" className="!h-8 !w-28 text-right text-[13px]" aria-label="한 달 예산(원)" />원
            <Button size="sm" tone="primary" onClick={() => void save()}>저장</Button><Button size="sm" onClick={() => setEdit(false)}>취소</Button>
          </span>
        ) : <Button size="sm" tone="ghost" className="ml-auto" onClick={() => { setV(String(b.monthlyKrw)); setEdit(true); }}>예산 바꾸기</Button>}
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken"><div className={cx('h-full rounded-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warn' : 'bg-brand')} style={{ width: `${pct}%` }} /></div>
      <p className="mt-1.5 text-[12px] text-ink-3">
        {b.byFeature.length ? `${b.byFeature.map((f) => `${FEATURE_LABEL[f.feature] ?? f.feature} ${Math.round(f.krw).toLocaleString('ko-KR')}원`).join(' · ')} · ` : ''}
        예산을 넘지 않게 서버가 막습니다. 업무 분석은 시작 전에 예상 비용을 보여 주고, 남은 예산보다 크면 시작하지 않습니다. 금액은 토큰으로 계산한 추정치(1달러 {b.krwPerUsd.toLocaleString('ko-KR')}원)이며 실제 청구액은 Anthropic Console에서 확인하세요.
      </p>
    </div>
  );
}

/* ───────────── 주간 분석 ───────────── */

function WeekView({ all, weeks, week, onWeek, depts, added, onAdd }: {
  all: WorkAnalysis[]; weeks: WeekId[]; week: WeekId; onWeek(w: WeekId): void; depts: Department[]; added: Set<string>;
  onAdd(deptId: string, s: WorkIdeaSuggestion, w: WeekId): void;
}) {
  const [dept, setDept] = useState('');
  const list = depts.map((d) => all.find((a) => a.weekId === week && a.departmentId === d.id)).filter(Boolean) as WorkAnalysis[];
  const shown = list.filter((a) => !dept || a.departmentId === dept);
  const name = (id: string) => depts.find((d) => d.id === id)?.name ?? '';
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={week} onChange={(e) => onWeek(e.target.value)} className="!h-9 !w-auto text-[13px]" aria-label="주">
          {weeks.map((w) => <option key={w} value={w}>{workWeekLabel(w)}</option>)}
        </Select>
        <span className="text-[13px] text-ink-3">보고 {list.reduce((n, a) => n + a.reportCount, 0)}건 분석 · {list.length}개 부서 · 예전 방식(한 주씩) 분석 기록입니다</span>
      </div>
      <div className="mb-4 flex flex-wrap gap-1">
        {[{ id: '', name: '모든 부서' }, ...list.map((a) => ({ id: a.departmentId, name: name(a.departmentId) }))].map((d) => (
          <button key={d.id || 'all'} onClick={() => setDept(d.id)} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', dept === d.id ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{d.name}</button>
        ))}
      </div>
      <div className="space-y-4">
        {shown.map((a) => <DeptCard key={a.departmentId} a={a} name={name(a.departmentId)} added={added} onAdd={(s) => onAdd(a.departmentId, s, a.weekId)} />)}
      </div>
    </>
  );
}

function Section({ title, children, open = true, count }: { title: string; children: React.ReactNode; open?: boolean; count?: number }) {
  return (
    <details open={open} className="group mt-4 border-t border-line pt-3">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13.5px] font-bold text-ink-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} className="transition-transform group-open:rotate-90" />{title}{count != null && <span className="font-semibold text-ink-3">{count}</span>}
      </summary>
      <div className="mt-2.5">{children}</div>
    </details>
  );
}

const hours = (h?: number) => (h == null ? '' : `${Math.round(h * 10) / 10}시간`);

/** 업무 구성: 예전 분석은 categories, 기간 분석은 업무 목록의 분류·시간으로 만든다 */
function catsOf(a: WorkAnalysis): { name: string; count: number; share?: number; examples: string[] }[] {
  if (a.categories.length || !a.tasks?.length) return a.categories;
  const m = new Map<string, { h: number; n: number; ex: string[] }>();
  a.tasks.forEach((t) => { const c = m.get(t.category || '기타') ?? { h: 0, n: 0, ex: [] }; c.h += t.hoursPerWeek; c.n += t.times; if (c.ex.length < 2) c.ex.push(t.task); m.set(t.category || '기타', c); });
  const total = [...m.values()].reduce((n, c) => n + c.h, 0) || 1;
  return [...m.entries()].map(([name, c]) => ({ name, count: c.n, share: Math.round((c.h / total) * 100), examples: c.ex })).sort((x, y) => (y.share ?? 0) - (x.share ?? 0));
}
/** 반복되는 일: 예전 분석은 recurring, 기간 분석은 여러 주에 나온 일 */
function recOf(a: WorkAnalysis): { task: string; times: number; note: string }[] {
  if (a.recurring.length || !a.tasks?.length) return a.recurring;
  return a.tasks.filter((t) => (t.weeks ?? 0) >= 2 || t.times >= 3).sort((x, y) => y.times - x.times)
    .map((t) => ({ task: t.task, times: t.times, note: `${t.weeks ? `${t.weeks}주에 걸쳐 · ` : ''}${t.reason}` }));
}

function DeptCard({ a, name, added, onAdd }: { a: WorkAnalysis; name: string; added: Set<string>; onAdd(s: WorkIdeaSuggestion): void }) {
  const cats = catsOf(a);
  const rec = recOf(a);
  const periodMode = !a.categories.length && !!a.tasks?.length;
  const max = Math.max(1, ...cats.map((c) => c.count));
  const rich = !!a.tasks?.length;
  const ideas = a.ideas.filter((s) => s.level !== 'human');
  const humanIdeas = a.ideas.filter((s) => s.level === 'human');
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[17px] font-bold">{name}</h3>
        <Badge>보고 {a.reportCount}건</Badge>
        {a.replaceRate != null && <Badge tone="brand">AI 대체 가능 약 {a.replaceRate}%</Badge>}
        {a.model && /opus/.test(a.model) && periodMode && <Badge tone="note">정밀 분석</Badge>}
        {a.hoursSavable != null && <Badge tone="ok">절감 가능 주 {hours(a.hoursSavable)}{a.hoursObserved ? ` / 확인된 업무 ${hours(a.hoursObserved)}` : ''}</Badge>}
      </div>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{a.summary}</p>

      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <div>
          <p className="mb-2 text-[13px] font-bold text-ink-2">업무 구성 {rich ? '(시간 비중)' : '(나온 횟수)'}</p>
          <ul className="space-y-2">
            {cats.map((c) => (
              <li key={c.name}>
                <div className="flex items-center gap-2 text-[13.5px]"><span className="w-28 shrink-0 truncate font-semibold">{c.name}</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-sunken"><span className="block h-full rounded-full bg-brand" style={{ width: `${c.share != null ? c.share : (c.count / max) * 100}%` }} /></span>
                  <span className="w-12 shrink-0 text-right text-[12.5px] font-semibold text-ink-2">{c.share != null ? `${c.share}%` : c.count}</span>
                </div>
                <p className="mt-0.5 truncate pl-[7.5rem] text-[12px] text-ink-3">{c.examples.join(' · ')}</p>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-2 text-[13px] font-bold text-ink-2">반복되는 일</p>
          {!rec.length ? <p className="text-[13px] text-ink-3">반복된 일이 없습니다.</p> : (
            <ul className="space-y-2">
              {rec.slice(0, 5).map((r) => (
                <li key={r.task} className="rounded-lg bg-sunken/60 px-3 py-2">
                  <p className="flex items-center gap-2 text-[13.5px] font-semibold">{r.task}<span className="ml-auto shrink-0 text-[12px] font-semibold text-brand-ink">{periodMode ? '기간 중' : '이번 주'} {r.times}번</span></p>
                  <p className="mt-0.5 text-[12.5px] text-ink-3">{r.note}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {!!a.tasks?.length && (
        <Section title="업무 목록과 AI 대체 가능성" count={a.tasks.length} open={periodMode}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead><tr className="border-b border-line text-[12px] text-ink-3"><th className="py-1.5 pr-2 font-semibold">업무</th><th className="px-2 font-semibold">횟수</th><th className="px-2 font-semibold">주간 시간</th><th className="px-2 font-semibold">도구 · 산출물</th><th className="px-2 font-semibold">AI 대체 가능성</th></tr></thead>
              <tbody>
                {[...a.tasks].sort((x, y) => y.score - x.score).map((t) => (
                  <tr key={t.task} className="border-b border-line/60 align-top">
                    <td className="py-2 pr-2"><p className="font-semibold">{t.task}</p><p className="mt-0.5 text-[12px] text-ink-3">{t.evidence}</p></td>
                    <td className="px-2 py-2">{t.times}</td>
                    <td className="whitespace-nowrap px-2 py-2">{hours(t.hoursPerWeek)}</td>
                    <td className="px-2 py-2 text-[12.5px] text-ink-2">{t.tools.join(', ')}<br /><span className="text-ink-3">{t.output}</span></td>
                    <td className="w-56 px-2 py-2">
                      <div className="flex items-center gap-2"><span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken"><span className={cx('block h-full rounded-full', t.replaceability === 'full' ? 'bg-brand' : t.replaceability === 'partial' ? 'bg-ok' : 'bg-ink-3')} style={{ width: `${t.score}%` }} /></span><span className="w-9 text-right text-[12px] font-semibold">{t.score}</span></div>
                      <p className="mt-1 text-[12px] font-semibold">{REPLACE_LABEL[t.replaceability]}</p>
                      <p className="text-[12px] text-ink-3">{t.reason}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {!!a.issues?.length && (
        <Section title="문제점·비효율" count={a.issues.length}>
          <ul className="space-y-2">
            {a.issues.map((x) => (
              <li key={x.finding} className="rounded-lg border-l-4 border-warn bg-warn/5 px-3 py-2">
                <p className="text-[13.5px] font-semibold">{x.finding}</p>
                <p className="mt-0.5 text-[12.5px] text-ink-3">근거: {x.evidence}</p>
                <p className="mt-0.5 text-[12.5px] text-ink-2">영향: {x.impact}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={rich ? '개선안 (효과가 큰 순서)' : 'AI 활용 후보'} count={ideas.length}>
        <ul className="space-y-3">
          {ideas.map((s, i) => <IdeaCard key={s.title ?? s.task} n={i + 1} s={s} added={added.has(ideaKey(a.departmentId, s.task))} onAdd={() => onAdd(s)} />)}
        </ul>
      </Section>

      {(!!a.humanTasks?.length || !!humanIdeas.length) && (
        <Section title="사람이 계속 해야 하는 일" open={false}>
          <ul className="space-y-1 text-[13px]">
            {(a.humanTasks ?? humanIdeas.map((h) => ({ task: h.task, reason: h.how }))).map((h) => <li key={h.task}><b>{h.task}</b> — <span className="text-ink-2">{h.reason}</span></li>)}
          </ul>
        </Section>
      )}
      {!!a.ceoPoints?.length && (
        <Section title="대표님 보고·결정 포인트" count={a.ceoPoints.length}>
          <ul className="list-disc space-y-1 pl-5 text-[13.5px]">{a.ceoPoints.map((p) => <li key={p}>{p}</li>)}</ul>
        </Section>
      )}
      {!!a.questions?.length && (
        <Section title="부서에 확인할 질문" count={a.questions.length} open={false}>
          <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2">{a.questions.map((q) => <li key={q}>{q}</li>)}</ul>
        </Section>
      )}
    </Card>
  );
}

/** 개선안 한 장: 지금 → 바뀐 뒤, 방법, 시스템 설계·프롬프트, 실행 단계, 기대효과 */
function IdeaCard({ s, n, added, onAdd, dept }: { s: WorkIdeaSuggestion; n?: number; added: boolean; onAdd(): void; dept?: string }) {
  const { toast } = useStore();
  const rich = !!(s.asIs || s.toBe);
  return (
    <li className="rounded-xl border border-line p-3.5">
      <div className="flex flex-wrap items-start gap-2">
        {n != null && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12.5px] font-bold text-brand-ink">{n}</span>}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5">
            <Badge tone={levelTone(s.level)}>{LEVEL_LABEL[s.level]}</Badge>
            {s.approach && <Badge tone="note">{APPROACH_LABEL[s.approach]}</Badge>}
            {dept && <span className="text-[12.5px] font-semibold text-ink-3">{dept}</span>}
            <span className="text-[14.5px] font-bold">{s.title || s.task}</span>
          </p>
          {s.title && <p className="mt-0.5 text-[12.5px] text-ink-3">대상 업무: {s.task}</p>}
        </div>
        {added
          ? <span className="flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-ok"><Check size={14} />개선 목록에 있음</span>
          : <Button size="sm" className="shrink-0" onClick={onAdd}><Plus size={14} />개선 목록에 담기</Button>}
      </div>
      {rich && (
        <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg bg-sunken/70 px-3 py-2"><p className="text-[11.5px] font-bold text-ink-3">지금</p><p className="mt-0.5 text-[13px] leading-relaxed">{s.asIs}</p></div>
          <div className="rounded-lg bg-brand-soft/70 px-3 py-2"><p className="text-[11.5px] font-bold text-brand-ink">바뀐 뒤</p><p className="mt-0.5 text-[13px] leading-relaxed">{s.toBe}</p></div>
        </div>
      )}
      {s.existingFeature && <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-ok/10 px-3 py-2 text-[12.5px]"><Check size={13} className="mt-0.5 shrink-0 text-ok" /><span><b className="text-ok">이미 있는 기능으로 됩니다:</b> {s.existingFeature}</span></p>}
      <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{s.how}</p>
      {s.system && <p className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-sunken/50 px-3 py-2 text-[12.5px] leading-relaxed"><Wrench size={13} className="mt-0.5 shrink-0 text-brand-ink" /><span><b className="text-brand-ink">{rich ? '시스템 설계' : '시스템에 붙인다면'}</b> {s.system}</span></p>}
      {s.toolPrompt && (
        <div className="mt-1.5 rounded-lg border border-line bg-surface px-3 py-2">
          <p className="flex items-center gap-1 text-[12px] font-bold text-ink-3">바로 쓰는 프롬프트
            <button className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-semibold text-brand-ink hover:bg-sunken" onClick={() => void navigator.clipboard?.writeText(s.toolPrompt!).then(() => toast('프롬프트를 복사했습니다.'))}><Copy size={12} />복사</button>
          </p>
          <p className="mt-1 whitespace-pre-wrap text-[12.5px] text-ink-2">{s.toolPrompt}</p>
        </div>
      )}
      {!!s.steps?.length && (
        <div className="mt-2"><p className="text-[12px] font-bold text-ink-3">실행 단계</p><ol className="mt-0.5 list-decimal space-y-0.5 pl-5 text-[12.5px] text-ink-2">{s.steps.map((x) => <li key={x}>{x}</li>)}</ol></div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-3">
        {s.hoursSaved != null && <span><b className="text-ok">주 {hours(s.hoursSaved)} 절감</b>{s.savingsBasis ? ` (${s.savingsBasis})` : ''}</span>}
        {s.errorReduction && <span>실수 감소: {s.errorReduction}</span>}
        <span>효과 {GRADE_LABEL[s.impact]} · 만들기 어려움 {GRADE_LABEL[s.effort]}</span>
        {s.kpi && <span>성과 지표: {s.kpi}</span>}
        {s.risks && <span>주의: {s.risks}</span>}
      </div>
    </li>
  );
}

/* ───────────── 4주 업무 지도 ───────────── */

interface Ranked { deptId: string; s: WorkIdeaSuggestion; times: number; score: number; weekId: WeekId }

function rankIdeas(all: WorkAnalysis[]): Ranked[] {
  const m = new Map<string, Ranked>();
  for (const a of all) {
    for (const s of a.ideas) {
      if (s.level === 'human') continue;
      const k = ideaKey(a.departmentId, s.task);
      const t = a.recurring.find((r) => r.task === s.task)?.times ?? a.tasks?.find((x) => x.task === s.task)?.times ?? 1;
      const cur = m.get(k);
      if (cur) { cur.times += t; if (a.weekId > cur.weekId) { cur.s = s; cur.weekId = a.weekId; } } else m.set(k, { deptId: a.departmentId, s, times: t, score: 0, weekId: a.weekId });
    }
  }
  return [...m.values()].map((r) => ({ ...r, score: ideaScore(r.s, r.times) })).sort((a, b) => b.score - a.score);
}

/* ───────────── 개선 목록 ───────────── */

function IdeasView({ ideas, depts, onChange, onRemove }: { ideas: WorkIdea[]; depts: Department[]; onChange(i: WorkIdea): void; onRemove(id: string): void }) {
  const { toast } = useStore();
  const [status, setStatus] = useState<IdeaStatus | 'all'>('all');
  const name = (id: string) => depts.find((d) => d.id === id)?.name ?? '';
  const list = ideas.filter((i) => status === 'all' || i.status === status);
  const save = async (i: WorkIdea) => {
    onChange(i);
    try { onChange(await api.workmap.saveIdea(i)); } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
  };
  if (!ideas.length) return <Empty title="개선 목록이 비어 있습니다" icon={<Wrench size={22} />}>기간 분석이나 만들면 좋은 기능에서 [개선 목록에 담기]를 누르면 여기에 모입니다.</Empty>;
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-1">
        {[{ id: 'all' as const, label: '전체' }, ...IDEA_STATUS].map((s) => {
          const n = s.id === 'all' ? ideas.length : ideas.filter((i) => i.status === s.id).length;
          return <button key={s.id} onClick={() => setStatus(s.id)} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', status === s.id ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{s.label} {n}</button>;
        })}
      </div>
      <div className="space-y-3">
        {list.map((i) => (
          <Card key={i.id} className="p-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={levelTone(i.level)}>{LEVEL_LABEL[i.level]}</Badge>
              <span className="text-[12.5px] font-semibold text-ink-3">{name(i.departmentId)}</span>
              <span className="text-[15px] font-bold">{i.title || i.task}</span>
              {i.hoursSaved != null && <Badge tone="ok">주 {hours(i.hoursSaved)} 절감</Badge>}
              <div className="ml-auto flex items-center gap-1">
                <Select value={i.status} onChange={(e) => void save({ ...i, status: e.target.value as IdeaStatus })} className="!h-8 !w-auto text-[13px]" aria-label="진행 상태">
                  {IDEA_STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </Select>
                <button aria-label="목록에서 빼기" onClick={() => { if (confirm('개선 목록에서 뺄까요?')) void api.workmap.removeIdea(i.id).then(() => onRemove(i.id)).catch((e) => toast(e.message, 'error')); }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 hover:bg-sunken hover:text-danger"><Trash2 size={15} /></button>
              </div>
            </div>
            {i.title && <p className="mt-0.5 text-[12.5px] text-ink-3">대상 업무: {i.task}</p>}
            {(i.asIs || i.toBe) && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg bg-sunken/70 px-3 py-2"><p className="text-[11.5px] font-bold text-ink-3">지금</p><p className="mt-0.5 text-[13px]">{i.asIs}</p></div>
                <div className="rounded-lg bg-brand-soft/70 px-3 py-2"><p className="text-[11.5px] font-bold text-brand-ink">바뀐 뒤</p><p className="mt-0.5 text-[13px]">{i.toBe}</p></div>
              </div>
            )}
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{i.how}</p>
            {!!i.steps?.length && <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[12.5px] text-ink-2">{i.steps.map((x) => <li key={x}>{x}</li>)}</ol>}
            {i.kpi && <p className="mt-1 text-[12px] text-ink-3">성과 지표: {i.kpi}</p>}
            {i.system && <p className="mt-1 flex items-start gap-1.5 text-[12.5px] font-semibold text-brand-ink"><Wrench size={13} className="mt-0.5 shrink-0" />시스템에 붙인다면: {i.system}</p>}
            <NoteInput value={i.note} onSave={(note) => void save({ ...i, note })} />
          </Card>
        ))}
      </div>
    </>
  );
}

function NoteInput({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} placeholder="메모 (예: 다음 달 시범 적용, 견적부 김 과장과 협의)" className="mt-2 !h-9 text-[13px]" />;
}

/* ───────────── 대표님 보고서 ───────────── */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function reportHtml(all: WorkAnalysis[], period: string, features: WorkFeature[], depts: Department[], ideas: WorkIdea[]): string {
  const name = (id: string) => depts.find((d) => d.id === id)?.name ?? '';
  const ranked = rankIdeas(all).slice(0, 5);
  const reports = all.reduce((n, a) => n + a.reportCount, 0);
  const latestByDept = depts.map((d) => all.find((a) => a.departmentId === d.id)).filter(Boolean);
  const totalSave = Math.round(latestByDept.reduce((n, a) => n + (a!.hoursSavable ?? 0), 0) * 10) / 10;
  const deptRows = depts.map((d) => {
    const xs = all.filter((a) => a.departmentId === d.id);
    if (!xs.length) return '';
    const cur = xs[0];
    const top = catsOf(cur).slice(0, 3).map((c) => `${esc(c.name)} ${c.share ?? ''}%`).join(' · ');
    const best = rankIdeas(xs).slice(0, 2).map((r) => `<li><b>${esc(r.s.title || r.s.task)}</b>${r.s.hoursSaved != null ? ` <span class="ok">주 ${r.s.hoursSaved}시간 절감</span>` : ''} — ${esc(r.s.toBe || r.s.how)}</li>`).join('');
    const metrics = cur.replaceRate != null ? `<p class="kpi">AI 대체 가능 약 <b>${cur.replaceRate}%</b>${cur.hoursSavable != null ? ` · 절감 가능 주 <b>${cur.hoursSavable}시간</b>` : ''}${cur.hoursObserved ? ` (확인된 업무 주 ${cur.hoursObserved}시간)` : ''}</p>` : '';
    const issues = (cur.issues ?? []).slice(0, 2).map((x) => `<li>${esc(x.finding)} <span class="mut">— ${esc(x.impact)}</span></li>`).join('');
    const ceo = (cur.ceoPoints ?? []).map((x) => `<li>${esc(x)}</li>`).join('');
    return `<section><h3>${esc(d.name)}</h3><p class="mut">${top}</p>${metrics}<p>${esc(cur.summary)}</p>${issues ? `<p class="lbl">문제점</p><ul>${issues}</ul>` : ''}${best ? `<p class="lbl">먼저 할 개선</p><ul>${best}</ul>` : ''}${ceo ? `<p class="lbl">보고·결정 포인트</p><ul>${ceo}</ul>` : ''}</section>`;
  }).join('');
  const counts = IDEA_STATUS.map((s) => `${s.label} ${ideas.filter((i) => i.status === s.id).length}건`).join(' · ');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>부서 업무 분석 보고</title><style>
    body{font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#1d2430;max-width:760px;margin:32px auto;padding:0 24px;line-height:1.6;font-size:14px}
    h1{font-size:22px;margin:0}h2{font-size:16px;margin:28px 0 8px;border-bottom:2px solid #1d2430;padding-bottom:4px}h3{font-size:15px;margin:18px 0 2px}
    .mut{color:#6b7380;font-size:12.5px;margin:2px 0}ol,ul{padding-left:20px;margin:6px 0}li{margin:4px 0}.tag{display:inline-block;font-size:11.5px;font-weight:700;padding:1px 7px;border-radius:9px;background:#e8eefb;color:#2856b8;margin-right:4px}.tag.g{background:#f1ecfa;color:#6a3fb0}.ok{color:#1f8a5b;font-weight:700}.kpi{background:#f4f7fb;border-radius:8px;padding:8px 12px}.lbl{font-weight:700;font-size:13px;margin:8px 0 0}
    section{page-break-inside:avoid}@media print{body{margin:0}}
  </style></head><body>
    <h1>부서 업무 분석 보고</h1>
    <p class="mut">대상 기간 ${esc(period)} · 분석한 보고 ${reports}건 · ${new Date().toLocaleDateString('ko-KR')} 작성</p>
    <h2>요약: 먼저 바꿀 만한 일 ${ranked.length}가지</h2>
    ${totalSave ? `<p class="kpi">부서별 개선안을 모두 적용하면 <b>주 약 ${totalSave}시간</b>(월 약 ${Math.round(totalSave * 4.3)}시간)을 줄일 수 있는 것으로 추정됩니다.</p>` : ''}
    <ol>${ranked.map((r) => `<li><span class="tag">${LEVEL_LABEL[r.s.level]}</span>${r.s.approach ? `<span class="tag g">${APPROACH_LABEL[r.s.approach]}</span>` : ''}<b>${esc(name(r.deptId))} · ${esc(r.s.title || r.s.task)}</b>${r.s.hoursSaved != null ? ` <span class="ok">주 ${r.s.hoursSaved}시간 절감</span>` : ''}<br>${r.s.asIs ? `지금: ${esc(r.s.asIs)}<br>바뀐 뒤: ${esc(r.s.toBe ?? '')}` : esc(r.s.how)}${r.s.savingsBasis ? `<br><span class="mut">근거: ${esc(r.s.savingsBasis)}</span>` : ''}<br><span class="mut">효과 ${GRADE_LABEL[r.s.impact]} · 난이도 ${GRADE_LABEL[r.s.effort]}${r.s.kpi ? ` · 성과 지표: ${esc(r.s.kpi)}` : ''}</span></li>`).join('')}</ol>
    ${features.length ? `<h2>SD오피스에 만들면 좋은 기능</h2><ol>${features.map((f) => `<li><b>${esc(f.title)}</b> <span class="ok">주 ${f.hoursSaved}시간 절감</span> · 만들기 ${GRADE_LABEL[f.effort]}<br>${esc(f.does)}<br><span class="mut">${esc(f.departments.join(', '))}</span></li>`).join('')}</ol>` : ''}
    <h2>부서별 업무 구성</h2>${deptRows}
    <h2>개선 진행 현황</h2><p>${counts}</p>
    ${ideas.length ? `<ul>${ideas.map((i) => `<li>[${IDEA_STATUS.find((s) => s.id === i.status)?.label}] ${esc(name(i.departmentId))} · ${esc(i.task)}${i.note ? ` — ${esc(i.note)}` : ''}</li>`).join('')}</ul>` : ''}
    <p class="mut" style="margin-top:28px">※ 일일보고·주간 부서보고에 적힌 일을 바탕으로 분석했습니다. 업무 시간은 보고에 나온 횟수로 보수적으로 추정했습니다. 개인이 아니라 부서 단위 분석입니다.</p>
  </body></html>`;
}

function ReportModal({ all, label, features, depts, ideas, onClose }: { all: WorkAnalysis[]; label: string; features: WorkFeature[]; depts: Department[]; ideas: WorkIdea[]; onClose(): void }) {
  const html = useMemo(() => reportHtml(all, label, features, depts, ideas), [all, label, features, depts, ideas]);
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };
  return (
    <Modal open onClose={onClose} title="대표님 보고서" width={860}
      footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" onClick={print}><Printer size={15} />인쇄·PDF로 저장</Button></>}>
      <p className="mb-2 text-[12.5px] text-ink-3">{label} 분석과 개선 목록으로 만든 보고서입니다. [인쇄·PDF로 저장]에서 'PDF로 저장'을 고르면 파일로 받을 수 있습니다.</p>
      <iframe title="보고서 미리보기" srcDoc={html} className="h-[60vh] w-full rounded-lg border border-line bg-white" />
    </Modal>
  );
}
