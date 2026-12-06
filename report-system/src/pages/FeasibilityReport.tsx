import { ArrowLeft, ChevronDown, Copy, Download, History, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, Button, Card, cx, Field, Select, Toggle } from '../components/ui';
import { api } from '../lib/client';
import {
  DEFAULT_FINANCE, PRODUCTS, PROJECT_STATUS, VALUE_SOURCE_LABEL, calc, fid, maxLandFor, missingInputs, productOf, scenariosOf, toPy,
  type FeasibilityData, type FeasibilityProject, type FeasibilitySettings, type ProductType, type ProjectStatus, type Result,
} from '../lib/feasibility';
import { exportFeasibilityExcel, feasibilitySummaryHtml, judge } from '../lib/feasibilityExport';
import { gapText, gapTone, marketGaps, referenceValues } from '../lib/market';
import { useStore } from '../state/store';
import { CostTab, HistoryTab, PrintModal, ResultTab, RevenueTab, SnapshotModal, SrcTag } from './Feasibility';
import { MarketTab } from './FeasibilityMarket';
import { ScaleTab } from './FeasibilityScale';
import { SiteMap } from './SiteMap';
import { NumInput, TONE_TEXT, eok, pct, smallInput, won } from './feasibilityUi';

/**
 * 사업성 검토 결과 (보고서 시트): 요약 · 사업수지표 · 규모·토지 · 주변 시세 · A/B 비교 · 기록
 *  · 사업수지표가 중심. 숫자를 바꾸면 오른쪽 결과가 바로 바뀐다
 *  · 비교안(B안·C안)은 사업 안에 같이 저장한다
 */

type Sheet = 'summary' | 'proforma' | 'scale' | 'market' | 'compare' | 'history';

