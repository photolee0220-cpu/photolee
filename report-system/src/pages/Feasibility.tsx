import { ArrowLeft, Calculator, Download, History, Plus, Printer, RotateCcw, Save, Settings2, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageHeader } from '../components/AppShell';
import { Badge, Button, Card, cx, Empty, Field, IconButton, Input, Modal, Segmented, Select, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import { memberOrder } from '../lib/derive';
import {
  COST_BASIS, PROJECT_STATUS, REVENUE_MODE, blankData, calc, canFeasibility, fid, maxLandFor, rowRevenue, sensitivity, toPy,
  type CostBasis, type CostGroup, type CostItem, type FeasibilityData, type FeasibilityProject, type FeasibilitySettings, type ProjectStatus, type Result, type RevenueRow,
} from '../lib/feasibility';
import { exportFeasibilityExcel, feasibilitySummaryHtml, judge } from '../lib/feasibilityExport';
import { settingsChanged, useAppSettings } from '../lib/settings';
import { useStore } from '../state/store';

/**
 * 사업성 검토 (시행부서): 사업지별 매출 · 지출 · 손익 개략
 *  · 숫자를 바꾸면 결과가 바로 바뀐다. 계산은 정해진 공식만 (AI 없음)
 *  · 금액 단위 천원. 1억 = 100,000
 */

const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
const eok = (v: number) => `${(v / 100_000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
const pct = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(2)}%`);
const STEPS = [-0.1, -0.05, 0, 0.05, 0.1];
const stepLabel = (s: number) => (s === 0 ? '현재' : `${s > 0 ? '+' : ''}${Math.round(s * 100)}%`);
const dateLabel = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const TONE_TEXT = { ok: 'text-ok', warn: 'text-warn', danger: 'text-danger', neutral: 'text-ink-3' } as const;

type Tab = 'overview' | 'revenue' | 'cost' | 'result' | 'history';

export function FeasibilityPage() {
  const { me, toast } = useStore();
  const [s, setS] = useState<FeasibilitySettings | null>(null);
  const [list, setList] = useState<FeasibilityProject[] | null>(null);
  const [open, setOpen] = useState<FeasibilityProject | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      const st = await api.feasibility.settings();
      setS(st);
      if (!canFeasibility(me, st)) { setDenied(true); return; }
      setList(await api.feasibility.list());
    } catch (e) { toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error'); setList([]); }
  }, [me, toast]);
  useEffect(() => { void load(); }, [load]);

  if (denied) return <div className="mx-auto max-w-[1100px]"><PageHeader title="사업성 검토" /><Empty title="볼 수 있는 권한이 없습니다">관리자가 지정한 사람만 볼 수 있습니다.</Empty></div>;
  if (!s || !list) return <div className="flex justify-center py-20"><Spinner /></div>;

  if (open) {
    return (
      <Editor key={open.id || 'new'} initial={open} settings={s}
        onClose={() => { setOpen(null); void load(); }}
        onSaved={(p) => setList((l) => [p, ...(l ?? []).filter((x) => x.id !== p.id)])}
        onDeleted={() => { setOpen(null); void load(); }} />
    );
  }

  const newProject = () => setOpen({ id: '', name: '', status: 'review', memo: '', data: blankData(s.template), versions: [], createdBy: me.id, createdAt: '', updatedAt: '' });

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader title="사업성 검토"
        right={<>
          <Button onClick={() => setSettingsOpen(true)}><Settings2 size={15} />설정</Button>
          <Button tone="primary" onClick={newProject}><Plus size={15} />새 사업 검토</Button>
        </>}>
        <span className="text-[13px] text-ink-3">사업지별 매출 · 지출 · 손익 개략 검토 · 단위 천원</span>
        {api.mode === 'demo' && <Badge tone="note">체험판: 가상의 숫자</Badge>}
      </PageHeader>

      {list.length === 0
        ? <Empty title="아직 검토한 사업이 없습니다" icon={<Calculator size={28} />}>[새 사업 검토]로 시작하세요. 지출 항목은 신축매입약정 수지표(서식10) 틀로 채워져 있습니다.</Empty>
        : (
          <div className="grid gap-3">
            {list.map((p) => <ProjectCard key={p.id} p={p} s={s} onOpen={() => setOpen(p)} />)}
          </div>
        )}
      {settingsOpen && <SettingsModal s={s} onClose={() => setSettingsOpen(false)} onSaved={(n) => { setS(n); setSettingsOpen(false); }} />}
    </div>
  );
}

