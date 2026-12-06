import { Calculator, History, Plus, Printer, RotateCcw, Settings2, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageHeader } from '../components/AppShell';
import { Badge, Button, Card, cx, Empty, Field, IconButton, Input, Modal, Segmented, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import { memberOrder } from '../lib/derive';
import {
  COST_BASIS, DEFAULT_FINANCE, DEFAULT_NEWS_KEYWORDS, PRODUCTS, PROJECT_STATUS, REVENUE_MODE, STD_GROUPS, VALUE_SOURCE_LABEL, calc, canFeasibility, fid, maxLandFor, productOf, rowRevenue, rowTaxable, sensitivity, stdDefault, stdItemsFor, toPy,
  type CostBasis, type CostItem, type ProductType, type ValueSource, type FeasibilityData, type FeasibilityProject, type FeasibilitySettings, type Result, type RevenueRow,
} from '../lib/feasibility';
import { judge } from '../lib/feasibilityExport';
import { settingsChanged, useAppSettings } from '../lib/settings';
import { useStore } from '../state/store';
import { dateLabel, eok, Kpi, NumInput, pct, smallInput, STEPS, stepLabel, TONE_TEXT, won } from './feasibilityUi';
import { TrendsView } from './FeasibilityTrends';
import { ReportView } from './FeasibilityReport';
import { StartCard } from './FeasibilityStart';
import { NewsView } from './FeasibilityNews';

/**
 * 사업성 검토 (시행부서): 사업지별 매출 · 지출 · 손익 개략
 *  · 숫자를 바꾸면 결과가 바로 바뀐다. 계산은 정해진 공식만 (AI 없음)
 *  · 금액 단위 천원. 1억 = 100,000
 */


type MainView = 'list' | 'trends' | 'news';

export function FeasibilityPage() {
  const { me, toast } = useStore();
  const [s, setS] = useState<FeasibilitySettings | null>(null);
  const [list, setList] = useState<FeasibilityProject[] | null>(null);
  const [open, setOpen] = useState<FeasibilityProject | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [denied, setDenied] = useState(false);
  const [view, setView] = useState<MainView>('list');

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
      <ReportView key={open.id} initial={open} settings={s}
        onClose={() => { setOpen(null); void load(); }}
        onSaved={(p) => setList((l) => [p, ...(l ?? []).filter((x) => x.id !== p.id)])}
        onDeleted={() => { setOpen(null); void load(); }} />
    );
  }

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader title="사업성 검토" right={<Button onClick={() => setSettingsOpen(true)}><Settings2 size={15} />설정</Button>}>
        <span className="text-[13px] text-ink-3">사업수지 · 규모 · 주변 시세 · 시장 동향 · 뉴스</span>
        {api.mode === 'demo' && <Badge tone="note">체험판: 가상의 숫자</Badge>}
      </PageHeader>
      <div className="mb-4 overflow-x-auto scrollbar-thin">
        <Segmented<MainView> value={view} onChange={setView} options={[{ id: 'list', label: `사업 ${list.length}` }, { id: 'trends', label: '시장 동향' }, { id: 'news', label: '뉴스·법령' }]} />
      </div>
      {view === 'trends' && <TrendsView />}
      {view === 'news' && <NewsView />}
      {view === 'list' && (<>
        <StartCard settings={s} onCreated={(p) => { setList((l) => [p, ...(l ?? [])]); setOpen(p); }} />
        {list.length === 0
          ? <Empty title="아직 검토한 사업이 없습니다" icon={<Calculator size={28} />}>위에 주소를 넣고 [분석 시작]을 눌러 보세요.</Empty>
          : (
            <>
              <h2 className="mb-2 text-[15px] font-bold">검토한 사업 <span className="text-ink-3">{list.length}</span></h2>
              <div className="grid gap-3">{list.map((p) => <ProjectCard key={p.id} p={p} s={s} onOpen={() => setOpen(p)} />)}</div>
            </>
          )}
      </>)}
      {settingsOpen && <SettingsModal s={s} onClose={() => setSettingsOpen(false)} onSaved={(n) => { setS(n); setSettingsOpen(false); }} />}
    </div>
  );
}