export function ReportView({ initial, settings, onClose, onSaved, onDeleted }: {
  initial: FeasibilityProject; settings: FeasibilitySettings; onClose(): void; onSaved(p: FeasibilityProject): void; onDeleted(): void;
}) {
  const { me, snap, toast } = useStore();
  const [p, setP] = useState<FeasibilityProject>(initial);
  const [sheet, setSheet] = useState<Sheet>('proforma');
  const [ai, setAi] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const scen = scenariosOf(p.data);
  const cur = scen[Math.min(ai, scen.length - 1)];
  const d = cur.data;
  const opts = { constructionMarginPct: settings.constructionMarginPct ?? null };
  const r = useMemo(() => calc(d, opts), [d, opts.constructionMarginPct]); // eslint-disable-line react-hooks/exhaustive-deps
  const byName = useCallback((id: string) => snap?.members.find((m) => m.id === id)?.name ?? '알 수 없음', [snap]);

  /** 지금 보고 있는 안(A·B…)의 자료를 고친다 */
  const edit = (f: (d: FeasibilityData) => void, quiet = false) => {
    setP((prev) => {
      const root = structuredClone(prev.data);
      if (ai === 0) f(root);
      else { const alt = root.alts?.[ai - 1]; if (alt) f(alt.data); }
      return { ...prev, data: root };
    });
    if (!quiet) setDirty(true);
  };
  const setData = (f: (d: FeasibilityData) => void) => edit(f);
  const setQuiet = useCallback((f: (d: FeasibilityData) => void) => edit(f, true), [ai]); // eslint-disable-line react-hooks/exhaustive-deps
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

  // 비교안: 지금 안을 복사해 새 안을 만든다
  const addAlt = () => {
    const name = `${String.fromCharCode(65 + scen.length)}안`;
    setP((prev) => {
      const root = structuredClone(prev.data);
      const src = structuredClone(cur.data);
      delete src.alts; delete src.altName;
      root.alts = [...(root.alts ?? []), { id: fid('alt'), name, data: src }];
      return { ...prev, data: root };
    });
    setAi(scen.length); setDirty(true);
    toast(`'${name}'을 만들었습니다. 지금 안을 복사했으니 바꿀 숫자만 고치세요. (이름은 두 번 눌러 바꿈)`);
  };
  const renameAlt = () => {
    const name = prompt('안 이름', cur.name);
    if (!name?.trim()) return;
    setP((prev) => {
      const root = structuredClone(prev.data);
      if (ai === 0) root.altName = name.trim(); else if (root.alts?.[ai - 1]) root.alts[ai - 1].name = name.trim();
      return { ...prev, data: root };
    });
    setDirty(true);
  };
  const removeAlt = () => {
    if (ai === 0 || !confirm(`'${cur.name}'을 지울까요?`)) return;
    setP((prev) => { const root = structuredClone(prev.data); root.alts = (root.alts ?? []).filter((_, i) => i !== ai - 1); return { ...prev, data: root }; });
    setAi(0); setDirty(true);
  };

  const exportP = { ...p, data: d };
  const SHEETS: { id: Sheet; label: string }[] = [
    { id: 'summary', label: '요약' }, { id: 'proforma', label: '사업수지표' }, { id: 'scale', label: '규모·토지' },
    { id: 'market', label: '주변 시세' }, { id: 'compare', label: `비교 ${scen.length > 1 ? scen.length : ''}`.trim() }, { id: 'history', label: `기록 ${p.versions.length || ''}`.trim() },
  ];
  const withPanel = sheet === 'summary' || sheet === 'proforma';

  return (
    <div className="mx-auto max-w-[1240px]">
      {/* 머리: 사업명 · 상태 · 버튼 */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button tone="ghost" onClick={close}><ArrowLeft size={16} />목록</Button>
        <div className="flex-1" />
        <Button onClick={() => void exportFeasibilityExcel(exportP, settings).catch(() => toast('엑셀을 만들지 못했습니다.', 'error'))}><Download size={15} /><span className="hidden sm:inline">엑셀</span></Button>
        <Button onClick={() => setPrintOpen(true)}><Printer size={15} /><span className="hidden sm:inline">보고서</span></Button>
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
      <p className="mb-3 text-[13px] text-ink-3">{d.address || '주소 없음'} · {PRODUCTS.find((x) => x.id === productOf(d))?.label} · 단위 천원</p>

      {/* 비교안 탭 */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="비교안">
        {scen.map((s, i) => (
          <button key={s.id} role="tab" aria-selected={ai === i} onClick={() => setAi(i)} onDoubleClick={renameAlt}
            className={cx('h-8 rounded-full border px-3 text-[13px] font-semibold transition-colors', ai === i ? 'border-ink bg-ink text-bg' : 'border-line bg-surface text-ink-2 hover:border-line-strong')}>
            {s.name}
          </button>
        ))}
        <button type="button" onClick={addAlt} className="flex h-8 items-center gap-1 rounded-full border border-dashed border-line-strong px-3 text-[13px] text-ink-2 hover:text-ink"><Plus size={13} />비교안</button>
        {scen.length > 1 && <span className="ml-1 text-[12px] text-ink-3">안 이름을 두 번 누르면 이름을 바꿉니다{ai > 0 && <> · <button type="button" onClick={removeAlt} className="text-danger hover:underline">{cur.name} 지우기</button></>}</span>}
      </div>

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
          {sheet === 'summary' && <SummarySheet d={d} r={r} settings={settings} scen={scen} opts={opts} />}
          {sheet === 'proforma' && <ProformaSheet d={d} r={r} setData={setData} onSheet={setSheet} />}
          {sheet === 'scale' && <ScaleTab d={d} setData={setData} onApplied={() => setSheet('proforma')} />}
          {sheet === 'market' && <MarketTab d={d} setQuiet={setQuiet} />}
          {sheet === 'compare' && <CompareSheet scen={scen} settings={settings} opts={opts} active={ai} onPick={(i) => { setAi(i); setSheet('proforma'); }} onAdd={addAlt} />}
          {sheet === 'history' && <HistoryTab p={p} r={calc(p.data, opts)} byName={byName} onRestore={(x) => { setP((prev) => ({ ...prev, data: { ...structuredClone(x), alts: prev.data.alts } })); setAi(0); setDirty(true); setSheet('proforma'); toast('기록의 숫자를 기본안으로 불러왔습니다. [저장]을 눌러야 반영됩니다.'); }} />}
        </div>
      </div>

      <div className="mt-10 flex justify-end">
        <Button tone="ghost" onClick={() => void remove()} className="text-danger"><Trash2 size={15} />이 검토 지우기</Button>
      </div>
      {snapOpen && <SnapshotModal onClose={() => setSnapOpen(false)} onSave={(note) => { setSnapOpen(false); void save(note); }} r={calc(p.data, opts)} />}
      {printOpen && <PrintModal html={feasibilitySummaryHtml(exportP, settings, byName)} onClose={() => setPrintOpen(false)} />}
    </div>
  );
}

/* ───────────── 오른쪽 결과 (항상 보임) ───────────── */

function ResultPanel({ d, r, settings, onSheet }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings; onSheet(s: Sheet): void }) {
  const j = judge(r.margin, settings);
  const ml = useMemo(() => maxLandFor(d, settings.good / 100), [d, settings.good]);
  const landGap = marketGaps(d, d.market ?? null).find((g) => g.key === 'land');
  const miss = missingInputs(d);
  return (
    <Card className="p-4 lg:sticky lg:top-16">
      {miss.length > 0 && (
        <button type="button" onClick={() => onSheet('proforma')} className="mb-3 w-full rounded-lg bg-warn-soft px-3 py-2 text-left text-[12.5px] font-semibold text-warn">
          입력 필요: {miss.map((m) => (m === 'land' ? '토지 매입가' : productOf(d) === 'lh' ? 'LH 예상 감정가' : '분양가')).join(' · ')} — 아래 결과는 아직 의미가 없습니다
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
        <div className="flex items-center justify-between"><span className="text-ink-3">토지가 한도 ({settings.good}%)</span><b className="tabular-nums">{ml == null ? '-' : eok(ml)}</b></div>
        {ml != null && r.land > 0 && <p className={cx('mt-0.5 text-[12px] font-semibold', ml >= r.land ? 'text-ok' : 'text-danger')}>{ml >= r.land ? `지금보다 ${eok(ml - r.land)} 여유` : `${eok(r.land - ml)} 낮춰야 기준 수익률`}</p>}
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

function ProformaSheet({ d, r, setData, onSheet }: { d: FeasibilityData; r: Result; setData(f: (d: FeasibilityData) => void): void; onSheet(s: Sheet): void }) {
  const product = productOf(d);
  const fin = d.finance ?? { ...DEFAULT_FINANCE };
  const setFin = (k: keyof typeof fin, v: number) => setData((x) => { x.finance = { ...(x.finance ?? { ...DEFAULT_FINANCE }), [k]: v }; });
  return (
    <div>
      <NeedCard d={d} setData={setData} />
      <Section no="0" title="사업 개요" open={false} right={<span className="text-[12.5px] text-ink-3">{d.zoning || '용도지역 —'} · 대지 {toPy(d.landM2).toFixed(0)}평 · 연면적 {r.gfaPy.toFixed(0)}평 · {r.units}세대</span>}>
        <Card className="p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="상품">
              <Select value={product} onChange={(e) => setData((x) => { x.product = e.target.value as ProductType; x.mode = PRODUCTS.find((q) => q.id === e.target.value)!.mode; })} className="!h-9">
                {PRODUCTS.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
              </Select>
            </Field>
            <Field label="대지면적"><NumInput value={d.landM2} suffix="㎡" onChange={(v) => setData((x) => { x.landM2 = v; })} /></Field>
            <Field label="지상 연면적"><NumInput value={d.aboveM2} suffix="㎡" onChange={(v) => setData((x) => { x.aboveM2 = v; })} /></Field>
            <Field label="지하 연면적"><NumInput value={d.belowM2} suffix="㎡" onChange={(v) => setData((x) => { x.belowM2 = v; })} /></Field>
            <Field label="착공 전 기간 (인허가)"><NumInput value={d.preMonths ?? DEFAULT_FINANCE.preMonths} suffix="개월" onChange={(v) => setData((x) => { x.preMonths = v; })} /></Field>
            <Field label="공사 기간"><NumInput value={d.months} suffix="개월" onChange={(v) => setData((x) => { x.months = v; })} /></Field>
            <Field label="용도지역"><input className={smallInput} value={d.zoning} onChange={(e) => setData((x) => { x.zoning = e.target.value; })} /></Field>
            <Field label="주소"><input className={smallInput} value={d.address} onChange={(e) => setData((x) => { x.address = e.target.value; })} /></Field>
          </div>
          <p className="mt-2 text-[12px] text-ink-3">면적·세대수는 <button type="button" className="font-semibold text-brand hover:underline" onClick={() => onSheet('scale')}>규모·토지</button>에서 다시 계산해 넣을 수 있습니다. 상품을 바꿔도 이미 있는 지출 항목은 그대로입니다.</p>
        </Card>
      </Section>

      <Section no="Ⅰ" title="수입" right={<span className="text-[13px] font-bold tabular-nums">{eok(r.revenue)}</span>}>
        <RevenueTab d={d} r={r} setData={setData} />
        {d.overrideSrc && d.overrideSrc !== 'need' && d.revenueOverride != null && <p className="mt-2 text-[12px] text-ink-3">매출 합계 출처: <SrcTag src={d.overrideSrc} /> {d.overrideSrc === 'est' ? '예전에 추정한 값입니다. 실제 값으로 바꿔 주세요.' : VALUE_SOURCE_LABEL[d.overrideSrc]}</p>}
        <Card className="mt-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle checked={d.vatOn ?? (d.product ? d.product !== 'lh' : false)} onChange={(v) => setData((x) => { x.vatOn = v; })} label={<>부가세 계산 <span className="text-ink-3">오피스텔·상가·85㎡ 초과 주택의 건물분 10%를 매출에서 뺌</span></>} />
          </div>
          <dl className="mt-3 grid gap-1 text-[13px] sm:max-w-[460px]">
            <div className="flex justify-between"><dt className="text-ink-3">분양가 합계 (부가세 포함)</dt><dd className="tabular-nums">{won(r.grossRevenue)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-3">과세 분양가 · 건물분 {Math.round(r.buildingRatio * 100)}%</dt><dd className="tabular-nums">{won(r.taxableRevenue)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-3">부가세 (건물분 × 10/110)</dt><dd className="tabular-nums">− {won(r.vat)}</dd></div>
            <div className="flex justify-between border-t border-line pt-1 font-bold"><dt>매출</dt><dd className="tabular-nums">{won(r.revenue)}</dd></div>
          </dl>
          <p className="mt-2 text-[11.5px] text-ink-3">토지와 전용 85㎡ 이하 주택은 면세입니다. 건물분 비율은 공사비 ÷ (토지비 + 공사비)로 나눴습니다. 실제 안분은 세무 확인이 필요합니다.</p>
        </Card>
      </Section>

      <Section no="Ⅱ" title="지출" right={<span className="text-[13px] font-bold tabular-nums">{eok(r.cost)}</span>}>
        <Card className="mb-3 p-4">
          <p className="mb-2 text-[13px] font-bold">자금 구조 <span className="font-normal text-ink-3">(금융비 자동 계산에 쓰임)</span></p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="자기자본 (토지비의)"><NumInput value={fin.equityPct} suffix="%" onChange={(v) => setFin('equityPct', v)} /></Field>
            {product === 'lh' && <Field label="LH 토지확보지원금"><NumInput value={fin.landSupportPct} suffix="%" onChange={(v) => setFin('landSupportPct', v)} /></Field>}
            {product === 'lh' && <Field label="공사 중 부족자금 (공사비의)"><NumInput value={fin.gapPct} suffix="%" onChange={(v) => setFin('gapPct', v)} /></Field>}
            <div className="flex items-end text-[12px] text-ink-3">자기자본 {eok(r.equity)}</div>
          </div>
          {product === 'lh' && <p className="mt-2 text-[11.5px] text-ink-3">2026년 LH 개편: 토지확보지원금 기본 60%(조기약정 80%), 착공 후 공정률에 따라 3개월마다 대금 지급 → 일반분양보다 빌리는 돈과 이자가 적습니다.</p>}
        </Card>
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
              <PlRow k="자기자본 대비 이익률" text={pct(r.roe)} />
              {r.constructionProfit != null && <PlRow k="시공이익" v={r.constructionProfit} />}
              {r.companyProfit != null && <PlRow k="회사 전체 이익 (시행 + 시공)" v={r.companyProfit} strong />}
            </tbody>
          </table>
        </Card>
      </Section>
    </div>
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

function SummarySheet({ d, r, settings, scen, opts }: { d: FeasibilityData; r: Result; settings: FeasibilitySettings; scen: ReturnType<typeof scenariosOf>; opts: { constructionMarginPct: number | null } }) {
  const gaps = marketGaps(d, d.market ?? null).filter((g) => g.ours != null);
  const land = d.site?.land ?? null;
  const [mapKey, setMapKey] = useState<string | null>(null);
  useEffect(() => { if (land?.lat != null) void api.feasibility.mapKey().then(setMapKey).catch(() => undefined); }, [land?.lat]);
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      {scen.length > 1 && (
        <Card className="p-4">
          <h3 className="mb-2 text-[15px] font-bold">비교안 한눈에</h3>
          <div className="grid gap-2 sm:grid-cols-3">
            {scen.map((s) => { const x = calc(s.data, opts); const j = judge(x.margin, settings); return (
              <div key={s.id} className="rounded-lg bg-sunken px-3 py-2"><div className="text-[12.5px] font-semibold">{s.name}</div><div className={cx('text-[20px] font-extrabold tabular-nums', TONE_TEXT[j.tone])}>{pct(x.margin)}</div><div className="text-[12px] text-ink-3">이익 {eok(x.profit)}</div></div>
            ); })}
          </div>
        </Card>
      )}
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

/* ───────────── A/B 비교 ───────────── */

function CompareSheet({ scen, settings, opts, active, onPick, onAdd }: { scen: ReturnType<typeof scenariosOf>; settings: FeasibilitySettings; opts: { constructionMarginPct: number | null }; active: number; onPick(i: number): void; onAdd(): void }) {
  const rs = scen.map((s) => calc(s.data, opts));
  if (scen.length < 2) {
    return (
      <Card className="p-6 text-center">
        <p className="font-semibold">비교안이 아직 없습니다</p>
        <p className="mt-1 text-[13px] text-ink-3">예: "오피스텔 70세대 vs 도생 90세대", "토지 150억 vs 140억"처럼 지금 안을 복사해 숫자만 바꿔 비교합니다.</p>
        <Button className="mt-3" onClick={onAdd}><Copy size={15} />지금 안을 복사해 비교안 만들기</Button>
      </Card>
    );
  }
  const groupNames = [...new Set(rs.flatMap((x) => x.groups.map((g) => g.name)))];
  const best = rs.reduce((bi, x, i) => ((x.margin ?? -9) > (rs[bi].margin ?? -9) ? i : bi), 0);
  const rows: { k: string; f: (x: Result) => string; strong?: boolean }[] = [
    { k: '매출', f: (x) => eok(x.revenue) }, { k: '지출', f: (x) => eok(x.cost) },
    ...groupNames.map((n) => ({ k: `　${n}`, f: (x: Result) => eok(x.groups.find((g) => g.name === n)?.total ?? 0) })),
    { k: '사업이익', f: (x) => eok(x.profit), strong: true },
    { k: '매출 대비', f: (x) => pct(x.margin), strong: true }, { k: '총사업비 대비', f: (x) => pct(x.costReturn) }, { k: '자기자본 대비', f: (x) => pct(x.roe) },
    ...(rs[0].companyProfit != null ? [{ k: '회사 전체 이익', f: (x: Result) => eok(x.companyProfit ?? 0), strong: true }] : []),
    { k: '토지가', f: (x) => eok(x.land) }, { k: '세대수', f: (x) => `${x.units}세대` }, { k: '연면적', f: (x) => `${x.gfaPy.toFixed(0)}평` },
  ];
  return (
    <Card className="overflow-x-auto p-0 scrollbar-thin">
      <table className="w-full min-w-[520px] text-[13.5px]">
        <thead>
          <tr className="border-b border-line bg-sunken text-left">
            <th className="px-4 py-2.5 text-[12px] font-semibold text-ink-3">항목</th>
            {scen.map((s, i) => (
              <th key={s.id} className="px-4 py-2.5 text-right">
                <button type="button" onClick={() => onPick(i)} className={cx('font-bold hover:underline', i === active && 'text-brand')}>{s.name}</button>
                {i === best && <Badge tone="ok" className="ml-1.5">수익률 최고</Badge>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.k} className={cx('border-b border-line last:border-0', row.strong && 'font-bold')}>
              <td className={cx('whitespace-pre px-4 py-1.5', !row.strong && row.k.startsWith('　') && 'text-ink-3')}>{row.k}</td>
              {rs.map((x, i) => <td key={i} className="px-4 py-1.5 text-right tabular-nums">{row.f(x)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-2.5 text-[12px] text-ink-3">안 이름을 누르면 그 안의 사업수지표로 갑니다. 판정 기준 {settings.good}% / {settings.low}%.</p>
    </Card>
  );
}

/* ───────────── 입력 필요 (결과를 좌우하는 값은 사람이 넣는다) ───────────── */

function NeedCard({ d, setData }: { d: FeasibilityData; setData(f: (d: FeasibilityData) => void): void }) {
  const miss = missingInputs(d);
  const ref = referenceValues(d);
  const product = productOf(d);
  const landItem = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  const setLand = (v: number) => setData((x) => { const it = x.groups.flatMap((g) => g.items).find((i) => i.isLand); if (it) { it.value = v; it.src = 'input'; } x.landSrc = 'input'; });
  const done = miss.length === 0;
  return (
    <Card className={cx('mb-5 p-4', done ? 'border-ok/40' : 'border-warn/50 bg-warn-soft/30')}>
      <p className="text-[14px] font-bold">{done ? '핵심 값 2개 입력 완료' : `입력 필요 ${miss.length}개 — 결과를 좌우하는 값은 직접 넣어 주세요`}</p>
      <p className="mt-0.5 text-[12px] text-ink-3">아래 참고값은 공시지가·국토부 실거래가 같은 <b>사실 자료</b>입니다. 신축 분양가·실제 매입가와는 다를 수 있습니다.</p>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg bg-surface p-3">
          <div className="flex items-center gap-2"><b className="text-[13.5px]">① 토지 매입가</b>{landItem?.src === 'need' || !(Number(landItem?.value) > 0) ? <SrcTag src="need" /> : <SrcTag src={landItem?.src ?? 'input'} />}</div>
          <div className="mt-2 max-w-[260px]"><NumInput value={landItem?.value ?? 0} suffix="천원" onChange={setLand} /></div>
          <ul className="mt-2 grid gap-1 text-[12.5px] text-ink-2">
            {ref.landOfficial != null && <RefLine label="공시지가 × 대지면적" v={ref.landOfficial} onUse={() => setLand(ref.landOfficial!)} />}
            {ref.landMarket && <RefLine label={`주변 토지 거래 중위 평당 ${ref.landMarket.median.toLocaleString()}만원 × 대지 ${toPy(d.landM2).toFixed(1)}평 (${ref.landMarket.count}건)`} v={ref.landMarket.value} onUse={() => setLand(ref.landMarket!.value)} />}
            {ref.landOfficial == null && !ref.landMarket && <li className="text-ink-3">참고할 공시지가·거래가 없습니다.</li>}
          </ul>
        </div>
        <div className="rounded-lg bg-surface p-3">
          <div className="flex items-center gap-2"><b className="text-[13.5px]">② {product === 'lh' ? 'LH 예상 감정가 (매출 합계)' : '분양가'}</b>{miss.includes('revenue') ? <SrcTag src="need" /> : <SrcTag src="input" />}</div>
          {product === 'lh' ? (<>
            <div className="mt-2 max-w-[260px]"><NumInput value={d.revenueOverride ?? 0} suffix="천원" onChange={(v) => setData((x) => { x.revenueOverride = v; x.overrideSrc = 'input'; })} /></div>
            <ul className="mt-2 grid gap-1 text-[12.5px] text-ink-2">
              {ref.lhTotal ? <RefLine label={`주변 ${ref.lhTotal.kindLabel} 거래 전용평당 중위 ${ref.lhTotal.median.toLocaleString()}만원 × 전용 합계 (${ref.lhTotal.count}건, 대부분 기존 건물)`} v={ref.lhTotal.value} onUse={() => setData((x) => { x.revenueOverride = ref.lhTotal!.value; x.overrideSrc = 'market'; })} /> : <li className="text-ink-3">참고할 주변 거래가 없습니다.</li>}
              <li className="text-ink-3">LH 감정평가(2개 법인 평균)는 시세와 다르게 나올 수 있습니다. 감정 결과나 담당 판단 값을 넣어 주세요.</li>
            </ul>
          </>) : (
            <ul className="mt-2 grid gap-2 text-[12.5px]">
              {d.rows.map((r) => {
                const rr = ref.rows.find((x) => x.id === r.id);
                return (
                  <li key={r.id}>
                    <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-semibold">{r.kind || '타입'} {r.type} · {r.count}{r.kind.includes('근린') ? '개' : '세대'}</span>
                      <div className="w-[170px]"><NumInput value={r.price} suffix={r.priceMode === 'unit' ? '천원/호' : '천원/공급평'} onChange={(v) => setData((x) => { const t = x.rows.find((y) => y.id === r.id); if (t) { t.price = v; t.src = 'input'; } })} /></div>
                    </div>
                    {rr && <div className="mt-1 text-ink-2"><RefLine label={`주변 ${rr.kindLabel} 거래 전용평당 중위 ${rr.median.toLocaleString()}만원 → 공급평당 (${rr.count}건)`} v={rr.perSupplyPy} onUse={() => setData((x) => { const t = x.rows.find((y) => y.id === r.id); if (t) { t.price = rr.perSupplyPy; t.priceMode = 'pyeong'; t.src = 'market'; } })} /></div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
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