function ProjectCard({ p, s, onOpen }: { p: FeasibilityProject; s: FeasibilitySettings; onOpen(): void }) {
  const r = useMemo(() => calc(p.data), [p.data]);
  const j = judge(r.margin, s);
  const st = PROJECT_STATUS.find((x) => x.id === p.status);
  return (
    <Card onClick={onOpen} className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-bold">{p.name}</h3>
            {st && <Badge tone={st.tone}>{st.label}</Badge>}
            <Badge>{REVENUE_MODE.find((m) => m.id === p.data.mode)?.label}</Badge>
          </div>
          <p className="mt-1 text-[13px] text-ink-3">{p.data.address || '주소 미입력'} · {p.data.zoning || '용도지역 미입력'} · {r.units}세대 · 연면적 {r.gfaPy.toFixed(0)}평</p>
          {p.memo && <p className="mt-1 text-[13px] text-ink-2">{p.memo}</p>}
        </div>
        <div className="text-right">
          <div className={cx('text-[22px] font-bold tabular-nums', TONE_TEXT[j.tone])}>{pct(r.margin)}</div>
          <div className={cx('text-[12px] font-semibold', TONE_TEXT[j.tone])}>{j.label}</div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
        <Mini label="매출" v={r.revenue} />
        <Mini label="지출" v={r.cost} />
        <Mini label="사업이익" v={r.profit} />
      </div>
      <p className="mt-2 text-[12px] text-ink-3">수정 {dateLabel(p.updatedAt)} · 기록 {p.versions.length}개</p>
    </Card>
  );
}

function Mini({ label, v }: { label: string; v: number }) {
  return (
    <div className="min-w-0 rounded-lg bg-sunken px-2.5 py-1.5">
      <div className="text-[11.5px] text-ink-3">{label}</div>
      <div className="truncate font-semibold tabular-nums">{eok(v)}</div>
    </div>
  );
}

/* ───────────── 숫자 칸 ───────────── */

