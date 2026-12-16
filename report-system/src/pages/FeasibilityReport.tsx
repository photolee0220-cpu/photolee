import { ArrowLeft, ChevronDown, Download, FileText, History, Printer, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Card, cx, Field, Select, Toggle } from '../components/ui';
import { api } from '../lib/client';
import {
  DEFAULT_BUILD_PY, DEFAULT_FINANCE, DEFAULT_TARGET, PRODUCTS, isLhProduct, requiredInputs, PROJECT_STATUS, VALUE_SOURCE_LABEL, calc, fid, maxLandFor, missingInputs, productLabel, productOf, rowIsRetail, toPy,
  type FeasibilityData, type FeasibilityProject, type FeasibilitySettings, type ProjectStatus, type Result,
} from '../lib/feasibility';
import { switchProduct } from '../lib/feasibilityProduct';
import { computeScale } from '../lib/siteScale';
import { exportFeasibilityExcel, judge } from '../lib/feasibilityExport';
import { feasibilityReportHtml } from '../lib/feasibilityReport';
import { applyMarketPrices, gapText, gapTone, marketGaps, referenceValues } from '../lib/market';
import logoUrl from '../assets/logo.png';
import { useStore } from '../state/store';
import { CostTab, HistoryTab, PrintModal, ResultTab, RevenueTab, RoleChip, SnapshotModal, SrcTag } from './Feasibility';
import { MarketTab } from './FeasibilityMarket';
import { ScaleTab } from './FeasibilityScale';
import { SiteMap } from './SiteMap';
import { NumInput, TONE_TEXT, eok, pct, smallInput, won } from './feasibilityUi';

/**
 * 사업성 검토 결과 (보고서 시트): 요약 · 사업수지표 · 규모·토지 · 주변 시세 · A/B 비교 · 기록
 *  · 사업수지표가 중심. 숫자를 바꾸면 오른쪽 결과가 바로 바뀐다
 *  · 비교안(B안·C안)은 사업 안에 같이 저장한다
 */

type Sheet = 'scale' | 'market' | 'proforma' | 'summary' | 'history';