function ProjectCard({ p, s, onOpen }: { p: FeasibilityProject; s: FeasibilitySettings; onOpen(): void }) {
  const r = useMemo(() => calc(p.data, { constructionMarginPct: s.constructionMarginPct ?? null }), [p.data, s.constructionMarginPct]);
  const j = judge(r.margin, s);
  const st = PROJECT_STATUS.find((x) => x.id === p.status);
  return (
    <Card onClick={onOpen} className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-bold">{p.name}</h3>
            {st && <Badge tone={st.tone}>{st.label}</Badge>}
            <Badge>{PRODUCTS.find((m) => m.id === productOf(p.data))?.label}</Badge>
            {(p.data.alts?.length ?? 0) > 0 && <Badge tone="note">비교안 {p.data.alts!.length + 1}개</Badge>}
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

export function Mini({ label, v }: { label: string; v: number }) {
  return (
    <div className="min-w-0 rounded-lg bg-sunken px-2.5 py-1.5">
      <div className="text-[11.5px] text-ink-3">{label}</div>
      <div className="truncate font-semibold tabular-nums">{eok(v)}</div>
    </div>
  );
}

/* ───────────── 숫자 칸 ───────────── */



/* ───────────── 개요 ───────────── */

export function OverviewTab({ p, r, setData, setMeta }: { p: FeasibilityProject; r: Result; setData(f: (d: FeasibilityData) => void): void; setMeta(x: Partial<FeasibilityProject>): void }) {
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

export function RevenueTab({ d, r, setData }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void }) {
  const setRow = (id: string, patch: Partial<RevenueRow>) => setData((x) => { x.rows = x.rows.map((row) => (row.id === id ? { ...row, ...patch, ...('price' in patch ? { src: 'input' as const } : {}) } : row)); });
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
        <div className="hidden grid-cols-[1.1fr_.8fr_.7fr_.7fr_.6fr_.9fr_1fr_1fr_.8fr_32px] gap-2 border-b border-line px-4 py-2 text-[12px] font-semibold text-ink-3 md:grid">
          <span>구분</span><span>타입</span><span className="text-right">전용㎡</span><span className="text-right">공급㎡</span><span className="text-right">세대수</span><span>단가 기준</span><span className="text-right">단가(천원)</span><span className="text-right">금액(천원)</span><span>부가세</span><span />
        </div>
        {d.rows.map((row) => (
          <div key={row.id} className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3 md:grid-cols-[1.1fr_.8fr_.7fr_.7fr_.6fr_.9fr_1fr_1fr_.8fr_32px] md:items-center md:py-2">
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
            <div className="flex flex-col items-end justify-center text-sm font-semibold tabular-nums md:text-right">{won(rowRevenue(row))}{row.src && row.src !== 'default' && <SrcTag src={row.src} />}</div>
            <LabeledMobile label="부가세">
              <select className={smallInput} value={row.vat ?? 'auto'} aria-label="부가세" onChange={(e) => setRow(row.id, { vat: e.target.value as RevenueRow['vat'] })}>
                <option value="auto">자동 ({rowTaxable({ ...row, vat: 'auto' }) ? '과세' : '면세'})</option><option value="yes">과세</option><option value="no">면세</option>
              </select>
            </LabeledMobile>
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

export function CostTab({ d, r, setData }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void }) {
  // 꺼 둔(빼 둔) 항목은 접어 두고, 누르면 펼친다
  const [showOff, setShowOff] = useState<Set<string>>(() => new Set());
  const setItem = (gid: string, iid: string, patch: Partial<CostItem>) => setData((x) => {
    const g = x.groups.find((y) => y.id === gid);
    if (g) g.items = g.items.map((i) => (i.id === iid ? { ...i, ...patch } : i));
  });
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
            {g.items.map((it, ii) => (it.on === false && !showOff.has(g.id) ? null : (
              <CostRow key={it.id} it={it} amount={gr.items[ii]?.amount ?? 0} formula={gr.items[ii]?.formula ?? ''} r={r}
                onChange={(patch) => setItem(g.id, it.id, patch)}
                onRemove={() => setData((x) => { x.groups[gi].items.splice(ii, 1); })} />
            )))}
            {g.items.some((i) => i.on === false) && (
              <button type="button" onClick={() => setShowOff((cur) => { const n = new Set(cur); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}
                className="w-full border-b border-line px-4 py-2 text-left text-[12.5px] text-ink-3 hover:bg-sunken hover:text-ink">
                {showOff.has(g.id) ? '빼 둔 항목 접기' : `빼 둔 항목 ${g.items.filter((i) => i.on === false).length}개 보기 (${g.items.filter((i) => i.on === false).map((i) => i.name).join(', ')})`}
              </button>
            )}
            <div className="px-4 py-2.5">
              <Button size="sm" tone="ghost" onClick={() => setData((x) => { x.groups[gi].items.push({ id: fid('ci'), name: '', basis: 'amount', value: 0, src: 'input' }); })}><Plus size={14} />항목 추가</Button>
            </div>
          </Card>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" onClick={() => setData((x) => { x.groups.push({ id: fid('cg'), name: '새 구분', items: [{ id: fid('ci'), name: '', basis: 'amount', value: 0, src: 'input' }] }); })}><Plus size={14} />구분 추가</Button>
      </div>
      <p className="text-[12px] text-ink-3">왼쪽 체크를 끄면 그 항목은 0으로 계산합니다. '공사비 소계 × 요율'은 공사비 구분의 합계에, '자동' 금융비는 아래 자금 구조에 따라 계산합니다. 새 사업의 기본 항목·요율은 [설정]에서 바꿉니다.</p>
    </div>
  );
}

export function CostRow({ it, amount, formula, r, onChange, onRemove }: { it: CostItem; amount: number; formula: string; r: Result; onChange(p: Partial<CostItem>): void; onRemove(): void }) {
  const rate = it.basis === 'land' || it.basis === 'revenue' || it.basis === 'construction';
  const auto = COST_BASIS.find((b) => b.id === it.basis)?.auto;
  const off = it.on === false;
  // 숫자를 고치면 '직접 입력'으로 표시
  const edit = (p: Partial<CostItem>) => onChange({ ...p, src: 'input' });
  return (
    <div className={cx('grid gap-2 border-b border-line px-4 py-2.5 md:grid-cols-[1.25fr_1.15fr_2.5fr_1fr_32px] md:items-start', off && 'bg-sunken/50')}>
      <div className="flex min-w-0 items-center gap-2">
        <input type="checkbox" checked={!off} onChange={(e) => onChange({ on: e.target.checked })} aria-label={`${it.name || '항목'} 수지표에 넣기`} className="h-4 w-4 shrink-0 accent-[var(--color-brand,#2856b8)]" />
        <input className={cx(smallInput, off && 'text-ink-3 line-through')} value={it.name} placeholder="항목 이름" aria-label="항목 이름" onChange={(e) => onChange({ name: e.target.value })} />
        {it.isLand && <Badge tone="note">토지</Badge>}
      </div>
      <select className={cx(smallInput, off && 'opacity-50')} value={it.basis} aria-label="계산 기준" onChange={(e) => onChange({ basis: e.target.value as CostBasis, ...(e.target.value === 'loan' ? { months: it.months ?? 14, draw: it.draw ?? 60 } : {}), ...(e.target.value === 'pf' ? { draw: it.draw ?? 60 } : {}) })}>
        {COST_BASIS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
      </select>
      <div className={cx('grid min-w-0 gap-2', off && 'pointer-events-none opacity-40', it.basis === 'loan' ? 'grid-cols-2 sm:grid-cols-[1.7fr_1fr_1fr_1fr]' : rate || it.basis === 'pf' ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
        {it.basis === 'amount' && <div className="col-span-2"><NumInput value={it.value} suffix="천원" onChange={(v) => edit({ value: v })} /></div>}
        {it.basis === 'gfa' && <><div className="col-span-2"><NumInput value={it.value} suffix="천원/평" onChange={(v) => edit({ value: v })} /></div><Hint>{r.gfaPy.toFixed(1)}평</Hint></>}
        {it.basis === 'units' && <><div className="col-span-2"><NumInput value={it.value} suffix="천원/세대" onChange={(v) => edit({ value: v })} /></div><Hint>{r.units}세대</Hint></>}
        {it.basis === 'qty' && <><NumInput value={it.qty} suffix="수량" onChange={(v) => edit({ qty: v })} /><div className="col-span-1 sm:col-span-2"><NumInput value={it.value} suffix="천원" onChange={(v) => edit({ value: v })} /></div></>}
        {rate && <><NumInput value={it.value} suffix="%" onChange={(v) => edit({ value: v })} /><NumInput value={it.apply ?? 100} suffix="적용%" onChange={(v) => edit({ apply: v })} /></>}
        {it.basis === 'loan' && <>
          <NumInput value={it.qty} suffix="원금" onChange={(v) => edit({ qty: v })} />
          <NumInput value={it.value} suffix="연%" onChange={(v) => edit({ value: v })} />
          <NumInput value={it.months} suffix="개월" onChange={(v) => edit({ months: v })} />
          <NumInput value={it.draw ?? 100} suffix="인출%" onChange={(v) => edit({ draw: v })} />
        </>}
        {auto && it.basis !== 'pf' && <div className="col-span-2 sm:col-span-1"><NumInput value={it.value} suffix="연%" onChange={(v) => edit({ value: v })} /></div>}
        {it.basis === 'pf' && <><NumInput value={it.value} suffix="연%" onChange={(v) => edit({ value: v })} /><NumInput value={it.draw ?? 60} suffix="인출%" onChange={(v) => edit({ draw: v })} /></>}
      </div>
      <div className="text-right">
        <div className={cx('text-sm font-semibold tabular-nums', off && 'text-ink-3')}>{won(amount)}</div>
        <div className="text-[11.5px] leading-snug text-ink-3">{formula}</div>
        {it.src && it.src !== 'default' && <SrcTag src={it.src} />}
        {it.note && <div className="text-[11.5px] leading-snug text-ink-3">{it.note}</div>}
      </div>
      <div className="flex justify-end">
        <IconButton label="항목 지우기" onClick={onRemove}><X size={16} /></IconButton>
      </div>
    </div>
  );
}

/** 값의 출처 작은 표시 */
export function SrcTag({ src }: { src: ValueSource }) {
  const tone = src === 'market' || src === 'public' ? 'bg-brand-soft text-brand-ink' : src === 'need' || src === 'est' ? 'bg-warn-soft text-warn' : src === 'scale' ? 'bg-ok-soft text-ok' : 'bg-sunken text-ink-3';
  return <span className={cx('mt-0.5 inline-block rounded px-1.5 text-[10.5px] font-semibold leading-[16px]', tone)}>{VALUE_SOURCE_LABEL[src]}</span>;
}

const Hint = ({ children }: { children: ReactNode }) => <span className="flex h-9 items-center text-[12px] text-ink-3">× {children}</span>;

/* ───────────── 결과·판단 ───────────── */

/** 지출 구성 색: 고정 순서 5개 + 기타 회색 (색약 구분 검사 통과) */
const SEG = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
const SEG_OTHER = '#8a8f98';

export function ResultTab({ d, r, settings }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings }) {
  const [target, setTarget] = useState(settings.good);
  const ml = useMemo(() => maxLandFor(d, target / 100), [d, target]);
  const grid = useMemo(() => sensitivity(d, STEPS), [d]);
  const sorted = [...r.groups].filter((g) => g.total > 0).sort((a, b) => b.total - a.total);
  const comp = sorted.length > 6 ? [...sorted.slice(0, 5), { id: 'etc', name: `기타 (${sorted.slice(5).map((g) => g.name).join('·')})`, total: sorted.slice(5).reduce((a, g) => a + g.total, 0), items: [] }] : sorted;
  const cellTone = (m: number | null) => (m == null ? '' : m * 100 >= settings.good ? 'bg-ok-soft text-ok font-semibold' : m * 100 >= settings.low ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger');
  return (
    <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
      <Card className="p-4 sm:p-5">
        <h3 className="mb-3 text-[15px] font-bold">지출 구성</h3>
        {/* 큰 순서 5개 + 기타 (색은 정해진 순서, 값은 옆 목록에 글자로) */}
        <div className="flex h-4 gap-[2px] overflow-hidden rounded-full bg-sunken">
          {comp.map((g, i) => r.cost > 0 && g.total > 0 && <div key={g.name} style={{ width: `${(g.total / r.cost) * 100}%`, background: SEG[i] ?? SEG_OTHER }} title={`${g.name} ${won(g.total)}`} />)}
        </div>
        <ul className="mt-3 grid gap-1.5 text-sm">
          {comp.map((g, i) => (
            <li key={g.name} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEG[i] ?? SEG_OTHER }} />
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

export function HistoryTab({ p, r, byName, onRestore }: { p: FeasibilityProject; r: Result; byName(id: string): string; onRestore(d: FeasibilityData): void }) {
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

export function SnapshotModal({ onClose, onSave, r }: { onClose(): void; onSave(note: string): void; r: Result }) {
  const [note, setNote] = useState('');
  return (
    <Modal open onClose={onClose} title="기록 남기기"
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" onClick={() => onSave(note.trim())}>저장하고 기록</Button></>}>
      <p className="mb-3 text-[13px] text-ink-3">지금 숫자(매출 {eok(r.revenue)} · 이익 {eok(r.profit)} · 수익률 {pct(r.margin)})를 기록으로 남깁니다.</p>
      <Field label="기록 이름"><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 1차 검토 / 토지가 협상 후 / 공사비 재견적" /></Field>
    </Modal>
  );
}

export function PrintModal({ html, onClose }: { html: string; onClose(): void }) {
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

type SetTab = 'basic' | 'items' | 'news' | 'people';

function SettingsModal({ s, onClose, onSaved }: { s: FeasibilitySettings; onClose(): void; onSaved(s: FeasibilitySettings): void }) {
  const { me, snap, toast } = useStore();
  const app = useAppSettings();
  const [tab, setTab] = useState<SetTab>('basic');
  const [v, setV] = useState<FeasibilitySettings>(() => structuredClone(s));
  const [prod, setProd] = useState<ProductType>('lh');
  const [find, setFind] = useState('');
  const [kw, setKw] = useState('');
  const [busy, setBusy] = useState(false);
  const fin = { ...DEFAULT_FINANCE, ...(v.finance ?? {}) };
  const setFin = (k: keyof typeof fin, x: number) => setV((cur) => ({ ...cur, finance: { ...(cur.finance ?? {}), [k]: x } }));
  const keywords = v.newsKeywords ?? DEFAULT_NEWS_KEYWORDS;
  const people = useMemo(() => (snap?.members ?? []).filter((m) => m.active && !m.isAdmin).sort(memberOrder(snap?.departments ?? [])), [snap]);
  const dept = (id: string | null) => snap?.departments.find((d) => d.id === id)?.name ?? '';
  const save = async () => {
    if (v.low > v.good) { toast('부족 기준이 양호 기준보다 클 수 없습니다.', 'error'); setTab('basic'); return; }
    setBusy(true);
    try {
      const n = await api.feasibility.saveSettings(v);
      if (me.isAdmin && app) settingsChanged({ ...app, feasibilityIds: n.memberIds });
      toast('저장했습니다. 항목 기본값은 새로 만드는 사업부터 적용됩니다.');
      onSaved(n);
    } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="사업성 검토 설정" width={720}
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>저장</Button></>}>
      <div className="mb-4 overflow-x-auto scrollbar-thin">
        <Segmented<SetTab> value={tab} onChange={setTab} options={[{ id: 'basic', label: '판정·자금' }, { id: 'items', label: '항목 기본값' }, { id: 'news', label: '뉴스 키워드' }, { id: 'people', label: '볼 수 있는 사람' }]} />
      </div>
      {tab === 'basic' && (
        <div className="grid gap-5">
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">판정 기준 (매출 대비 이익률)</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="양호 (이상)"><NumInput value={v.good} onChange={(x) => setV({ ...v, good: x })} suffix="%" /></Field>
              <Field label="부족 (미만)"><NumInput value={v.low} onChange={(x) => setV({ ...v, low: x })} suffix="%" /></Field>
            </div>
            <p className="mt-1 text-[12px] text-ink-3">공식 기준은 없습니다. 업계에서는 흔히 매출 대비 10%를 이야기합니다.</p>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">자금 구조 기본값 (새 사업)</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="자기자본 (토지비의)"><NumInput value={fin.equityPct} onChange={(x) => setFin('equityPct', x)} suffix="%" /></Field>
              <Field label="LH 토지확보지원금"><NumInput value={fin.landSupportPct} onChange={(x) => setFin('landSupportPct', x)} suffix="%" /></Field>
              <Field label="LH 공사 중 부족자금"><NumInput value={fin.gapPct} onChange={(x) => setFin('gapPct', x)} suffix="%" /></Field>
              <Field label="착공 전 기간"><NumInput value={fin.preMonths} onChange={(x) => setFin('preMonths', x)} suffix="개월" /></Field>
            </div>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">시공 이익률</p>
            <div className="max-w-[220px]"><NumInput value={v.constructionMarginPct ?? null} onChange={(x) => setV({ ...v, constructionMarginPct: x })} onEmpty={() => setV({ ...v, constructionMarginPct: null })} suffix="% (공사비의)" /></div>
            <p className="mt-1 text-[12px] text-ink-3">우리 회사가 시공도 하므로, 공사비 안의 시공 이익을 더해 <b>회사 전체 이익</b>을 보여 줍니다. 비우면 표시하지 않습니다.</p>
          </div>
        </div>
      )}
      {tab === 'items' && (
        <div>
          <div className="mb-3 overflow-x-auto scrollbar-thin"><Segmented<ProductType> value={prod} onChange={setProd} options={PRODUCTS.map((x) => ({ id: x.id, label: x.label }))} /></div>
          <p className="mb-2 text-[12.5px] text-ink-3">체크한 항목이 새 사업 수지표에 켜진 채로 들어갑니다. 값은 단가(천원)·요율(%)·금리(%)입니다. 이미 만든 사업은 바뀌지 않습니다.</p>
          <div className="max-h-[420px] overflow-y-auto rounded-lg border border-line scrollbar-thin">
            {STD_GROUPS.map((g) => {
              const items = stdItemsFor(prod).filter((i) => i.group === g.key);
              if (!items.length) return null;
              return (
                <div key={g.key}>
                  <div className="sticky top-0 bg-sunken px-3 py-1.5 text-[12px] font-bold text-ink-2">{g.name}</div>
                  {items.map((it) => {
                    const dv = stdDefault(it, prod, v);
                    const unit = it.basis === 'gfa' ? '천원/평' : it.basis === 'units' ? '천원/세대' : it.basis === 'amount' || it.basis === 'qty' ? '천원' : '%';
                    return (
                      <div key={it.key} className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-[13px] last:border-0">
                        <input type="checkbox" checked={dv.on} onChange={(e) => setV((cur) => ({ ...cur, itemsOn: { ...(cur.itemsOn ?? {}), [prod]: { ...(cur.itemsOn?.[prod] ?? {}), [it.key]: e.target.checked } } }))} aria-label={`${it.name} 기본으로 켜기`} />
                        <span className={cx('min-w-0 flex-1 truncate', !dv.on && 'text-ink-3')}>{it.name}</span>
                        {!it.extra?.isLand && <div className="w-[150px]"><NumInput value={dv.value} suffix={unit} onChange={(x) => setV((cur) => ({ ...cur, rates: { ...(cur.rates ?? {}), [`${prod}.${it.key}`]: x } }))} /></div>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {tab === 'news' && (
        <div>
          <p className="mb-2 text-[12.5px] text-ink-3">평일 아침 이 키워드로 뉴스를 모아 [뉴스·법령]에 올리고, 새 소식이 있는 날 8시 30분에 알림을 보냅니다.</p>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {keywords.map((k) => (
              <span key={k} className="flex items-center gap-1 rounded-full bg-sunken px-2.5 py-1 text-[13px]">{k}
                <button type="button" aria-label={`${k} 빼기`} onClick={() => setV({ ...v, newsKeywords: keywords.filter((x) => x !== k) })} className="text-ink-3 hover:text-danger"><X size={13} /></button>
              </span>
            ))}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const t = kw.trim(); if (t && !keywords.includes(t)) setV({ ...v, newsKeywords: [...keywords, t].slice(0, 20) }); setKw(''); }}>
            <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="키워드 추가 (예: 재건축 규제)" className="!h-9" />
            <Button type="submit" size="sm"><Plus size={14} />추가</Button>
          </form>
        </div>
      )}
      {tab === 'people' && (
        <div>
          <p className="mb-2 text-[12.5px] text-ink-3">관리자는 늘 볼 수 있습니다. 대표님을 포함해 여기서 체크한 사람만 메뉴가 보입니다. <b>이 목록은 관리자만 바꿀 수 있습니다.</b></p>
          {me.isAdmin ? (<>
            <div className="mb-2 flex items-center gap-2">
              <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="이름·부서로 찾기" className="!h-9" />
              <span className="shrink-0 text-[12.5px] font-semibold text-ink-2">지정 {v.memberIds.filter((id) => people.some((m) => m.id === id)).length}명</span>
            </div>
            <div className="max-h-[300px] overflow-y-auto rounded-lg border border-line scrollbar-thin">
              {people.filter((m) => !find.trim() || `${m.name} ${m.title} ${dept(m.departmentId)}`.includes(find.trim())).sort((a, b) => Number(s.memberIds.includes(b.id)) - Number(s.memberIds.includes(a.id))).map((m) => (
                <label key={m.id} className="flex cursor-pointer items-center gap-2.5 border-b border-line px-3 py-2 text-sm last:border-b-0 hover:bg-sunken">
                  <input type="checkbox" checked={v.memberIds.includes(m.id)} onChange={(e) => setV((cur) => ({ ...cur, memberIds: e.target.checked ? [...cur.memberIds, m.id] : cur.memberIds.filter((x) => x !== m.id) }))} />
                  <span className="font-semibold">{m.name}</span>
                  <span className="text-[12px] text-ink-3">{m.title} · {dept(m.departmentId)}</span>
                </label>
              ))}
            </div>
          </>) : (
            <p className="text-sm">{v.memberIds.map((id) => snap?.members.find((m) => m.id === id)?.name).filter(Boolean).join(', ') || '지정한 사람 없음'}</p>
          )}
        </div>
      )}
    </Modal>
  );
}