function NumInput({ value, onChange, className, placeholder, suffix }: { value: number | null | undefined; onChange(v: number): void; className?: string; placeholder?: string; suffix?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null || value === 0 ? (value === 0 && !placeholder ? '0' : '') : value.toLocaleString('ko-KR', { maximumFractionDigits: 4 }));
  return (
    <div className={cx('relative', className)}>
      <input
        inputMode="decimal" value={shown} placeholder={placeholder}
        onFocus={() => setText(value ? String(value) : '')}
        onBlur={() => setText(null)}
        onChange={(e) => { const t = e.target.value.replace(/[^0-9.\-]/g, ''); setText(t); const n = Number(t); onChange(Number.isFinite(n) ? n : 0); }}
        style={suffix ? { paddingRight: 14 + suffix.length * 11 } : undefined}
        className="h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-right text-sm tabular-nums text-ink transition-colors hover:border-line-strong focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10"
      />
      {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">{suffix}</span>}
    </div>
  );
}

const smallInput = 'h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-sm text-ink placeholder:text-ink-3 hover:border-line-strong focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10';

/* ───────────── 편집 화면 ───────────── */

function Editor({ initial, settings, onClose, onSaved, onDeleted }: {
  initial: FeasibilityProject; settings: FeasibilitySettings; onClose(): void; onSaved(p: FeasibilityProject): void; onDeleted(): void;
}) {
  const { me, snap, toast } = useStore();
  const [p, setP] = useState<FeasibilityProject>(initial);
  const [tab, setTab] = useState<Tab>(initial.id ? 'result' : 'overview');
  const [dirty, setDirty] = useState(!initial.id);
  const [busy, setBusy] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const r = useMemo(() => calc(p.data), [p.data]);
  const j = judge(r.margin, settings);
  const byName = useCallback((id: string) => snap?.members.find((m) => m.id === id)?.name ?? '알 수 없음', [snap]);

  const setData = (f: (d: FeasibilityData) => void) => {
    setP((cur) => { const d = structuredClone(cur.data); f(d); return { ...cur, data: d }; });
    setDirty(true);
  };
  const setMeta = (patch: Partial<FeasibilityProject>) => { setP((cur) => ({ ...cur, ...patch })); setDirty(true); };

  const save = async (withVersion?: string) => {
    if (!p.name.trim()) { toast('사업명을 입력해 주세요.', 'error'); setTab('overview'); return; }
    setBusy(true);
    try {
      const versions = withVersion != null
        ? [...p.versions, { id: fid('fv'), at: new Date().toISOString(), by: me.id, note: withVersion, revenue: r.revenue, cost: r.cost, profit: r.profit, margin: r.margin, data: structuredClone(p.data) }]
        : p.versions;
      const saved = await api.feasibility.save({ ...p, versions });
      setP(saved);
      setDirty(false);
      onSaved(saved);
      toast(withVersion != null ? '저장하고 기록을 남겼습니다.' : '저장했습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    finally { setBusy(false); }
  };

  const close = () => { if (dirty && !confirm('저장하지 않은 내용이 있습니다. 나갈까요?')) return; onClose(); };
  const remove = async () => {
    if (!p.id) { onClose(); return; }
    if (!confirm(`'${p.name}' 검토를 지울까요? 기록도 함께 지워집니다.`)) return;
    try { await api.feasibility.remove(p.id); toast('지웠습니다.'); onDeleted(); } catch (e) { toast(e instanceof Error ? e.message : '지우지 못했습니다.', 'error'); }
  };

  return (
    <div className="mx-auto max-w-[1100px]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button tone="ghost" onClick={close}><ArrowLeft size={16} />목록</Button>
        <div className="flex-1" />
        <Button onClick={() => void exportFeasibilityExcel(p, settings).catch(() => toast('엑셀을 만들지 못했습니다.', 'error'))}><Download size={15} />엑셀</Button>
        <Button onClick={() => setPrintOpen(true)}><Printer size={15} />1장 요약</Button>
        <Button onClick={() => setSnapOpen(true)} disabled={busy}><History size={15} />기록 남기기</Button>
        <Button tone="primary" onClick={() => void save()} disabled={busy || !dirty}><Save size={15} />{dirty ? '저장' : '저장됨'}</Button>
      </div>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <input value={p.name} onChange={(e) => setMeta({ name: e.target.value })} placeholder="사업명 (예: ○○동 오피스텔 신축)"
            className="min-w-0 flex-1 bg-transparent text-[17px] font-bold sm:text-[20px] placeholder:text-ink-3 focus:outline-none" />
          <Select value={p.status} onChange={(e) => setMeta({ status: e.target.value as ProjectStatus })} className="!h-9 !w-auto">
            {PROJECT_STATUS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </Select>
        </div>
        {/* 결과 요약: 어느 탭에서든 숫자가 바로 바뀐다 */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Kpi label="매출" v={won(r.revenue)} sub={eok(r.revenue)} />
          <Kpi label="지출" v={won(r.cost)} sub={eok(r.cost)} />
          <Kpi label="사업이익" v={won(r.profit)} sub={eok(r.profit)} tone={r.profit < 0 ? 'danger' : undefined} />
          <Kpi label="수익률 (이익 ÷ 매출)" v={pct(r.margin)} sub={j.label} tone={j.tone} />
        </div>
      </Card>

      <div className="mb-4 overflow-x-auto scrollbar-thin">
        <Segmented<Tab> value={tab} onChange={setTab} options={[
          { id: 'overview', label: '개요' }, { id: 'revenue', label: '매출' }, { id: 'cost', label: '지출' },
          { id: 'result', label: '결과·판단' }, { id: 'history', label: `기록 ${p.versions.length}` },
        ]} />
      </div>

      {tab === 'overview' && <OverviewTab p={p} r={r} setData={setData} setMeta={setMeta} />}
      {tab === 'revenue' && <RevenueTab d={p.data} r={r} setData={setData} />}
      {tab === 'cost' && <CostTab d={p.data} r={r} setData={setData} settings={settings} />}
      {tab === 'result' && <ResultTab d={p.data} r={r} settings={settings} />}
      {tab === 'history' && <HistoryTab p={p} r={r} byName={byName} onRestore={(d) => { setData((cur) => Object.assign(cur, structuredClone(d))); setTab('result'); toast('기록의 숫자를 불러왔습니다. [저장]을 눌러야 반영됩니다.'); }} />}

      <div className="mt-8 flex justify-end">
        <Button tone="ghost" onClick={() => void remove()} className="text-danger"><Trash2 size={15} />이 검토 지우기</Button>
      </div>

      {snapOpen && <SnapshotModal onClose={() => setSnapOpen(false)} onSave={(note) => { setSnapOpen(false); void save(note); }} r={r} />}
      {printOpen && <PrintModal html={feasibilitySummaryHtml(p, settings, byName)} onClose={() => setPrintOpen(false)} />}
    </div>
  );
}

function Kpi({ label, v, sub, tone }: { label: string; v: string; sub?: string; tone?: keyof typeof TONE_TEXT }) {
  return (
    <div className="min-w-0 rounded-xl bg-sunken px-3 py-2">
      <div className="text-[12px] text-ink-3">{label}</div>
      <div className={cx('truncate text-[18px] font-bold tabular-nums', tone && TONE_TEXT[tone])}>{v}</div>
      {sub && <div className={cx('text-[12px]', tone ? cx('font-semibold', TONE_TEXT[tone]) : 'text-ink-3')}>{sub}</div>}
    </div>
  );
}

/* ───────────── 개요 ───────────── */

function OverviewTab({ p, r, setData, setMeta }: { p: FeasibilityProject; r: Result; setData(f: (d: FeasibilityData) => void): void; setMeta(x: Partial<FeasibilityProject>): void }) {
  const d = p.data;
  const num = (k: keyof FeasibilityData, label: string, suffix?: string, hint?: string) => (
    <Field label={label} hint={hint}><NumInput value={d[k] as number} suffix={suffix} onChange={(v) => setData((x) => { (x[k] as number) = v; })} /></Field>
  );
  return (
    <Card className="p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="소재지"><input className={smallInput} value={d.address} onChange={(e) => setData((x) => { x.address = e.target.value; })} placeholder="서울 ○○구 ○○동 …" /></Field>
        <Field label="용도지역"><input className={smallInput} value={d.zoning} onChange={(e) => setData((x) => { x.zoning = e.target.value; })} placeholder="제3종일반주거지역" /></Field>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {num('landM2', '대지면적', '㎡', `${toPy(d.landM2).toFixed(2)}평`)}
        {num('donationM2', '기부채납', '㎡')}
        {num('coverage', '건폐율', '%')}
        {num('far', '용적률', '%')}
        {num('buildingM2', '건축면적', '㎡')}
        {num('aboveM2', '지상 연면적', '㎡')}
        {num('belowM2', '지하 연면적', '㎡')}
        <Field label="연면적 합계"><div className="flex h-9 items-center justify-end rounded-lg bg-sunken px-2.5 text-sm font-semibold tabular-nums">{r.gfaM2.toLocaleString()}㎡ · {r.gfaPy.toFixed(1)}평</div></Field>
        <Field label="규모"><input className={smallInput} value={d.scale} onChange={(e) => setData((x) => { x.scale = e.target.value; })} placeholder="지하1 / 지상8" /></Field>
        {num('parking', '주차', '대')}
        {num('months', '사업기간', '개월')}
        <Field label="세대수 (매출 표 합계)"><div className="flex h-9 items-center justify-end rounded-lg bg-sunken px-2.5 text-sm font-semibold tabular-nums">{r.units}세대</div></Field>
      </div>
      <div className="mt-4">
        <Field label="메모 (목록에 보입니다)"><textarea value={p.memo} onChange={(e) => setMeta({ memo: e.target.value })} rows={2} className={cx(smallInput, 'h-auto py-2')} placeholder="협상 상황, 확인할 점 …" /></Field>
      </div>
      <p className="mt-3 text-[12px] text-ink-3">연면적(평)은 공사비 '연면적 × 단가' 계산에, 세대수는 부담금 '세대수 × 단가' 계산에 쓰입니다.</p>
    </Card>
  );
}

/* ───────────── 매출 ───────────── */

function RevenueTab({ d, r, setData }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void }) {
  const setRow = (id: string, patch: Partial<RevenueRow>) => setData((x) => { x.rows = x.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)); });
  const overrideOn = d.revenueOverride != null;
  return (
    <div className="grid gap-4">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented value={d.mode} onChange={(v) => setData((x) => { x.mode = v; })} options={REVENUE_MODE.map((m) => ({ id: m.id, label: m.label }))} />
          <span className="text-[12.5px] text-ink-3">{d.mode === 'lh' ? 'LH 감정평가형은 감정가 총액을 아래 [매출 합계 직접 입력]에 넣으면 됩니다.' : '분양평당 단가 × 공급면적(평) × 세대수, 또는 호당 금액 × 세대수로 계산합니다.'}</span>
        </div>
      </Card>

      <Card className="p-0">
        <div className="hidden grid-cols-[1.1fr_.8fr_.7fr_.7fr_.6fr_.9fr_1fr_1fr_32px] gap-2 border-b border-line px-4 py-2 text-[12px] font-semibold text-ink-3 md:grid">
          <span>구분</span><span>타입</span><span className="text-right">전용㎡</span><span className="text-right">공급㎡</span><span className="text-right">세대수</span><span>단가 기준</span><span className="text-right">단가(천원)</span><span className="text-right">금액(천원)</span><span />
        </div>
        {d.rows.map((row) => (
          <div key={row.id} className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3 md:grid-cols-[1.1fr_.8fr_.7fr_.7fr_.6fr_.9fr_1fr_1fr_32px] md:items-center md:py-2">
            <input className={smallInput} value={row.kind} placeholder="오피스텔" aria-label="구분" onChange={(e) => setRow(row.id, { kind: e.target.value })} />
            <input className={smallInput} value={row.type} placeholder="28A" aria-label="타입" onChange={(e) => setRow(row.id, { type: e.target.value })} />
            <LabeledMobile label="전용㎡"><NumInput value={row.exclusiveM2} onChange={(v) => setRow(row.id, { exclusiveM2: v })} /></LabeledMobile>
            <LabeledMobile label={`공급㎡ (${toPy(row.supplyM2).toFixed(1)}평)`}><NumInput value={row.supplyM2} onChange={(v) => setRow(row.id, { supplyM2: v })} /></LabeledMobile>
            <LabeledMobile label="세대수"><NumInput value={row.count} onChange={(v) => setRow(row.id, { count: v })} /></LabeledMobile>
            <LabeledMobile label="단가 기준">
              <select className={smallInput} value={row.priceMode} onChange={(e) => setRow(row.id, { priceMode: e.target.value as RevenueRow['priceMode'] })}>
                <option value="unit">호당 금액</option><option value="pyeong">분양평당</option>
              </select>
            </LabeledMobile>
            <LabeledMobile label="단가(천원)"><NumInput value={row.price} onChange={(v) => setRow(row.id, { price: v })} /></LabeledMobile>
            <div className="flex items-center justify-end text-sm font-semibold tabular-nums md:block md:text-right">{won(rowRevenue(row))}</div>
            <div className="col-span-2 flex justify-end md:col-span-1">
              <IconButton label="이 줄 지우기" onClick={() => setData((x) => { x.rows = x.rows.filter((y) => y.id !== row.id); })}><X size={16} /></IconButton>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Button size="sm" onClick={() => setData((x) => { x.rows.push({ id: fid('rv'), kind: '', type: '', exclusiveM2: 0, supplyM2: 0, count: 0, priceMode: x.mode === 'sale' ? 'pyeong' : 'unit', price: 0 }); })}><Plus size={14} />타입 추가</Button>
          <span className="text-sm">합계 <b className="tabular-nums">{r.units}세대 · {won(r.rowRevenue)}</b></span>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <Toggle checked={overrideOn} onChange={(v) => setData((x) => { x.revenueOverride = v ? (x.revenueOverride ?? r.rowRevenue) : null; })} label="매출 합계 직접 입력 (LH 감정가 총액 등)" />
        {overrideOn && (
          <div className="mt-3 max-w-[320px]">
            <NumInput value={d.revenueOverride} onChange={(v) => setData((x) => { x.revenueOverride = v; })} suffix="천원" />
            <p className="mt-1 text-[12px] text-ink-3">{eok(d.revenueOverride ?? 0)} · 이 금액이 매출로 쓰입니다 (위 표 합계 대신)</p>
          </div>
        )}
      </Card>
    </div>
  );
}

function LabeledMobile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="mb-1 block text-[11.5px] text-ink-3 md:hidden">{label}</span>
      {children}
    </div>
  );
}

/* ───────────── 지출 ───────────── */

function CostTab({ d, r, setData, settings }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void; settings: FeasibilitySettings }) {
  const { toast } = useStore();
  const setItem = (gid: string, iid: string, patch: Partial<CostItem>) => setData((x) => {
    const g = x.groups.find((y) => y.id === gid);
    if (g) g.items = g.items.map((i) => (i.id === iid ? { ...i, ...patch } : i));
  });
  const saveTemplate = async () => {
    if (!confirm('지금 지출 항목·단가 구성을 새 사업의 기본 틀로 저장할까요? (부지매입비·대출 원금 같은 금액은 0으로 비웁니다)')) return;
    const template: CostGroup[] = structuredClone(d.groups).map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, ...(i.isLand || i.basis === 'amount' ? { value: 0 } : {}), ...(i.basis === 'loan' || i.basis === 'qty' ? { qty: 0 } : {}) })) }));
    try { await api.feasibility.saveSettings({ ...settings, template }); toast('새 사업의 기본 틀로 저장했습니다.'); } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
  };
  return (
    <div className="grid gap-4">
      {d.groups.map((g, gi) => {
        const gr = r.groups[gi];
        return (
          <Card key={g.id} className="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <input value={g.name} onChange={(e) => setData((x) => { x.groups[gi].name = e.target.value; })} className="min-w-0 flex-1 bg-transparent text-[15px] font-bold focus:outline-none" aria-label="구분 이름" />
              {g.isConstruction && <Badge tone="brand">공사비 소계 기준</Badge>}
              <span className="text-sm font-semibold tabular-nums">{won(gr.total)}</span>
              <span className="w-12 text-right text-[12px] text-ink-3">{r.cost ? ((gr.total / r.cost) * 100).toFixed(1) : 0}%</span>
              <IconButton label="구분 지우기" onClick={() => { if (confirm(`'${g.name}' 구분과 항목을 모두 지울까요?`)) setData((x) => { x.groups.splice(gi, 1); }); }}><Trash2 size={15} /></IconButton>
            </div>
            {g.items.map((it, ii) => (
              <CostRow key={it.id} it={it} amount={gr.items[ii]?.amount ?? 0} formula={gr.items[ii]?.formula ?? ''} r={r}
                onChange={(patch) => setItem(g.id, it.id, patch)}
                onRemove={() => setData((x) => { x.groups[gi].items.splice(ii, 1); })} />
            ))}
            <div className="px-4 py-2.5">
              <Button size="sm" tone="ghost" onClick={() => setData((x) => { x.groups[gi].items.push({ id: fid('ci'), name: '', basis: 'amount', value: 0 }); })}><Plus size={14} />항목 추가</Button>
            </div>
          </Card>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" onClick={() => setData((x) => { x.groups.push({ id: fid('cg'), name: '새 구분', items: [{ id: fid('ci'), name: '', basis: 'amount', value: 0 }] }); })}><Plus size={14} />구분 추가</Button>
        <Button size="sm" tone="ghost" onClick={() => void saveTemplate()}><Save size={14} />이 구성을 새 사업 기본 틀로</Button>
      </div>
      <p className="text-[12px] text-ink-3">계산 기준을 바꾸면 입력 칸이 바뀝니다. '공사비 소계 × 요율'은 공사비 구분의 합계에 곱합니다. 토지매입비는 '부지매입비' 항목(토지 표시)의 금액입니다.</p>
    </div>
  );
}

function CostRow({ it, amount, formula, r, onChange, onRemove }: { it: CostItem; amount: number; formula: string; r: Result; onChange(p: Partial<CostItem>): void; onRemove(): void }) {
  const rate = it.basis === 'land' || it.basis === 'revenue' || it.basis === 'construction';
  return (
    <div className="grid gap-2 border-b border-line px-4 py-3 md:grid-cols-[1.2fr_1.15fr_2.6fr_1fr_32px] md:items-start">
      <div className="flex items-center gap-1.5">
        <input className={smallInput} value={it.name} placeholder="항목 이름" aria-label="항목 이름" onChange={(e) => onChange({ name: e.target.value })} />
        {it.isLand && <Badge tone="note">토지</Badge>}
      </div>
      <select className={smallInput} value={it.basis} aria-label="계산 기준" onChange={(e) => onChange({ basis: e.target.value as CostBasis, ...(e.target.value === 'loan' ? { months: it.months ?? 14, draw: it.draw ?? 60 } : {}) })}>
        {COST_BASIS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
      </select>
      <div className={cx('grid min-w-0 gap-2', it.basis === 'loan' ? 'grid-cols-2 sm:grid-cols-[1.7fr_1fr_1fr_1fr]' : rate ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
        {it.basis === 'amount' && <div className="col-span-2"><NumInput value={it.value} suffix="천원" onChange={(v) => onChange({ value: v })} /></div>}
        {it.basis === 'gfa' && <><div className="col-span-2"><NumInput value={it.value} suffix="천원/평" onChange={(v) => onChange({ value: v })} /></div><Hint>{r.gfaPy.toFixed(1)}평</Hint></>}
        {it.basis === 'units' && <><div className="col-span-2"><NumInput value={it.value} suffix="천원/세대" onChange={(v) => onChange({ value: v })} /></div><Hint>{r.units}세대</Hint></>}
        {it.basis === 'qty' && <><NumInput value={it.qty} suffix="수량" onChange={(v) => onChange({ qty: v })} /><div className="col-span-1 sm:col-span-2"><NumInput value={it.value} suffix="천원" onChange={(v) => onChange({ value: v })} /></div></>}
        {rate && <><NumInput value={it.value} suffix="%" onChange={(v) => onChange({ value: v })} /><NumInput value={it.apply ?? 100} suffix="적용%" onChange={(v) => onChange({ apply: v })} /></>}
        {it.basis === 'loan' && <>
 <NumInput value={it.qty} suffix="원금" onChange={(v) => onChange({ qty: v })} />
          <NumInput value={it.value} suffix="연%" onChange={(v) => onChange({ value: v })} />
          <NumInput value={it.months} suffix="개월" onChange={(v) => onChange({ months: v })} />
          <NumInput value={it.draw ?? 100} suffix="인출%" onChange={(v) => onChange({ draw: v })} />
        </>}
      </div>
      <div className="text-right">
        <div className="text-sm font-semibold tabular-nums">{won(amount)}</div>
        <div className="text-[11.5px] leading-snug text-ink-3">{formula}</div>
        {it.note && <div className="text-[11.5px] leading-snug text-ink-3">{it.note}</div>}
      </div>
      <div className="flex justify-end">
        <IconButton label="항목 지우기" onClick={onRemove}><X size={16} /></IconButton>
      </div>
    </div>
  );
}

const Hint = ({ children }: { children: ReactNode }) => <span className="flex h-9 items-center text-[12px] text-ink-3">× {children}</span>;

/* ───────────── 결과·판단 ───────────── */

const BAR = ['bg-brand', 'bg-ok', 'bg-warn', 'bg-[#7c5cc4]', 'bg-[#c2410c]', 'bg-ink-3', 'bg-[#0e7490]', 'bg-danger'];

function ResultTab({ d, r, settings }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings }) {
  const [target, setTarget] = useState(settings.good);
  const ml = useMemo(() => maxLandFor(d, target / 100), [d, target]);
  const grid = useMemo(() => sensitivity(d, STEPS), [d]);
  const cellTone = (m: number | null) => (m == null ? '' : m * 100 >= settings.good ? 'bg-ok-soft text-ok font-semibold' : m * 100 >= settings.low ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger');
  return (
    <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
      <Card className="p-4 sm:p-5">
        <h3 className="mb-3 text-[15px] font-bold">지출 구성</h3>
        <div className="flex h-4 overflow-hidden rounded-full bg-sunken">
          {r.groups.map((g, i) => r.cost > 0 && g.total > 0 && <div key={g.id} className={BAR[i % BAR.length]} style={{ width: `${(g.total / r.cost) * 100}%` }} title={g.name} />)}
        </div>
        <ul className="mt-3 grid gap-1.5 text-sm">
          {r.groups.map((g, i) => (
            <li key={g.id} className="flex items-center gap-2">
              <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', BAR[i % BAR.length])} />
              <span className="min-w-0 flex-1 truncate">{g.name}</span>
              <span className="tabular-nums">{won(g.total)}</span>
              <span className="w-12 text-right text-[12px] text-ink-3">{r.cost ? ((g.total / r.cost) * 100).toFixed(1) : 0}%</span>
            </li>
          ))}
          <li className="flex items-center gap-2 border-t border-line pt-1.5 font-semibold"><span className="flex-1">합계</span><span className="tabular-nums">{won(r.cost)}</span><span className="w-12" /></li>
        </ul>
        <p className="mt-3 text-[12px] text-ink-3">매출 대비 토지비 {r.revenue ? ((r.land / r.revenue) * 100).toFixed(1) : '-'}% · 공사비 {r.revenue ? ((r.construction / r.revenue) * 100).toFixed(1) : '-'}% · 공사비 평당 {r.gfaPy ? won(r.construction / r.gfaPy) : '-'}</p>
      </Card>

      <Card className="p-4 sm:p-5">
        <h3 className="mb-1 text-[15px] font-bold">토지가 역산</h3>
        <p className="mb-3 text-[12.5px] text-ink-3">목표 수익률이 나오려면 토지를 얼마 이하로 사야 하는지 계산합니다. 취득세처럼 토지비에 따라 바뀌는 항목도 함께 반영됩니다.</p>
        <div className="flex items-center gap-2">
          <span className="text-sm">목표 수익률</span>
          <NumInput value={target} onChange={setTarget} suffix="%" className="w-28" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Kpi label="지금 토지매입비" v={won(r.land)} sub={eok(r.land)} />
          <Kpi label={`수익률 ${target}% 최대 토지가`} v={ml == null ? '-' : won(ml)} sub={ml == null ? '매출을 먼저 입력' : eok(ml)} tone={ml == null ? undefined : ml >= r.land ? 'ok' : 'danger'} />
        </div>
        {ml != null && (
          <p className={cx('mt-3 text-sm font-semibold', ml >= r.land ? 'text-ok' : 'text-danger')}>
            {ml >= r.land ? `지금 가격보다 ${won(ml - r.land)} (${eok(ml - r.land)}) 더 줘도 목표 수익률이 나옵니다.` : `목표 수익률을 맞추려면 토지가를 ${won(r.land - ml)} (${eok(r.land - ml)}) 낮춰야 합니다.`}
          </p>
        )}
        {r.landPy > 0 && ml != null && <p className="mt-1 text-[12px] text-ink-3">대지 평당: 지금 {won(r.land / r.landPy)} → 최대 {won(ml / r.landPy)}</p>}
      </Card>

      <Card className="p-4 sm:p-5 lg:col-span-2">
        <h3 className="mb-1 text-[15px] font-bold">민감도: 토지비 · 공사비가 바뀌면 수익률은?</h3>
        <p className="mb-3 text-[12.5px] text-ink-3">초록 {settings.good}% 이상 · 노랑 {settings.low}~{settings.good}% · 빨강 {settings.low}% 미만</p>
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[520px] border-separate border-spacing-1 text-sm">
            <thead>
              <tr><th className="text-left text-[12px] font-semibold text-ink-3">공사비 ↓ / 토지비 →</th>{STEPS.map((s) => <th key={s} className="text-right text-[12px] font-semibold text-ink-3">{stepLabel(s)}</th>)}</tr>
            </thead>
            <tbody>
              {grid.map((row, i) => (
                <tr key={i}>
                  <th className="text-left text-[12.5px] font-semibold">{stepLabel(STEPS[i])}</th>
                  {row.map((m, k) => <td key={k} className={cx('rounded-md px-2 py-1.5 text-right tabular-nums', cellTone(m), i === 2 && k === 2 && 'ring-2 ring-ink/30')}>{pct(m)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ───────────── 기록 ───────────── */

function HistoryTab({ p, r, byName, onRestore }: { p: FeasibilityProject; r: Result; byName(id: string): string; onRestore(d: FeasibilityData): void }) {
  const vs = [...p.versions].reverse();
  if (!vs.length) return <Empty title="남긴 기록이 없습니다" icon={<History size={26} />}>숫자를 바꿔 볼 때마다 위의 [기록 남기기]로 '1차 검토', '토지가 협상 후'처럼 남겨 두면 나중에 비교할 수 있습니다.</Empty>;
  const delta = (now: number, then: number) => { const x = now - then; return x === 0 ? '' : `${x > 0 ? '+' : ''}${won(x)}`; };
  return (
    <div className="grid gap-3">
      <p className="text-[12.5px] text-ink-3">각 기록의 숫자와 지금 화면의 차이를 보여 줍니다. [불러오기]를 누르면 그때 숫자로 되돌립니다.</p>
      {vs.map((v) => (
        <Card key={v.id} className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-[15px]">{v.note || '기록'}</b>
            <span className="text-[12.5px] text-ink-3">{dateLabel(v.at)} · {byName(v.by)}</span>
            <div className="flex-1" />
            <Button size="sm" onClick={() => { if (confirm(`'${v.note || '기록'}' 때 숫자로 되돌릴까요? 지금 화면의 숫자는 바뀝니다.`)) onRestore(v.data); }}><RotateCcw size={14} />불러오기</Button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
            <VCell label="매출" v={won(v.revenue)} d={delta(r.revenue, v.revenue)} />
            <VCell label="지출" v={won(v.cost)} d={delta(r.cost, v.cost)} />
            <VCell label="사업이익" v={won(v.profit)} d={delta(r.profit, v.profit)} />
            <VCell label="수익률" v={pct(v.margin)} d={v.margin != null && r.margin != null && Math.abs(r.margin - v.margin) > 1e-6 ? `지금 ${pct(r.margin)}` : ''} />
          </div>
        </Card>
      ))}
    </div>
  );
}

const VCell = ({ label, v, d }: { label: string; v: string; d: string }) => (
  <div className="min-w-0 rounded-lg bg-sunken px-2.5 py-1.5">
    <div className="text-[11.5px] text-ink-3">{label}</div>
    <div className="truncate font-semibold tabular-nums">{v}</div>
    {d && <div className="truncate text-[11.5px] text-ink-3">지금과 차이 {d.startsWith('지금') ? d.slice(3) : d}</div>}
  </div>
);

function SnapshotModal({ onClose, onSave, r }: { onClose(): void; onSave(note: string): void; r: Result }) {
  const [note, setNote] = useState('');
  return (
    <Modal open onClose={onClose} title="기록 남기기"
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" onClick={() => onSave(note.trim())}>저장하고 기록</Button></>}>
      <p className="mb-3 text-[13px] text-ink-3">지금 숫자(매출 {eok(r.revenue)} · 이익 {eok(r.profit)} · 수익률 {pct(r.margin)})를 기록으로 남깁니다.</p>
      <Field label="기록 이름"><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 1차 검토 / 토지가 협상 후 / 공사비 재견적" /></Field>
    </Modal>
  );
}

function PrintModal({ html, onClose }: { html: string; onClose(): void }) {
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };
  return (
    <Modal open onClose={onClose} title="1장 요약 (대표님 보고용)" width={860}
      footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" onClick={print}><Printer size={15} />인쇄·PDF로 저장</Button></>}>
      <iframe title="1장 요약" srcDoc={html} className="h-[65vh] w-full rounded-lg border border-line bg-white" />
    </Modal>
  );
}

/* ───────────── 설정 ───────────── */

function SettingsModal({ s, onClose, onSaved }: { s: FeasibilitySettings; onClose(): void; onSaved(s: FeasibilitySettings): void }) {
  const { me, snap, toast } = useStore();
  const app = useAppSettings();
  const [good, setGood] = useState(s.good);
  const [low, setLow] = useState(s.low);
  const [ids, setIds] = useState<string[]>(s.memberIds);
  const [resetTemplate, setResetTemplate] = useState(false);
  const [busy, setBusy] = useState(false);
  const people = useMemo(() => (snap?.members ?? []).filter((m) => m.active && !m.isCeo && !m.isAdmin).sort(memberOrder(snap?.departments ?? [])), [snap]);
  const dept = (id: string | null) => snap?.departments.find((d) => d.id === id)?.name ?? '';
  const save = async () => {
    if (low > good) { toast('부족 기준이 양호 기준보다 클 수 없습니다.', 'error'); return; }
    setBusy(true);
    try {
      const n = await api.feasibility.saveSettings({ memberIds: ids, good, low, template: resetTemplate ? null : s.template });
      if (me.isAdmin && app) settingsChanged({ ...app, feasibilityIds: n.memberIds });
      toast('저장했습니다.');
      onSaved(n);
    } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="사업성 검토 설정" width={560}
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>저장</Button></>}>
      <div className="grid gap-5">
        <div>
          <p className="mb-2 text-[13px] font-semibold text-ink-2">판정 기준 (수익률 = 사업이익 ÷ 매출)</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="양호 (이상)"><NumInput value={good} onChange={setGood} suffix="%" /></Field>
            <Field label="부족 (미만)"><NumInput value={low} onChange={setLow} suffix="%" /></Field>
          </div>
        </div>
        <div>
          <p className="mb-1 text-[13px] font-semibold text-ink-2">새 사업 기본 지출 틀</p>
          <p className="text-[12.5px] text-ink-3">{s.template ? '저장한 틀을 쓰고 있습니다. (지출 탭의 [이 구성을 새 사업 기본 틀로])' : '기본 틀(신축매입약정 수지표 서식10)을 쓰고 있습니다.'}</p>
          {s.template && <div className="mt-2"><Toggle checked={resetTemplate} onChange={setResetTemplate} label="기본 틀(서식10)로 되돌리기" /></div>}
        </div>
        <div>
          <p className="mb-1 text-[13px] font-semibold text-ink-2">볼 수 있는 사람</p>
          <p className="mb-2 text-[12.5px] text-ink-3">대표님·관리자는 늘 볼 수 있습니다. 토지가·수지 같은 민감한 숫자라 다른 직원에게는 메뉴도 보이지 않습니다.</p>
          {me.isAdmin ? (
            <div className="max-h-[260px] overflow-y-auto rounded-lg border border-line scrollbar-thin">
              {people.map((m) => (
                <label key={m.id} className="flex cursor-pointer items-center gap-2.5 border-b border-line px-3 py-2 text-sm last:border-b-0 hover:bg-sunken">
                  <input type="checkbox" checked={ids.includes(m.id)} onChange={(e) => setIds((cur) => (e.target.checked ? [...cur, m.id] : cur.filter((x) => x !== m.id)))} />
                  <span className="font-semibold">{m.name}</span>
                  <span className="text-[12px] text-ink-3">{m.title} · {dept(m.departmentId)}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm">{ids.map((id) => snap?.members.find((m) => m.id === id)?.name).filter(Boolean).join(', ') || '지정한 사람 없음'} <span className="text-[12px] text-ink-3">(관리자가 바꿀 수 있습니다)</span></p>
          )}
        </div>
      </div>
    </Modal>
  );
}