export function ReportView({ initial, settings, onClose, onSaved, onDeleted }: {
  initial: FeasibilityProject; settings: FeasibilitySettings; onClose(): void; onSaved(p: FeasibilityProject): void; onDeleted(): void;
}) {
  const { me, snap, toast } = useStore();
  const [p, setP] = useState<FeasibilityProject>(initial);
  const [sheet, setSheet] = useState<Sheet>(() => (missingInputs(initial.data).includes('land') && initial.data.site ? 'scale' : 'proforma'));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);
  const [printKind, setPrintKind] = useState<'full' | 'proforma' | null>(null);
  const d = p.data;
  const opts = { constructionMarginPct: settings.constructionMarginPct ?? null };
  const r = useMemo(() => calc(d, opts), [d, opts.constructionMarginPct]); // eslint-disable-line react-hooks/exhaustive-deps
  const byName = useCallback((id: string) => snap?.members.find((m) => m.id === id)?.name ?? '알 수 없음', [snap]);

  const edit = (f: (d: FeasibilityData) => void, quiet = false) => {
    setP((prev) => { const root = structuredClone(prev.data); f(root); return { ...prev, data: root }; });
    if (!quiet) setDirty(true);
  };
  const setData = (f: (d: FeasibilityData) => void) => edit(f);
  const setQuiet = useCallback((f: (d: FeasibilityData) => void) => edit(f, true), []); // eslint-disable-line react-hooks/exhaustive-deps
  const setMeta = (patch: Partial<FeasibilityProject>) => { setP((x) => ({ ...x, ...patch })); setDirty(true); };

  const save = async (withVersion?: string) => {
    if (!p.name.trim()) { toast('사업명을 입력해 주세요.', 'error'); return; }
    setBusy(true);
    try {
      const base = calc(p.data, opts);
      const versions = withVersion != null
        ? [...p.versions, { id: fid('fv'), at: new Date().toISOString(), by: me.id, note: withVersion, revenue: base.revenue, cost: base.cost, profit: base.profit, margin: base.margin, data: structuredClone(p.data) }]
        : p.versions;
      const saved = await api.feasibility.save({ ...p, versions });
      setP(saved); setDirty(false); onSaved(saved);
      toast(withVersion != null ? '저장하고 기록을 남겼습니다.' : '저장했습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    finally { setBusy(false); }
  };
  const close = () => { if (dirty && !confirm('저장하지 않은 내용이 있습니다. 나갈까요?')) return; onClose(); };
  const remove = async () => {
    if (!confirm(`'${p.name}' 검토를 지울까요? 비교안과 기록도 함께 지워집니다.`)) return;
    try { await api.feasibility.remove(p.id); toast('지웠습니다.'); onDeleted(); } catch (e) { toast(e instanceof Error ? e.message : '지우지 못했습니다.', 'error'); }
  };

  const SHEETS: { id: Sheet; label: string }[] = [
    { id: 'scale', label: '① 규모·토지' }, { id: 'market', label: '② 주변 시세' }, { id: 'proforma', label: '③ 사업수지표' },
    { id: 'summary', label: '④ 요약' }, { id: 'history', label: `기록 ${p.versions.length || ''}`.trim() },
  ];
  const withPanel = sheet === 'summary' || sheet === 'proforma';
  const excel = () => void exportFeasibilityExcel(p, settings).catch(() => toast('엑셀을 만들지 못했습니다.', 'error'));

  return (
    <div className="mx-auto max-w-[1240px]">
      {/* 머리: 사업명 · 상태 · 버튼 */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button tone="ghost" onClick={close}><ArrowLeft size={16} />목록</Button>
        <div className="flex-1" />
        <Button onClick={() => setPrintKind('full')}><Printer size={15} /><span className="hidden sm:inline">보고서 PDF</span></Button>
        <Button onClick={() => setPrintKind('proforma')}><FileText size={15} /><span className="hidden sm:inline">수지표 PDF</span></Button>
        <Button onClick={excel}><Download size={15} /><span className="hidden sm:inline">엑셀</span></Button>
        <Button onClick={() => setSnapOpen(true)} disabled={busy}><History size={15} /><span className="hidden sm:inline">기록 남기기</span></Button>
        <Button tone="primary" onClick={() => void save()} disabled={busy || !dirty}><Save size={15} />{dirty ? '저장' : '저장됨'}</Button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={p.name} onChange={(e) => setMeta({ name: e.target.value })} placeholder="사업명" aria-label="사업명"
          className="min-w-0 flex-1 bg-transparent text-[20px] font-extrabold tracking-[-0.02em] placeholder:text-ink-3 focus:outline-none sm:text-[24px]" />
        <Select value={p.status} onChange={(e) => setMeta({ status: e.target.value as ProjectStatus })} className="!h-9 !w-auto" aria-label="상태">
          {PROJECT_STATUS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </Select>
      </div>
      <p className="mb-3 text-[13px] text-ink-3">{d.address || '주소 없음'} · {productLabel(productOf(d))} · 단위 천원</p>

      {/* 시트 */}
      <div className="sticky top-14 z-20 -mx-4 mb-4 overflow-x-auto border-b border-line bg-bg/95 px-4 backdrop-blur scrollbar-thin lg:top-0 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
        <div className="flex gap-1" role="tablist" aria-label="보고서 시트">
          {SHEETS.map((t) => (
            <button key={t.id} role="tab" aria-selected={sheet === t.id} onClick={() => setSheet(t.id)}
              className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-[14px] font-semibold transition-colors', sheet === t.id ? 'border-brand text-ink' : 'border-transparent text-ink-3 hover:text-ink')}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className={cx(withPanel && 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px] [&>*]:min-w-0')}>
        {withPanel && <div className="lg:order-2"><ResultPanel d={d} r={r} settings={settings} onSheet={setSheet} /></div>}
        <div className="lg:order-1">
          {sheet === 'summary' && <SummarySheet d={d} r={r} settings={settings} onPrint={setPrintKind} onExcel={excel} />}
          {sheet === 'proforma' && <ProformaSheet d={d} r={r} setData={setData} onSheet={setSheet} settings={settings} />}
          {sheet === 'scale' && <ScaleTab d={d} setData={setData} onApplied={() => setSheet('market')} />}
          {sheet === 'market' && <MarketTab d={d} setQuiet={setQuiet} setData={setData} />}
          {sheet === 'history' && <HistoryTab p={p} r={r} byName={byName} onRestore={(x) => { setP((prev) => ({ ...prev, data: structuredClone(x) })); setDirty(true); setSheet('proforma'); toast('기록의 숫자를 불러왔습니다. [저장]을 눌러야 반영됩니다.'); }} />}
        </div>
      </div>

      <div className="mt-10 flex justify-end">
        <Button tone="ghost" onClick={() => void remove()} className="text-danger"><Trash2 size={15} />이 검토 지우기</Button>
      </div>
      {snapOpen && <SnapshotModal onClose={() => setSnapOpen(false)} onSave={(note) => { setSnapOpen(false); void save(note); }} r={r} />}
      {printKind && <PrintModal title={printKind === 'full' ? '사업성 검토 보고서 (A4 가로)' : '사업수지표 (A4 가로)'} html={feasibilityReportHtml(p, settings, { kind: printKind, byName, author: me.name, logoUrl: new URL(logoUrl, window.location.href).href })} onClose={() => setPrintKind(null)} />}
    </div>
  );
}

/* ───────────── 오른쪽 결과 (항상 보임) ───────────── */

function ResultPanel({ d, r, settings, onSheet }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings; onSheet(s: Sheet): void }) {
  const j = judge(r.margin, settings);
  const target = settings.target ?? DEFAULT_TARGET;
  const ml = useMemo(() => maxLandFor(d, target / 100), [d, target]);
  const landGap = marketGaps(d, d.market ?? null).find((g) => g.key === 'land');
  const miss = missingInputs(d);
  return (
    <Card className="p-4 lg:sticky lg:top-16">
      {miss.length > 0 && (
        <button type="button" onClick={() => onSheet('proforma')} className="mb-3 w-full rounded-lg bg-warn-soft px-3 py-2 text-left text-[12.5px] font-semibold text-warn">
          입력 필요: {miss.map((m) => (m === 'land' ? '토지 매입가' : productOf(d) === 'lh_appr' ? '감정가 단가 (주변 시세)' : productOf(d) === 'church' ? '매출 금액' : '분양가')).join(' · ')} — 아래 결과는 아직 의미가 없습니다
        </button>
      )}
      <div className="flex items-baseline justify-between">
        <span className="text-[12.5px] font-semibold text-ink-3">수익률 (매출 대비)</span>
        <span className={cx('rounded-full px-2 py-0.5 text-[11.5px] font-bold', j.tone === 'ok' ? 'bg-ok-soft text-ok' : j.tone === 'warn' ? 'bg-warn-soft text-warn' : j.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-sunken text-ink-3')}>{j.label}</span>
      </div>
      <div className={cx('mt-1 text-[34px] font-extrabold leading-none tracking-[-0.03em] tabular-nums', TONE_TEXT[j.tone])}>{pct(r.margin)}</div>
      <div className="mt-1 text-[12px] text-ink-3">기준: {settings.good}% 이상 양호 · {settings.low}% 미만 부족</div>

      {miss.length > 0 ? (
        <dl className="mt-4 grid gap-1.5 text-[13.5px]">
          <Line k="지금까지 지출" v={r.cost} />
          <div className="flex justify-between text-ink-3"><dt>사업이익 · 수익률</dt><dd>입력 후 계산</dd></div>
        </dl>
      ) : (<>
      <dl className="mt-4 grid gap-1.5 text-[13.5px]">
        <Line k="매출" v={r.revenue} sub={r.vat > 0 ? `부가세 ${eok(r.vat)} 제외` : undefined} />
        <Line k="지출" v={r.cost} />
        <Line k="사업이익 (시행)" v={r.profit} strong tone={r.profit < 0 ? 'danger' : undefined} />
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[12.5px]">
        <div className="rounded-lg bg-sunken px-2.5 py-1.5"><div className="text-ink-3">총사업비 대비</div><b className="tabular-nums">{pct(r.costReturn)}</b></div>
        <div className="rounded-lg bg-sunken px-2.5 py-1.5"><div className="text-ink-3">자기자본 대비</div><b className="tabular-nums">{pct(r.roe)}</b><div className="text-[11px] text-ink-3">자기자본 {eok(r.equity)}</div></div>
      </div>

      <div className="mt-4 border-t border-line pt-3">
        {r.companyProfit != null ? (
          <dl className="grid gap-1.5 text-[13.5px]">
            <Line k={`시공이익 (공사비 ${settings.constructionMarginPct}%)`} v={r.constructionProfit ?? 0} />
            <Line k="회사 전체 이익" v={r.companyProfit} strong tone={r.companyProfit < 0 ? 'danger' : 'ok'} />
          </dl>
        ) : <p className="text-[12px] text-ink-3">[설정]에서 시공 이익률을 넣으면 <b>회사 전체 이익(시행+시공)</b>이 보입니다.</p>}
      </div>

      <div className="mt-4 border-t border-line pt-3 text-[13px]">
        <div className="flex items-center justify-between"><span className="text-ink-3">목표 {target}% 토지가 한도</span><b className="tabular-nums">{ml == null ? '-' : eok(ml)}</b></div>
        {ml != null && r.landPy > 0 && <div className="flex items-center justify-between text-[12px] text-ink-3"><span>대지 평당</span><span className="tabular-nums">{Math.round(ml / r.landPy / 10).toLocaleString()}만원</span></div>}
        {ml != null && r.land > 0 && <p className={cx('mt-0.5 text-[12px] font-semibold', ml >= r.land ? 'text-ok' : 'text-danger')}>{ml >= r.land ? `지금보다 ${eok(ml - r.land)} 여유` : `${eok(r.land - ml)} 낮춰야 목표 수익률`}</p>}
        {landGap && landGap.gap != null && (
          <button type="button" onClick={() => onSheet('market')} className="mt-2 flex w-full items-center justify-between rounded-lg bg-sunken px-2.5 py-1.5 text-left hover:bg-line/60">
            <span className="text-ink-3">토지가 vs 주변 시세</span>
            <b className={cx('tabular-nums', TONE_TEXT[gapTone(landGap.gap)])}>{gapText(landGap.gap)}</b>
          </button>
        )}
      </div>
      </>)}
    </Card>
  );
}

function Line({ k, v, sub, strong, tone }: { k: string; v: number; sub?: string; strong?: boolean; tone?: 'ok' | 'danger' }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-ink-2">{k}{sub && <span className="ml-1 text-[11px] text-ink-3">({sub})</span>}</dt>
      <dd className={cx('tabular-nums', strong && 'text-[15px] font-bold', tone && TONE_TEXT[tone])}>{eok(v)}<span className="ml-1.5 text-[11px] font-normal text-ink-3">{won(v)}</span></dd>
    </div>
  );
}

/* ───────────── 사업수지표 ───────────── */

function Section({ no, title, right, children, open: start = true }: { no: string; title: string; right?: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="mb-5">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mb-2 flex w-full items-center gap-2 text-left">
        <span className="text-[13px] font-bold text-brand">{no}</span>
        <h3 className="text-[16px] font-extrabold tracking-[-0.01em]">{title}</h3>
        <div className="flex-1" />
        {right}
        <ChevronDown size={16} className={cx('text-ink-3 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && children}
    </section>
  );
}

/** 사업수지 유형 탭: LH 연동형 · LH 감정평가형 · 일반 분양 · 상가 · 교회 (매출만 바뀌고 지출은 같이 씀) */
function ProductTabs({ d, setData, settings }: { d: FeasibilityData; setData(f: (d: FeasibilityData) => void): void; settings: FeasibilitySettings }) {
  const cur = productOf(d);
  const tab = PRODUCTS.some((p) => p.id === cur) ? cur : 'sale';
  const info = PRODUCTS.find((p) => p.id === tab)!;
  return (
    <div className="mb-4">
      <div role="tablist" aria-label="사업수지 유형" className="flex gap-1 overflow-x-auto rounded-xl bg-sunken p-1 scrollbar-thin">
        {PRODUCTS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={tab === p.id} onClick={() => { if (p.id !== tab) setData((x) => switchProduct(x, p.id, settings)); }}
            className={cx('flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-[13.5px] font-bold transition-colors', tab === p.id ? 'bg-surface text-ink shadow-card' : 'text-ink-3 hover:text-ink')}>
            {p.label}{p.draft && <span className="ml-1 text-[10.5px] font-semibold text-ink-3">양식 대기</span>}
          </button>
        ))}
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-3">
        {isLhProduct(tab) && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-ink">LH 매입약정 기준</span>}
        <span>{info.desc} · 지출 항목·토지가·공사비는 유형을 바꿔도 그대로입니다</span>
      </p>
      {info.draft && (
        <p className="mt-2 rounded-lg border border-warn/40 bg-warn-soft/50 px-3 py-2 text-[12.5px] text-ink-2">
          <b>{info.label} 수지표 양식을 받으면 그 양식의 항목에 맞춰 바꿉니다.</b> 지금은 {tab === 'shop' ? '호실(층)별 면적·분양평당 단가로 매출을 넣어' : '매출 금액을 직접 넣어'} 계산합니다.
        </p>
      )}
    </div>
  );
}

function ProformaSheet({ d, r, setData, onSheet, settings }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void; onSheet(s: Sheet): void; settings: FeasibilitySettings }) {
  const product = productOf(d);
  const fin = d.finance ?? { ...DEFAULT_FINANCE };
  const setFin = (k: keyof typeof fin, v: number) => setData((x) => { x.finance = { ...(x.finance ?? { ...DEFAULT_FINANCE }), [k]: v }; });
  const legacyFinance = d.groups.some((g) => g.items.some((i) => i.on !== false && (i.basis === 'bridge' || i.basis === 'pf' || i.basis === 'lhLand' || i.basis === 'lhGap')));
  const sc = d.site ? computeScale(d.site.scale) : null;
  const m2 = (v: number) => `${v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}㎡ (${toPy(v).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평)`;
  return (
    <div>
      <ProductTabs d={d} setData={setData} settings={settings} />
      <CoreInputs d={d} r={r} setData={setData} />

      <Section no="Ⅰ" title="수입" right={<span className="text-[13px] font-bold tabular-nums">{eok(r.revenue)}</span>}>
        {r.lh && <LhRevenueCard d={d} r={r} setData={setData} />}
        <RevenueTab d={d} r={r} setData={setData} />
        {d.overrideSrc && d.overrideSrc !== 'need' && d.revenueOverride != null && !r.lh && <p className="mt-2 text-[12px] text-ink-3">매출 합계 출처: <SrcTag src={d.overrideSrc} /> {d.overrideSrc === 'est' ? '예전에 추정한 값입니다. 실제 값으로 바꿔 주세요.' : VALUE_SOURCE_LABEL[d.overrideSrc]}</p>}
        <Card className="mt-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle checked={d.vatOn ?? (d.product ? d.product !== 'lh' : false)} onChange={(v) => setData((x) => { x.vatOn = v; })} label={<>부가세 계산 <span className="text-ink-3">오피스텔·상가·85㎡ 초과 주택의 건물분 10%를 매출에서 뺌</span></>} />
          </div>
          <dl className="mt-3 grid gap-1 text-[13px] sm:max-w-[460px]">
            <div className="flex justify-between"><dt className="text-ink-3">매출 합계 (부가세 포함)</dt><dd className="tabular-nums">{won(r.grossRevenue)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-3">과세 분양가 · 건물분 {Math.round(r.buildingRatio * 100)}%</dt><dd className="tabular-nums">{won(r.taxableRevenue)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-3">부가세 (건물분 × 10/110)</dt><dd className="tabular-nums">− {won(r.vat)}</dd></div>
            <div className="flex justify-between border-t border-line pt-1 font-bold"><dt>매출</dt><dd className="tabular-nums">{won(r.revenue)}</dd></div>
          </dl>
          <p className="mt-2 text-[11.5px] text-ink-3">토지와 전용 85㎡ 이하 주택은 면세입니다. 건물분 비율은 공사비 ÷ (토지비 + 공사비)로 나눴습니다. 실제 안분은 세무 확인이 필요합니다.</p>
        </Card>
      </Section>

      <Section no="Ⅱ" title="지출" right={<span className="text-[13px] font-bold tabular-nums">{eok(r.cost)}</span>}>
        {legacyFinance && (
          <Card className="mb-3 p-4">
            <p className="mb-2 text-[13px] font-bold">자금 구조 <span className="font-normal text-ink-3">(예전 방식 금융비 항목에 쓰임 — 새 사업은 대출금액·금리로 계산)</span></p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="자기자본 (토지비의)"><NumInput value={fin.equityPct} suffix="%" onChange={(v) => setFin('equityPct', v)} /></Field>
              {product === 'lh' && <Field label="LH 토지확보지원금"><NumInput value={fin.landSupportPct} suffix="%" onChange={(v) => setFin('landSupportPct', v)} /></Field>}
              {product === 'lh' && <Field label="공사 중 부족자금 (공사비의)"><NumInput value={fin.gapPct} suffix="%" onChange={(v) => setFin('gapPct', v)} /></Field>}
            </div>
          </Card>
        )}
        <CostTab d={d} r={r} setData={setData} />
      </Section>

      <Section no="Ⅲ" title="손익">
        <Card className="p-0">
          <table className="w-full text-[14px]">
            <tbody>
              <PlRow k="매출 (부가세 제외)" v={r.revenue} />
              <PlRow k="지출 (총사업비)" v={r.cost} />
              <PlRow k="사업이익 (시행)" v={r.profit} strong />
              <PlRow k="매출 대비 이익률" text={pct(r.margin)} />
              <PlRow k="총사업비 대비 이익률" text={pct(r.costReturn)} />
              {r.constructionProfit != null && <PlRow k="시공이익" v={r.constructionProfit} />}
              {r.companyProfit != null && <PlRow k="회사 전체 이익 (시행 + 시공)" v={r.companyProfit} strong />}
            </tbody>
          </table>
        </Card>
      </Section>

      <Section no="Ⅳ" title="사업 개요" open={false} right={<span className="text-[12.5px] text-ink-3">{d.zoning || '용도지역 —'} · 대지 {toPy(d.landM2).toFixed(0)}평 · 연면적 {r.gfaPy.toFixed(0)}평 · {r.units}세대</span>}>
        <Card className="p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="대지면적" hint={`${toPy(d.landM2).toFixed(1)}평`}><NumInput value={d.landM2} suffix="㎡" onChange={(v) => setData((x) => { x.landM2 = v; })} /></Field>
            <Field label="지상 연면적" hint={`${toPy(d.aboveM2).toFixed(1)}평`}><NumInput value={d.aboveM2} suffix="㎡" onChange={(v) => setData((x) => { x.aboveM2 = v; })} /></Field>
            <Field label="지하 연면적" hint={`${toPy(d.belowM2).toFixed(1)}평`}><NumInput value={d.belowM2} suffix="㎡" onChange={(v) => setData((x) => { x.belowM2 = v; })} /></Field>
            <Field label="근생 면적 (LH 제외)"><NumInput value={d.retailM2 ?? 0} suffix="㎡" onChange={(v) => setData((x) => { x.retailM2 = v; })} /></Field>
            <Field label="착공 전 기간 (인허가)"><NumInput value={d.preMonths ?? DEFAULT_FINANCE.preMonths} suffix="개월" onChange={(v) => setData((x) => { x.preMonths = v; })} /></Field>
            <Field label="용도지역"><input className={smallInput} value={d.zoning} onChange={(e) => setData((x) => { x.zoning = e.target.value; })} /></Field>
            <Field label="주소"><input className={smallInput} value={d.address} onChange={(e) => setData((x) => { x.address = e.target.value; })} /></Field>
          </div>
        </Card>
      </Section>

      <Section no="Ⅴ" title="규모 검토" open={false} right={<span className="text-[12.5px] text-ink-3">{d.scale || '—'} · 건폐율 {d.coverage}% · 용적률 {d.far}%</span>}>
        <Card className="p-4">
          {sc && d.site ? (
            <dl className="grid gap-x-6 gap-y-1 text-[13.5px] sm:grid-cols-2">
              {([
                ['대지면적', m2(d.site.scale.landM2)], ['제척부지 (도로·기부채납)', d.site.scale.lossM2 ? m2(d.site.scale.lossM2) : '없음'], ['실사용 대지', m2(sc.netLandM2)],
                ['용도지역', d.site.scale.zoning || '확인 필요'], ['건폐율 / 용적률', `${sc.appliedCov.toFixed(1)}% / ${sc.appliedFar.toFixed(1)}%`], ['건축면적', m2(sc.buildingM2)],
                ['지상 연면적', m2(sc.aboveM2)], ['지하 연면적', m2(sc.belowM2)], ['전체 연면적', m2(sc.totalM2)],
                ['층수', `지하 ${d.site.scale.basements}층 / 지상 ${sc.floorsAbove}층${d.site.scale.floorsWanted ? ` (최대 ${sc.maxFloorsAbove}층)` : ''}`], ['세대수', `${sc.units}세대`], ['주차', `법정 ${sc.parkingNeed}대`],
              ] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-line py-1"><dt className="text-ink-3">{k}</dt><dd className="text-right font-semibold tabular-nums">{v}</dd></div>)}
            </dl>
          ) : <p className="text-[13px] text-ink-3">주소로 토지 정보를 찾으면 규모 검토 결과가 여기에 요약됩니다.</p>}
          <p className="mt-2 text-[12px] text-ink-3">층수·지하·제척부지는 <button type="button" className="font-semibold text-brand hover:underline" onClick={() => onSheet('scale')}>① 규모·토지</button>에서 바꾸고 [수지표에 반영]을 누릅니다.</p>
        </Card>
      </Section>
    </div>
  );
}

/** LH 매출 = 토지 감정가 + 건물값 (자동) */
function LhRevenueCard({ d, r, setData }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void }) {
  const lh = r.lh!;
  const row = (k: string, v: number, f?: string, strong?: boolean) => (
    <tr className={cx('border-b border-line last:border-0', strong && 'bg-sunken/60 font-bold')}>
      <td className="px-4 py-1.5">{k}</td><td className="px-2 py-1.5 text-[12px] text-ink-3">{f}</td><td className="px-4 py-1.5 text-right tabular-nums">{won(v)}</td>
    </tr>
  );
  return (
    <Card className="mb-3 p-0">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <b className="text-[14px]">LH 매입가 (자동 계산)</b>
        <span className="text-[12px] text-ink-3">토지 감정가 + 건물값 · LH 공사비연동형 매뉴얼 개략 (조정률 없음)</span>
        <div className="flex-1" />
        <Toggle checked={!!d.lhAuto} onChange={(v) => setData((x) => { x.lhAuto = v; })} label="자동" />
      </div>
      <table className="mt-2 w-full text-[13.5px]">
        <tbody>
          {row('토지 감정가', lh.appraisal, lh.appraisalAuto ? '토지 매입가와 같다고 봄 (위 핵심 입력에서 바꿈)' : '직접 입력')}
          {row('건물 공사비', lh.construction, `평당 ${won(lh.buildPerPy)} × 주택 부분 ${lh.housingPy.toFixed(1)}평 (근생 제외)`)}
          {row('설계·감리', lh.design, '설계비·감리비의 주택 부분')}
          {row('기타공사비', lh.etc, `건물 공사비 × ${lh.rates.etc}%`)}
          {row('건설간접비', lh.indirect, `건물 공사비 × ${lh.rates.indirect}%`)}
          {row('건설자금이자', lh.interest, `(공사비 + 간접비) × ${100 - lh.rates.lhPay}% × ${lh.rates.rate}% × ${d.months}개월/12 ÷ 2`)}
          {row('건물값 소계', lh.building, '', true)}
          {lh.retail > 0 && row('근생 분양 (LH 매입 제외)', lh.retail, '아래 매출 표의 상가·근생 줄')}
          {row('매출 합계', lh.total, '', true)}
        </tbody>
      </table>
      <p className="px-4 py-2 text-[11.5px] text-ink-3">이자율 {lh.rates.rate}%는 회사 기준 LH 이자 보전율입니다 (매뉴얼 3.4%). 비율은 [설정 → 법규 기준표]에서 바꿉니다. 아래 매출 표의 주거 줄은 세대수·면적만 쓰고 단가는 쓰지 않습니다.</p>
    </Card>
  );
}

function PlRow({ k, v, text, strong }: { k: string; v?: number; text?: string; strong?: boolean }) {
  return (
    <tr className={cx('border-b border-line last:border-0', strong && 'bg-sunken/60')}>
      <td className={cx('px-4 py-2', strong && 'font-bold')}>{k}</td>
      <td className={cx('px-4 py-2 text-right tabular-nums', strong && 'font-bold', v != null && v < 0 && 'text-danger')}>{text ?? `${won(v ?? 0)}`}{v != null && <span className="ml-2 text-[12px] font-normal text-ink-3">{eok(v)}</span>}</td>
    </tr>
  );
}

/* ───────────── 요약 ───────────── */

function SummarySheet({ d, r, settings, onPrint, onExcel }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings; onPrint(k: 'full' | 'proforma'): void; onExcel(): void }) {
  const gaps = marketGaps(d, d.market ?? null).filter((g) => g.ours != null);
  const land = d.site?.land ?? null;
  const [mapKey, setMapKey] = useState<string | null>(null);
  useEffect(() => { if (land?.lat != null) void api.feasibility.mapKey().then(setMapKey).catch(() => undefined); }, [land?.lat]);
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4">
        <h3 className="mb-1 text-[15px] font-bold">내려받기</h3>
        <p className="mb-3 text-[12.5px] text-ink-3">지금 화면의 숫자로 만듭니다. 금액을 바꾸면 보고서도 그 숫자로 바뀝니다.</p>
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" onClick={() => onPrint('full')}><Printer size={15} />보고서 전체 PDF</Button>
          <Button onClick={() => onPrint('proforma')}><FileText size={15} />사업수지표만 PDF</Button>
          <Button onClick={onExcel}><Download size={15} />엑셀</Button>
        </div>
      </Card>
      {gaps.length > 0 && (
        <Card className="p-4">
          <h3 className="mb-2 text-[15px] font-bold">우리 숫자 vs 주변 시세</h3>
          <ul className="grid gap-1.5 text-[13.5px]">
            {gaps.map((g) => (
              <li key={g.key} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="tabular-nums text-ink-3">{Math.round(g.ours ?? 0).toLocaleString()} / {g.market == null ? '-' : Math.round(g.market).toLocaleString()}만원</span>
                <b className={cx('w-16 text-right tabular-nums', TONE_TEXT[gapTone(g.gap)])}>{gapText(g.gap)}</b>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {land?.lat != null && land.lng != null && (
        <Card className="p-4">
          <h3 className="mb-2 text-[15px] font-bold">위치</h3>
          <SiteMap site={{ lat: land.lat, lng: land.lng }} trades={[]} mapKey={mapKey} outline={land.outline} />
        </Card>
      )}
      <ResultTab d={d} r={r} settings={settings} />
    </div>
  );
}

/* ───────────── 핵심 입력 (결과를 좌우하는 값은 사람이 넣는다) ───────────── */

function CoreInputs({ d, r, setData }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void }) {
  const miss = missingInputs(d);
  const ref = referenceValues(d);
  const product = productOf(d);
  const lh = product === 'lh';
  const [landMode, setLandMode] = useState<'py' | 'total'>('py');
  const landPy = toPy(d.landM2);
  const landItem = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  const buildItem = d.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build') ?? d.groups.find((g) => g.isConstruction)?.items.find((i) => i.basis === 'gfa');
  const fin = d.finance ?? { ...DEFAULT_FINANCE };
  const setLand = (v: number) => setData((x) => { const it = x.groups.flatMap((g) => g.items).find((i) => i.isLand); if (it) { it.value = Math.round(v); it.src = 'input'; } x.landSrc = 'input'; });
  const setFin = (k: 'loan' | 'rate', v: number) => setData((x) => { x.finance = { ...(x.finance ?? { ...DEFAULT_FINANCE }), [k]: v }; });
  const landTotal = Number(landItem?.value) || 0;
  const perPyManwon = landPy > 0 ? landTotal / landPy / 10 : 0;
  const req = requiredInputs(d);
  const filled = req.filter((x) => x.done).length;
  const done = filled === req.length && miss.length === 0;
  return (
    <Card className={cx('mb-5 p-4', done ? 'border-ok/40' : 'border-warn/50 bg-warn-soft/30')}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[14px] font-bold">핵심 입력</p>
        <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-bold', done ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn')}>직접 넣을 칸 {req.length}개 중 {filled}개 완료</span>
        <span className="text-[12px] text-ink-3">{req.filter((x) => !x.done).map((x) => x.label).join(' · ') || '결과를 좌우하는 값이 모두 들어 있습니다'}</span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-lg bg-surface p-3 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center gap-2"><b className="text-[13.5px]">토지 매입가</b><RoleChip role="need" />
            <div className="flex-1" />
            <div className="flex rounded-md border border-line text-[11.5px]">
              {(['py', 'total'] as const).map((m) => <button key={m} type="button" onClick={() => setLandMode(m)} className={cx('px-2 py-0.5', landMode === m ? 'bg-ink text-bg' : 'text-ink-3')}>{m === 'py' ? '평당' : '총액'}</button>)}
            </div>
          </div>
          <div className="mt-2">
            {landMode === 'py'
              ? <NumInput value={perPyManwon ? Math.round(perPyManwon * 10) / 10 : 0} suffix="만원/평" onChange={(v) => setLand(v * 10 * landPy)} />
              : <NumInput value={landTotal} suffix="천원" onChange={setLand} />}
          </div>
          <p className="mt-1 text-[12px] text-ink-3">{landMode === 'py' ? `× 대지 ${landPy.toFixed(1)}평 = ${eok(landTotal)}` : `평당 ${Math.round(perPyManwon).toLocaleString()}만원 · ${eok(landTotal)}`}</p>
          <ul className="mt-2 grid gap-1 text-[12px] text-ink-2">
            {ref.landMax && <RefLine label={`주변 토지 최근 1년 최고가 평당 ${ref.landMax.perPy.toLocaleString()}만원${ref.landMax.ym ? ` (${ref.landMax.ym})` : ''}`} v={ref.landMax.value} onUse={() => setLand(ref.landMax!.value)} />}
            {ref.landMean && <RefLine label={`주변 토지 평균 평당 ${ref.landMean.perPy.toLocaleString()}만원 (${ref.landMean.count}건)`} v={ref.landMean.value} onUse={() => setLand(ref.landMean!.value)} />}
            {ref.landOfficial != null && <RefLine label="공시지가 × 대지면적" v={ref.landOfficial} onUse={() => setLand(ref.landOfficial!)} />}
            {!ref.landMax && !ref.landMean && ref.landOfficial == null && <li className="text-ink-3">참고할 공시지가·거래가 없습니다. [② 주변 시세]를 먼저 열어 보세요.</li>}
          </ul>
        </div>
        <div className="rounded-lg bg-surface p-3">
          <div className="flex items-center gap-2"><b className="text-[13.5px]">공사비 · 공사기간</b><RoleChip role={buildItem?.src === 'input' ? 'edited' : 'default'} /></div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="평당 공사비" hint="750~800"><NumInput value={buildItem ? Math.round(Number(buildItem.value) / 10) : 0} suffix="만원" onChange={(v) => setData((x) => { const it = x.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build') ?? x.groups.find((g) => g.isConstruction)?.items.find((i) => i.basis === 'gfa'); if (it) { it.value = v * 10; it.src = 'input'; } })} /></Field>
            <Field label="공사기간"><NumInput value={d.months} suffix="개월" onChange={(v) => setData((x) => { x.months = v; })} /></Field>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">연면적(지상+지하) {r.gfaPy.toFixed(1)}평 × 평당 → 직접공사비 {buildItem ? eok(Number(buildItem.value) * r.gfaPy) : '-'}</p>
        </div>
        <div className="rounded-lg bg-surface p-3">
          <div className="flex items-center gap-2"><b className="text-[13.5px]">대출</b><RoleChip role="need" /><span className="text-[11.5px] text-ink-3">금리는 기본값 8%</span></div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="대출금액"><NumInput value={fin.loan ?? 0} suffix="천원" onChange={(v) => setFin('loan', v)} /></Field>
            <Field label="대출금리"><NumInput value={fin.rate ?? DEFAULT_FINANCE.rate} suffix="%" onChange={(v) => setFin('rate', v)} /></Field>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">{eok(fin.loan ?? 0)}{lh && r.lh ? ` · 참고: LH 토지확보지원금 = 토지 감정가 × 60% ≈ ${eok(r.lh.appraisal * 0.6)}` : ''}</p>
        </div>
        {lh && (
          <div className="rounded-lg bg-surface p-3">
            <div className="flex items-center gap-2"><b className="text-[13.5px]">LH 토지 감정가</b><RoleChip role={d.lhLandAppraisal ? 'edited' : 'default'} /></div>
            <div className="mt-2"><NumInput value={d.lhLandAppraisal ?? null} placeholder={landTotal ? landTotal.toLocaleString() : ''} suffix="천원" onChange={(v) => setData((x) => { x.lhLandAppraisal = v; })} onEmpty={() => setData((x) => { x.lhLandAppraisal = null; })} /></div>
            <p className="mt-1 text-[12px] text-ink-3">비우면 토지 매입가와 같다고 봅니다 (보수적으로). {r.lh ? eok(r.lh.appraisal) : ''}</p>
            {ref.landMean && <ul className="mt-1 text-[12px] text-ink-2"><RefLine label={`주변 토지 평균가 평당 ${ref.landMean.perPy.toLocaleString()}만원`} v={ref.landMean.value} onUse={() => setData((x) => { x.lhLandAppraisal = ref.landMean!.value; })} /></ul>}
          </div>
        )}
        {!lh && (
          <div className="rounded-lg bg-surface p-3 sm:col-span-2 lg:col-span-2">
            <div className="flex items-center gap-2"><b className="text-[13.5px]">{product === 'lh_appr' ? '감정가 단가' : product === 'church' ? '매출 금액' : '분양가'}</b><span className="text-[11.5px] text-ink-3">{product === 'church' ? '양식을 받기 전까지 직접 넣습니다' : product === 'lh_appr' ? '주변 같은 유형 신축 평균(전용평당)으로 자동 · 고치면 그 값을 씁니다' : '주변 시세 신축 평균으로 자동 · 고치면 그 값을 씁니다'}</span></div>
            <ul className="mt-2 grid gap-2 text-[12.5px]">
              {d.rows.map((row) => {
                const rr = ref.rows.find((x) => x.id === row.id);
                return (
                  <li key={row.id}>
                    <div className="flex items-center gap-2"><RoleChip role={row.src === 'market' ? 'market' : row.src === 'input' ? 'edited' : 'need'} /><span className="min-w-0 flex-1 truncate font-semibold">{row.kind || '타입'} {row.type} · {row.count}{rowIsRetail(row) ? '개' : '세대'}</span>
                      <div className="w-[170px]"><NumInput value={row.price} suffix={row.priceMode === 'unit' ? '천원/호' : row.priceMode === 'excl' ? '천원/전용평' : '천원/공급평'} onChange={(v) => setData((x) => { const t = x.rows.find((y) => y.id === row.id); if (t) { t.price = v; t.src = 'input'; } })} /></div>
                    </div>
                    {rr && row.priceMode !== 'unit' && <p className="mt-1 text-[12px] text-ink-3">주변 {rr.kindLabel} {rr.basis ?? '평균'} 전용평당 {rr.median.toLocaleString()}만원 ({rr.count}건){row.priceMode === 'excl' ? ` × 전용 ${toPy(row.exclusiveM2).toFixed(2)}평 = 호당 ${eok(rr.perExclPy * toPy(row.exclusiveM2))}` : ` → 공급평당 ${rr.perSupplyPy.toLocaleString()}천원`}
                      {row.src === 'input' && <button type="button" onClick={() => setData((x) => { applyMarketPrices(x, row.id); })} className="ml-2 font-semibold text-brand hover:underline">시세로 되돌리기</button>}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      <p className="mt-2 text-[11.5px] text-ink-3">기본값: 공사비 평당 {DEFAULT_BUILD_PY / 10}만원 · 공사기간 24개월 · 금리 8%. 참고값은 공시지가·국토부 실거래가 같은 사실 자료입니다.</p>
    </Card>
  );
}

function RefLine({ label, v, onUse }: { label: string; v: number; onUse(): void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="min-w-0 flex-1">{label}</span>
      <b className="tabular-nums">{eok(v)}</b>
      <button type="button" onClick={onUse} className="rounded-md border border-line px-1.5 py-0.5 text-[11.5px] font-semibold text-brand hover:bg-brand-soft">이 값 넣기</button>
    </li>
  );
}
