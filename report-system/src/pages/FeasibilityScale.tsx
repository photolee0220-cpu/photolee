import { AlertTriangle, ArrowRightLeft, Check as CheckIcon, Info, MapPin, Search } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, Button, Card, cx, Field, Segmented, Select, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import { DEMO_PARCELS } from '../lib/demoFeasibility';
import { fid, priceModeFor, productOf, supplyOf, toPy, type FeasibilityData } from '../lib/feasibility';
import { buildingsOf } from '../lib/feasibilityAnalyze';
import {
  FIRST_FLOOR_LABEL, REGION_LABEL, SOURCE_LABEL, USE_LABEL, ZONES, computeScale, defaultScale, isHousing, mergeParcels, northGapAt, sunlightText, zoneLimit, zoneOf, zoningOfLand,
  type BuildingUse, type FirstFloor, type LandInfo, type Region, type ScaleInput, type ScaleResult, type Source,
} from '../lib/siteScale';
import { useStore } from '../state/store';
import { Kpi, NumInput, smallInput, won } from './feasibilityUi';
import type { BuildingInfo } from '../lib/market';

/**
 * 규모 검토 (2단계): 주소 → 토지 정보 → 지을 수 있는 규모(개략) → 수지표에 반영
 *  · 모든 값에 출처를 붙이고, 모르는 값은 '확인 필요'로 남긴다
 */

const m2 = (v: number) => `${v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}㎡`;
const py = (v: number) => `${toPy(v).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평`;
const SRC_TONE: Record<Source, 'neutral' | 'brand' | 'ok' | 'warn' | 'note'> = {
  public: 'brand', ordinance: 'ok', law: 'ok', assume: 'note', input: 'neutral', calc: 'neutral', check: 'warn',
};
const Src = ({ s }: { s: Source }) => <Badge tone={SRC_TONE[s]} className="shrink-0 !text-[11px]">{SOURCE_LABEL[s]}</Badge>;

export function ScaleTab({ d, setData, onApplied }: { d: FeasibilityData; setData(f: (d: FeasibilityData) => void): void; onApplied(): void }) {
  const { toast } = useStore();
  const land = d.site?.land ?? null;
  const s = d.site?.scale ?? defaultScale({ address: d.address, zoning: d.zoning, landM2: d.landM2 });
  const r = useMemo(() => computeScale(s), [s]);
  const [q, setQ] = useState(land?.address.replace(/ \(예시\)$/, '') ?? d.address);
  const [busy, setBusy] = useState(false);

  // 이미 찾아 둔 땅인데 용도지역이 비어 있으면 (예전 조회) 토지이용계획에서 채운다
  useEffect(() => {
    if (land && !zoneOf(s.zoning)) {
      const z = zoningOfLand(land);
      if (zoneOf(z)) setData((x) => { if (x.site) x.site = { ...x.site, scale: { ...x.site.scale, zoning: z, sunlight: !!zoneOf(z)?.residential } }; });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [land, s.zoning]);

  const setS = (patch: Partial<ScaleInput>) => setData((x) => { x.site = { land: x.site?.land ?? null, scale: { ...(x.site?.scale ?? s), ...patch } }; });

  const [cands, setCands] = useState<string[]>([]);
  const [why, setWhy] = useState<{ msg: string; tips: string[] } | null>(null);
  const lookup = async (query: string, exact = false) => {
    if (!query.trim()) return;
    setBusy(true); setCands([]); setWhy(null);
    try {
      const found = await api.feasibility.lookupLand(query, exact);
      const demo = DEMO_PARCELS.find((p) => p.land.address === found.address);
      setData((x) => {
        const prev = x.site?.scale;
        x.site = {
          land: found,
          scale: {
            ...defaultScale(found),
            // 이미 고친 설계 조건은 그대로 두고, 땅에서 나온 값만 바꾼다
            ...(prev ? { use: prev.use, firstFloor: prev.firstFloor, firstHeight: prev.firstHeight, floorHeight: prev.floorHeight, unitM2: prev.unitM2, efficiency: prev.efficiency, basements: prev.basements, basementRatio: prev.basementRatio, floorsWanted: prev.floorsWanted, floorLimit: prev.floorLimit, heightLimit: prev.heightLimit, parkingAuto: prev.parkingAuto, parkingPerUnit: prev.parkingPerUnit, retailPerCar: prev.retailPerCar, tempFar: prev.tempFar } : {}),
            ...(demo ? { widthEW: demo.dims[0], depthNS: demo.dims[1] } : {}),
          },
        };
      });
      setQ(found.address.replace(/ \(예시\)$/, ''));
      toast('토지 정보를 찾았습니다.');
    } catch (e) {
      const c = (e as { candidates?: string[] }).candidates;
      const msg = e instanceof Error ? e.message : '찾지 못했습니다.';
      if (c?.length) setCands(c);
      else setWhy(explainLookup(msg, query));
    }
    finally { setBusy(false); }
  };

  const [more, setMore] = useState('');
  const addParcel = async () => {
    const q0 = more.trim();
    if (!q0 || !land) return;
    setBusy(true);
    try {
      const full = /^\s*(산\s*)?\d+(-\d+)?\s*$/.test(q0) && land.addrPrefix ? `${land.addrPrefix} ${q0}` : q0;
      const found = await api.feasibility.lookupLand(full, false);
      if (found.pnu && (land.parcels ?? [land]).some((p) => p.pnu === found.pnu)) { toast('이미 넣은 필지입니다.', 'error'); return; }
      const merged = mergeParcels([land, found]);
      setData((x) => { if (x.site) x.site = { land: merged, scale: { ...x.site.scale, landM2: merged.landM2 } }; });
      setMore('');
      toast(`필지를 더했습니다. 대지 합계 ${m2(merged.landM2)} (${py(merged.landM2)}). [수지표에 반영]을 눌러 주세요.`);
    } catch (e) {
      const c = (e as { candidates?: string[] }).candidates;
      toast(c?.length ? `주소를 더 자세히 넣어 주세요 (후보: ${c.slice(0, 2).join(', ')})` : e instanceof Error ? e.message : '찾지 못했습니다.', 'error');
    } finally { setBusy(false); }
  };

  const apply = () => {
    const hasRows = d.rows.some((x) => x.count > 0);
    const replaceRows = !hasRows || confirm(`매출 표의 타입·세대수도 규모 검토 결과(${r.units}세대)로 바꿀까요?\n[취소]를 누르면 개요(면적·층수·주차)만 바꿉니다.`);
    setData((x) => {
      const r1 = (v: number) => Math.round(v * 10) / 10;
      if (land) x.address = land.address;
      x.zoning = s.zoning; x.landM2 = s.landM2; x.donationM2 = s.lossM2;
      x.coverage = r1(r.appliedCov); x.far = r1(r.appliedFar); x.buildingM2 = r1(r.buildingM2);
      x.aboveM2 = r1(r.aboveM2); x.belowM2 = r1(r.belowM2);
      x.scale = `지하${s.basements} / 지상${r.floorsAbove}`; x.parking = r.parkingNeed;
      x.retailM2 = r1(r.retailM2);
      if (replaceRows) {
        const first = x.rows[0];
        const pm = priceModeFor(productOf(x));
        x.rows = r.units > 0 ? [{ id: fid('rv'), kind: USE_LABEL[s.use], type: `${s.unitM2}㎡`, exclusiveM2: s.unitM2, supplyM2: supplyOf(s.unitM2, s.efficiency || 100), count: r.units, priceMode: pm, price: first?.priceMode === pm ? first.price : 0, src: first?.priceMode === pm ? first.src : 'need' }] : [];
        if (r.retailM2 > 0) x.rows.push({ id: fid('rv'), kind: '근린생활시설', type: '1층', exclusiveM2: r1(r.retailM2 * 0.8), supplyM2: r1(r.retailM2), count: 1, priceMode: 'pyeong', price: 0 });
      }
    });
    toast(replaceRows ? '개요와 매출 표에 반영했습니다. 단가를 확인해 주세요.' : '개요(면적·층수·주차)에 반영했습니다.');
    onApplied();
  };

  const limit = zoneLimit(s.zoning, s.region, s.lawdCd, s.tempFar !== false);
  // 층수·높이 제한이 걸릴 수 있는 토지이용계획 ('…아님'으로 적힌 것은 뺀다)
  const limitPlan = (land?.plans ?? []).some((p) => /지구단위|고도|경관|가로구역|최고높이/.test(p) && !/아님|해당\s*없/.test(p));
  const zone = zoneOf(s.zoning);
  const baseLimit = zoneLimit(s.zoning, s.region, s.lawdCd, false);
  const counts = { ok: r.checks.filter((c) => c.status === 'ok').length, note: r.checks.filter((c) => c.status === 'note').length, warn: r.checks.filter((c) => c.status === 'warn').length + ((land?.plans ?? []).length ? 1 : 0) };

  return (
    <div className="grid gap-4">
      {/* 주소로 찾기 */}
      <Card className="p-4 sm:p-5">
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void lookup(q); }}>
          <div className="relative flex-1">
            <MapPin size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="시·구까지 넣은 지번 또는 도로명 주소 (예: 안산시 단원구 와동 123-4)" className={cx(smallInput, '!h-11 pl-9 text-[15px]')} />
          </div>
          <Button tone="primary" type="submit" disabled={busy} className="!h-11">{busy ? <Spinner className="border-white/40 border-t-white" /> : <Search size={16} />}토지 정보 찾기</Button>
        </form>
        {api.mode === 'demo' && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            <span>예시:</span>
            {DEMO_PARCELS.map((p) => <button key={p.label} type="button" onClick={() => { setQ(p.label); void lookup(p.label); }} className="rounded-full border border-line px-2.5 py-1 hover:border-line-strong hover:text-ink">{p.label}</button>)}
          </div>
        )}
        {why && (
          <div role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger-soft/60 p-3 text-[13px]">
            <p className="font-semibold text-danger">찾지 못했습니다: {why.msg}</p>
            {why.tips.length > 0 && <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2">{why.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
            <p className="mt-1.5 text-[12px] text-ink-3">주소 없이도 아래 [검토 조건]에 용도지역·대지면적을 직접 넣으면 계산됩니다.</p>
          </div>
        )}
        {cands.length > 0 && (
          <div className="mt-3 rounded-lg border border-warn/40 bg-warn-soft/50 p-3">
            <p className="mb-2 text-[13px] font-semibold">어느 주소인가요? 시·구까지 넣으면 바로 찾습니다.</p>
            <div className="flex flex-wrap gap-1.5">
              {cands.map((c) => <button key={c} type="button" onClick={() => { setQ(c); void lookup(c, true); }} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] hover:border-brand hover:text-brand">{c}</button>)}
            </div>
          </div>
        )}
        <p className="mt-2 text-[12px] text-ink-3">용도지역·대지면적·공시지가·토지이용계획을 공공데이터(브이월드)에서 가져옵니다. 주소 없이 아래 조건만 직접 넣어도 됩니다.</p>
      </Card>

      {land && <LandCard land={land} />}
      {land && (
        <form className="-mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2" onSubmit={(e) => { e.preventDefault(); void addParcel(); }}>
          <span className="text-[13px] font-semibold">붙어 있는 필지 추가</span>
          <input value={more} onChange={(e) => setMore(e.target.value)} placeholder="같은 동이면 번지만 (예: 85-1)" className={cx(smallInput, '!h-9 min-w-[200px] flex-1')} aria-label="추가할 필지 주소" />
          <Button size="sm" type="submit" disabled={busy || !more.trim()}>더하기</Button>
          <span className="w-full text-[11.5px] text-ink-3">여러 필지를 한 사업지로 검토합니다 — 면적 합계 · 공시지가 면적 가중 평균 · 건축물대장 합계</span>
        </form>
      )}
      {land && (land.pnu || land.parcels?.length) && <ExistingBuildings land={land} d={d} setData={setData} />}

      <div className="grid gap-4 lg:grid-cols-[380px_1fr] [&>*]:min-w-0">
        {/* 조건 */}
        <Card className="p-4 sm:p-5">
          <h3 className="mb-3 text-[15px] font-bold">검토 조건</h3>
          <div className="grid gap-3">
            <Group label="지역 기준">
              <Segmented<Region> value={s.region} onChange={(v) => setS({ region: v })} options={(['seoul', 'gyeonggi', 'incheon', 'other'] as Region[]).map((id) => ({ id, label: REGION_LABEL[id] }))} />
            </Group>
            <Field label="용도지역">
              <Select value={zone?.name ?? ''} onChange={(e) => setS({ zoning: e.target.value, sunlight: !!zoneOf(e.target.value)?.residential })} className="!h-9">
                <option value="">선택</option>
                {ZONES.map((z) => <option key={z.name} value={z.name}>{z.name}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="대지면적" hint={py(s.landM2)}><NumInput value={s.landM2} onChange={(v) => setS({ landM2: v })} suffix="㎡" /></Field>
              <Field label="제척부지 (도로·기부채납)" hint={py(s.lossM2)}><NumInput value={s.lossM2} onChange={(v) => setS({ lossM2: v })} suffix="㎡" /></Field>
              <div className="col-span-2 -mt-1 rounded-lg bg-sunken px-2.5 py-1.5 text-[12.5px]">실사용 대지면적 <b className="tabular-nums">{m2(r.netLandM2)} ({py(r.netLandM2)})</b> <span className="text-ink-3">= 대지 − 제척부지 · 건폐율·용적률은 이 면적으로 계산</span></div>
              <Field label={`건폐율${limit ? ` (기준 ${limit.cov}%)` : ''}`} hint="비우면 기준값"><NumInput value={s.coverage} placeholder={limit ? String(limit.cov) : ''} onChange={(v) => setS({ coverage: v })} onEmpty={() => setS({ coverage: null })} suffix="%" /></Field>
              <Field label={`용적률${limit ? ` (기준 ${limit.far}%)` : ''}`} hint="지구단위계획 완화 등"><NumInput value={s.far} placeholder={limit ? String(limit.far) : ''} onChange={(v) => setS({ far: v })} onEmpty={() => setS({ far: null })} suffix="%" /></Field>
            </div>
            {(limit?.temp || (s.tempFar === false && baseLimit && zoneLimit(s.zoning, s.region, s.lawdCd, true)?.temp)) && (
              <Toggle checked={s.tempFar !== false} onChange={(v) => setS({ tempFar: v })} label={<>서울 용적률 한시 완화 적용 <span className="text-ink-3">(2028-05-18까지 허가·신고 · 전용 85㎡ 이하)</span></>} />
            )}
            <div className="border-t border-line pt-3" />
            <Field label="건물 용도">
              <Select value={s.use} onChange={(e) => setS({ use: e.target.value as BuildingUse })} className="!h-9">
                {(Object.keys(USE_LABEL) as BuildingUse[]).map((k) => <option key={k} value={k}>{USE_LABEL[k]}</option>)}
              </Select>
            </Field>
            <Group label="1층">
              <Segmented<FirstFloor> value={s.firstFloor} onChange={(v) => setS({ firstFloor: v })} options={(Object.keys(FIRST_FLOOR_LABEL) as FirstFloor[]).map((id) => ({ id, label: FIRST_FLOOR_LABEL[id] }))} />
            </Group>
            <div className="grid grid-cols-2 gap-2">
              <Field label="1층 층고"><NumInput value={s.firstHeight} onChange={(v) => setS({ firstHeight: v })} suffix="m" /></Field>
              <Field label="기준층 층고"><NumInput value={s.floorHeight} onChange={(v) => setS({ floorHeight: v })} suffix="m" /></Field>
              <Field label="세대 평균 전용"><NumInput value={s.unitM2} onChange={(v) => setS({ unitM2: v })} suffix="㎡" /></Field>
              <Field label="전용률"><NumInput value={s.efficiency} onChange={(v) => setS({ efficiency: v })} suffix="%" /></Field>
              <Field label="지하 층수" hint="연면적·주차에 포함"><NumInput value={s.basements} onChange={(v) => setS({ basements: Math.min(6, Math.round(v)) })} suffix="층" /></Field>
              <Field label="지하 한 층 (대지 대비)"><NumInput value={s.basementRatio} onChange={(v) => setS({ basementRatio: v })} suffix="%" /></Field>
            </div>
            <div className="border-t border-line pt-3" />
            <p className="-mb-1 text-[13px] font-semibold text-ink-2">지상 층수 · 제한</p>
            <div className="grid grid-cols-3 gap-2">
              <Field label="지상 층수" hint={`최대 ${r.maxFloorsAbove}층`}><NumInput value={s.floorsWanted ?? null} placeholder={String(r.maxFloorsAbove || '')} onChange={(v) => setS({ floorsWanted: v > 0 ? Math.round(v) : null })} onEmpty={() => setS({ floorsWanted: null })} suffix="층" /></Field>
              <Field label="층수 제한"><NumInput value={s.floorLimit ?? null} placeholder="없음" onChange={(v) => setS({ floorLimit: v > 0 ? Math.round(v) : null })} onEmpty={() => setS({ floorLimit: null })} suffix="층" /></Field>
              <Field label="높이 제한"><NumInput value={s.heightLimit ?? null} placeholder="없음" onChange={(v) => setS({ heightLimit: v > 0 ? v : null })} onEmpty={() => setS({ heightLimit: null })} suffix="m" /></Field>
            </div>
            <p className={cx('text-[12px] leading-relaxed', limitPlan ? 'rounded-lg bg-warn-soft px-2.5 py-1.5 font-semibold text-warn' : 'text-ink-3')}>
              {limitPlan
                ? '지구단위계획·고도지구 등이 걸린 땅입니다. 결정도서의 층수·높이·허용용도(도시형생활주택·근생 가능 여부)를 확인해 위 칸에 넣어 주세요.'
                : '지상 층수를 비우면 용적률·일조로 지을 수 있는 최대로 계산합니다. LH 기준 등으로 낮춰 볼 때 층수를 넣으세요.'}
            </p>
            <Toggle checked={s.parkingAuto !== false} onChange={(v) => setS({ parkingAuto: v })} label="주차 대수를 법정 기준으로 계산" />
            {s.parkingAuto === false && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="세대당 주차"><NumInput value={s.parkingPerUnit} onChange={(v) => setS({ parkingPerUnit: v })} suffix="대" /></Field>
                <Field label="근생·업무 주차 기준">
                  <Select value={[134, 100, 150, 200].includes(s.retailPerCar) ? String(s.retailPerCar) : 'x'} onChange={(e) => { if (e.target.value !== 'x') setS({ retailPerCar: Number(e.target.value) }); }} className="!h-9">
                    <option value="134">서울 근생·숙박 134㎡당 1대</option>
                    <option value="100">서울 업무 100㎡당 1대</option>
                    <option value="150">조례 150㎡당 1대</option>
                    <option value="200">주차장법 근생 200㎡당 1대</option>
                    <option value="x">직접 입력</option>
                  </Select>
                </Field>
                <Field label="근생 ㎡당 1대 (직접)"><NumInput value={s.retailPerCar} onChange={(v) => setS({ retailPerCar: v })} suffix="㎡" /></Field>
              </div>
            )}
            <div className="border-t border-line pt-3" />
            <Toggle checked={s.sunlight} onChange={(v) => setS({ sunlight: v })} label="정북 일조 사선 반영 (주거지역)" disabled={!zone?.residential} />
            {s.sunlight && zone?.residential && !!land?.parcels?.length && !(s.widthEW > 0 && s.depthNS > 0) && (
              <p className="rounded-lg bg-warn-soft px-2.5 py-1.5 text-[12px] font-semibold text-warn">여러 필지를 합친 땅은 모양을 자동으로 알 수 없습니다. 합친 대지의 동서 폭·남북 깊이를 넣어 주세요.</p>
            )}
            {s.sunlight && zone?.residential && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="대지 동서 폭"><NumInput value={s.widthEW} onChange={(v) => setS({ widthEW: v })} suffix="m" /></Field>
                <Field label="대지 남북 깊이"><NumInput value={s.depthNS} onChange={(v) => setS({ depthNS: v })} suffix="m" /></Field>
                <Field label="남쪽(도로) 띄움"><NumInput value={s.southGap} onChange={(v) => setS({ southGap: v })} suffix="m" /></Field>
                <Field label="동서 띄움 합계"><NumInput value={s.sideGap} onChange={(v) => setS({ sideGap: v })} suffix="m" /></Field>
              </div>
            )}
            <p className="text-[12px] leading-relaxed text-ink-3">대지는 북쪽이 이웃 땅에 붙은 직사각형으로 보고 계산합니다. 모양이 다르면 건축사 검토가 필요합니다.</p>
          </div>
        </Card>

        {/* 결과 */}
        <div className="grid content-start gap-4 [&>*]:min-w-0">
          <Card className="p-4 sm:p-5">
            <p className="text-[12.5px] font-semibold text-brand">검토 결과</p>
            <p className="mt-0.5 text-[18px] font-extrabold leading-snug tracking-[-0.02em] sm:text-[20px]">{r.headline}</p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Kpi label="대지면적" v={m2(s.landM2)} sub={py(s.landM2)} />
              <Kpi label="용도지역" v={zone?.name.replace('지역', '') ?? '확인 필요'} sub={limit?.city ?? REGION_LABEL[s.region]} />
              <Kpi label="연면적 (지상+지하)" v={m2(r.totalM2)} sub={`${py(r.totalM2)} · 용적률용 ${m2(r.farGfaM2)}`} />
              <Kpi label="층수" v={`지상 ${r.floorsAbove}층`} sub={`${s.floorsWanted ? `최대 ${r.maxFloorsAbove}층 · ` : ''}${s.basements ? `지하 ${s.basements}층 · ` : ''}높이 ${r.height.toFixed(1)}m`} />
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <LimitCard label="건폐율" limit={s.coverage ?? limit?.cov ?? null} applied={r.appliedCov} rule={s.coverage != null ? '직접 입력' : limit?.rule ?? '용도지역 확인 필요'} />
              <LimitCard label="용적률" limit={s.far ?? limit?.far ?? null} applied={r.appliedFar} rule={s.far != null ? '직접 입력' : limit?.temp ? `${limit.rule} → 한시 완화 ${limit.far}% (${limit.temp.rule})` : limit?.rule ?? '용도지역 확인 필요'} badge={s.far == null && limit?.temp ? `조례 ${limit.temp.baseFar}% → ${limit.far}%` : undefined} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Kpi label={isHousing(s.use) ? '예상 세대수' : '근생 면적'} v={isHousing(s.use) ? `${r.units}세대` : m2(r.retailM2)} sub={isHousing(s.use) ? `평균 전용 ${s.unitM2}㎡ · ${USE_LABEL[s.use]}` : py(r.retailM2)} />
              <Kpi label="주차 (법정/개략 배치)" v={`${r.parkingNeed} / ${r.parkingSupply}대`} sub={r.parkingSupply >= r.parkingNeed ? '배치 가능' : '자리 부족 — 지하 추가'} tone={r.parkingSupply >= r.parkingNeed ? 'ok' : 'danger'} />
              <Kpi label="조경" v={r.landscapeM2 ? m2(r.landscapeM2) : '—'} sub={r.landscapeM2 ? `대지의 ${Math.round((r.landscapeM2 / (r.netLandM2 || 1)) * 100)}%` : '의무 없음'} />
              <Kpi label="승강기" v={r.elevator ? '설치 의무' : '의무 아님'} sub="건축법 §64" />
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] text-ink-3">용적률 {r.appliedFar.toFixed(1)}% · 건폐율 {r.appliedCov.toFixed(1)}% · {r.stop}</p>
              <Button tone="primary" onClick={apply} disabled={!s.landM2 || !r.floorsAbove}><ArrowRightLeft size={15} />수지표에 반영</Button>
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <h3 className="mb-3 text-[15px] font-bold">설계 개요 <span className="text-[12px] font-normal text-ink-3">(개략)</span></h3>
            <dl className="grid gap-x-6 text-sm sm:grid-cols-2">
              <Row k="대지위치" v={land?.address || d.address || '-'} src={land ? (land.source === 'public' ? 'public' : 'input') : 'input'} />
              <Row k="용도지역" v={s.zoning || '확인 필요'} src={land && zoningOfLand(land) === s.zoning ? 'public' : s.zoning ? 'input' : 'check'} />
              <Row k="대지면적" v={`${m2(s.landM2)} (${py(s.landM2)})`} src={land && land.landM2 === s.landM2 ? 'public' : 'input'} />
              <Row k="제척부지" v={s.lossM2 > 0 ? `${m2(s.lossM2)} (${py(s.lossM2)})` : '없음'} src="input" />
              <Row k="실사용 대지" v={`${m2(r.netLandM2)} (${py(r.netLandM2)})`} src="calc" />
              <Row k="건폐율" v={limit || s.coverage != null ? `한도 ${s.coverage ?? limit?.cov}% · 적용 ${r.appliedCov.toFixed(1)}%` : '확인 필요'} src={s.coverage != null ? 'input' : limit?.source ?? 'check'} />
              <Row k="용적률" v={limit || s.far != null ? `한도 ${s.far ?? limit?.far}% · 적용 ${r.appliedFar.toFixed(1)}%` : '확인 필요'} src={s.far != null ? 'input' : limit?.source ?? 'check'} />
              <Row k="건축면적" v={`${m2(r.buildingM2)} (${py(r.buildingM2)})`} src="calc" />
              <Row k="용적률 산정 면적" v={`${m2(r.farGfaM2)} (${py(r.farGfaM2)})`} src="calc" />
              <Row k="지상 연면적" v={`${m2(r.aboveM2)} (${py(r.aboveM2)})`} src="calc" />
              <Row k="지하 연면적" v={`${m2(r.belowM2)} (${py(r.belowM2)})`} src={s.basements ? 'assume' : 'calc'} />
              <Row k="층수" v={`지하 ${s.basements}층 / 지상 ${r.floorsAbove}층`} src="calc" />
              <Row k="최고높이" v={`${r.height.toFixed(1)}m`} src="assume" />
              <Row k="세대수" v={`${r.units}세대 (평균 전용 ${s.unitM2}㎡)`} src="assume" />
              <Row k="주차대수" v={`필요 ${r.parkingNeed}대`} src="assume" />
            </dl>
          </Card>

          <Card className="p-0">
            <h3 className="px-4 pt-4 text-[15px] font-bold sm:px-5">층별 면적 <span className="text-[12px] font-normal text-ink-3">전용은 전용률 {s.efficiency}% 가정 (근생 80%)</span></h3>
            <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
              <table className="w-full min-w-[600px] text-sm">
                <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                  <th className="py-1.5 font-semibold">층</th><th className="font-semibold">용도</th><th className="text-right font-semibold">면적(㎡)</th><th className="text-right font-semibold">면적(평)</th><th className="text-right font-semibold">전용(㎡)</th><th className="text-right font-semibold">세대·호실</th><th className="text-right font-semibold">층고</th><th className="text-right font-semibold">정북 띄움</th>
                </tr></thead>
                <tbody>
                  {[...r.floors].reverse().map((f) => (
                    <tr key={f.label} className="border-b border-line last:border-0">
                      <td className="py-1.5 font-semibold">{f.label}</td>
                      <td>{f.use}{!f.counted && f.level > 0 && <span className="ml-1 text-[11.5px] text-ink-3">(용적률 제외)</span>}</td>
                      <td className="text-right tabular-nums">{f.areaM2.toFixed(1)}</td>
                      <td className="text-right tabular-nums">{toPy(f.areaM2).toFixed(1)}</td>
                      <td className="text-right tabular-nums text-ink-2">{f.exclM2 ? f.exclM2.toFixed(1) : '—'}</td>
                      <td className="text-right tabular-nums">{f.units || (f.use === '근린생활시설' ? '1' : '—')}</td>
                      <td className="text-right tabular-nums text-ink-3">{f.level > 0 ? `${f.height.toFixed(1)}m` : '—'}</td>
                      <td className="text-right tabular-nums text-ink-3">{f.northGap != null ? `${f.northGap.toFixed(1)}m` : '—'}</td>
                    </tr>
                  ))}
                  <tr className="bg-sunken font-semibold"><td className="py-1.5 pl-1">합계</td><td /><td className="text-right tabular-nums">{r.totalM2.toFixed(1)}</td><td className="text-right tabular-nums">{toPy(r.totalM2).toFixed(1)}</td><td className="text-right tabular-nums">{r.floors.reduce((a, f) => a + f.exclM2, 0).toFixed(1)}</td><td className="text-right tabular-nums">{r.units}</td><td /><td /></tr>
                </tbody>
              </table>
            </div>
          </Card>

          {r.usedSunlight && <Drawings s={s} r={r} />}

          <Card className="p-4 sm:p-5">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-bold">규모 검토 · 확인 사항</h3>
              <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11.5px] font-bold text-ok">✓ 충족 {counts.ok}</span>
              <span className="rounded-full bg-sunken px-2 py-0.5 text-[11.5px] font-bold text-ink-2">ⓘ 확인 {counts.note}</span>
              <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-bold text-warn">⚠ 주의 {counts.warn}</span>
            </div>
            <p className="mb-3 text-[12.5px] text-ink-3">값마다 출처를 붙였습니다. 법·조례 숫자는 [설정 → 법규 기준표]에서 근거와 확인일을 볼 수 있습니다.</p>
            <ul className="grid gap-2">
              {r.checks.map((c) => (
                <li key={c.item} className="flex items-start gap-2.5 rounded-lg bg-sunken px-3 py-2">
                  <span className={cx('mt-0.5', c.status === 'ok' ? 'text-ok' : c.status === 'warn' ? 'text-warn' : 'text-ink-3')}>{c.status === 'ok' ? <CheckIcon size={15} /> : c.status === 'warn' ? <AlertTriangle size={15} /> : <Info size={15} />}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5"><b className="text-sm">{c.item}</b><span className="text-sm">{c.value}</span></div>
                    <div className="text-[12px] text-ink-3">{c.rule}</div>
                  </div>
                  <Src s={c.source} />
                </li>
              ))}
              {(land?.plans ?? []).length > 0 && (
                <li className="flex items-start gap-2.5 rounded-lg bg-warn-soft/60 px-3 py-2">
                  <span className="mt-0.5 text-warn"><AlertTriangle size={15} /></span>
                  <div className="min-w-0 flex-1 text-sm"><b>토지이용계획</b> {land!.plans.join(' · ')}<div className="text-[12px] text-ink-3">지구단위계획·정비구역 등은 결정 내용에 따라 용적률·높이·용도가 달라집니다.</div></div>
                  <Src s="check" />
                </li>
              )}
            </ul>
          </Card>
          <p className="text-[12px] text-ink-3">※ 토지 매입·기획 단계의 사전 검토용 개략 계산입니다. 인허가와 실시설계는 건축사사무소 검토가 필요합니다.</p>
        </div>
      </div>
    </div>
  );
}

/** 서버가 준 실패 이유를 사람이 알아듣는 말 + 해결 방법으로 */
export function explainLookup(raw: string, query: string): { msg: string; tips: string[] } {
  const detail = raw.match(/\[(.*)\]\s*$/)?.[1] ?? '';
  const base = raw.replace(/\s*\[.*\]\s*$/, '');
  const tips: string[] = [];
  if (/인증키|키/.test(detail + base)) return { msg: '토지 정보 서버 연결 키에 문제가 있습니다.', tips: ['관리자에게 알려 주세요 (브이월드 인증키 확인 필요).'] };
  if (/HTTP 5\d\d|응답 오류|잠시 뒤|시간|timeout/i.test(base + detail)) return { msg: '정부 서버(브이월드)가 잠시 응답하지 않습니다.', tips: ['1~2분 뒤 다시 눌러 보세요.'] };
  if (/NOT_FOUND|찾지 못했습니다/.test(base + detail)) {
    if (!/(시|군|구)\s/.test(query)) tips.push('시·구까지 함께 넣어 보세요 (예: 안산시 단원구 와동 123-4).');
    if (/동동\s|동동$/.test(query)) tips.push("'○○동동'처럼 '동'이 두 번 들어가지 않았는지 확인해 주세요.");
    if (/\d+-\d+/.test(query)) tips.push('지번이 맞는지 확인해 주세요 (토지 분할·합병으로 번지가 바뀌었을 수 있음).');
    tips.push('지번 대신 도로명 주소로도 찾아 보세요 (예: ○○로 12).');
    tips.push('새로 조성된 택지는 지번이 아직 정리되지 않았을 수 있습니다.');
    return { msg: '브이월드에 이 주소가 없습니다.', tips };
  }
  return { msg: base || raw, tips };
}

function LimitCard({ label, limit, applied, rule, badge }: { label: string; limit: number | null; applied: number; rule: string; badge?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[12px] text-ink-3">{label}</span>
        <b className="text-[18px] tabular-nums">{limit == null ? '—' : `${limit}%`}</b>
        <span className="text-[12px] text-ink-3">적용 {applied.toFixed(1)}%</span>
        {badge && <span className="rounded bg-brand-soft px-1.5 text-[11px] font-semibold text-brand-ink">{badge}</span>}
      </div>
      <div className="mt-0.5 text-[11.5px] leading-snug text-ink-3">{rule}</div>
    </div>
  );
}

const Group = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="group" aria-label={label}>
    <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{label}</span>
    {children}
  </div>
);

function Row({ k, v, src }: { k: string; v: ReactNode; src: Source }) {
  return (
    <div className="flex items-center gap-2 border-b border-line py-1.5">
      <dt className="w-[96px] shrink-0 text-[12.5px] text-ink-3">{k}</dt>
      <dd className="min-w-0 flex-1 font-semibold">{v}</dd>
      <Src s={src} />
    </div>
  );
}

/** 지금 서 있는 건물 (건축물대장 표제부) → 철거비 면적 */
function ExistingBuildings({ land, d, setData }: { land: LandInfo; d: FeasibilityData; setData(f: (d: FeasibilityData) => void): void }) {
  const { toast } = useStore();
  const [list, setList] = useState<BuildingInfo[] | null>(null);
  const [err, setErr] = useState('');
  const key = land.parcels?.length ? land.parcels.map((p) => p.pnu).join(',') : land.pnu;
  useEffect(() => {
    let alive = true;
    setList(null); setErr('');
    buildingsOf(land).then((b) => { if (alive) setList(b); }).catch((e) => { if (alive) { setErr(e instanceof Error ? e.message : '건축물대장을 가져오지 못했습니다.'); setList([]); } });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = (list ?? []).reduce((a, b) => a + b.totalM2, 0);
  const demolish = d.groups.flatMap((g) => g.items).find((i) => /철거/.test(i.name));
  const apply = () => {
    const pyeong = Math.round(toPy(total) * 10) / 10;
    setData((x) => {
      const it = x.groups.flatMap((g) => g.items).find((i) => /철거/.test(i.name));
      if (it) { it.basis = 'qty'; it.qty = pyeong; it.note = `건축물대장 연면적 ${total.toFixed(1)}㎡ (${pyeong}평) × 평당 단가`; }
      else {
        const g = x.groups.find((y) => y.isConstruction) ?? x.groups[0];
        g?.items.push({ id: fid('ci'), name: '철거비', basis: 'qty', value: 600, qty: pyeong, note: `건축물대장 연면적 ${total.toFixed(1)}㎡ (${pyeong}평) × 평당 단가` });
      }
    });
    toast(`철거비 면적을 ${pyeong}평으로 넣었습니다. 지출 탭에서 평당 단가를 확인해 주세요.`);
  };
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-bold">지금 서 있는 건물</h3>
        <Badge tone="brand">건축물대장</Badge>
        <div className="flex-1" />
        {!!list?.length && <Button size="sm" onClick={apply}>철거비에 반영 ({toPy(total).toFixed(1)}평){demolish?.qty ? ` · 지금 ${demolish.qty}평` : ''}</Button>}
      </div>
      {list == null ? <Spinner /> : err ? <p className="text-[13px] text-danger">{err}</p> : !list.length ? <p className="text-[13px] text-ink-3">등록된 건물이 없습니다 (나대지이거나 무허가 건물일 수 있음 — 현장 확인 필요).</p> : (
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead><tr className="border-b border-line text-left text-[12px] text-ink-3"><th className="py-1.5 font-semibold">용도</th><th className="font-semibold">구조</th><th className="text-right font-semibold">연면적</th><th className="text-right font-semibold">층수</th><th className="text-right font-semibold">사용승인</th></tr></thead>
            <tbody>
              {list.map((b, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  <td className="py-1.5 font-semibold">{b.mainUse || '-'}{b.name && <span className="ml-1 font-normal text-ink-3">{b.name}</span>}</td>
                  <td>{b.structure || '-'}</td>
                  <td className="text-right tabular-nums">{m2(b.totalM2)} <span className="text-ink-3">({py(b.totalM2)})</span></td>
                  <td className="text-right tabular-nums">지하{b.floorsBelow} / 지상{b.floorsAbove}</td>
                  <td className="text-right tabular-nums">{b.approvedOn ? `${b.approvedOn.slice(0, 4)}년 (${new Date().getFullYear() - Number(b.approvedOn.slice(0, 4))}년 됨)` : '-'}</td>
                </tr>
              ))}
              <tr className="bg-sunken font-semibold">
                <td className="py-1.5 pl-1">합계 {list.length}동</td><td />
                <td className="text-right tabular-nums">{m2(total)} <span className="font-normal text-ink-3">({py(total)})</span></td>
                <td className="text-right tabular-nums text-ink-3">건축면적 {m2(list.reduce((a, b) => a + b.archM2, 0))}</td><td />
              </tr>
            </tbody>
          </table>
          <p className="mt-1.5 text-[12px] text-ink-3">연면적 합계는 철거비 면적에 쓰고, 리모델링 검토 때도 참고합니다.</p>
        </div>
      )}
    </Card>
  );
}

function LandCard({ land }: { land: LandInfo }) {
  const total = land.officialPrice != null ? (land.officialPrice * land.landM2) / 1000 : null; // 천원
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-bold">토지 정보</h3>
        <Badge tone={land.source === 'public' ? 'brand' : 'note'}>{land.source === 'public' ? `공공데이터 · ${new Date(land.fetchedAt).toLocaleDateString('ko-KR')} 조회` : '체험판 예시 (가상의 값)'}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <Info2 k="주소" v={land.address} wide />
        <Info2 k="지목" v={land.jimok || '확인 필요'} />
        <Info2 k="용도지역" v={zoningOfLand(land) || '확인 필요'} />
        <Info2 k="대지면적" v={`${m2(land.landM2)} · ${py(land.landM2)}`} />
        <Info2 k={`개별공시지가${land.priceYear ? ` (${land.priceYear})` : ''}`} v={land.officialPrice != null ? `${land.officialPrice.toLocaleString('ko-KR')}원/㎡ · 평당 ${Math.round(land.officialPrice * 3.305785 / 10000).toLocaleString('ko-KR')}만원` : '확인 필요'} />
        <Info2 k="공시지가 × 면적" v={total != null ? `${won(total)}천원 (${(total / 100_000).toFixed(1)}억)` : '-'} />
        <Info2 k="도로 · 형상" v={[land.roadSide, land.shape].filter(Boolean).join(' · ') || '확인 필요'} />
      </div>
      {!!land.parcels?.length && (
        <div className="mt-3 overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead><tr className="border-b border-line text-left text-[12px] text-ink-3"><th className="py-1.5 font-semibold">필지 ({land.parcels.length})</th><th className="font-semibold">지목</th><th className="font-semibold">용도지역</th><th className="text-right font-semibold">면적</th><th className="text-right font-semibold">공시지가</th></tr></thead>
            <tbody>
              {land.parcels.map((p, i) => (
                <tr key={p.pnu ?? i} className="border-b border-line last:border-0">
                  <td className="py-1.5">{p.address.replace(/ \(예시\)$/, '')}</td><td>{p.jimok || '-'}</td><td>{p.zoning || '-'}</td>
                  <td className="text-right tabular-nums">{m2(p.landM2)} <span className="text-ink-3">({py(p.landM2)})</span></td>
                  <td className="text-right tabular-nums">{p.officialPrice != null ? `${p.officialPrice.toLocaleString('ko-KR')}원/㎡` : '-'}</td>
                </tr>
              ))}
              <tr className="bg-sunken font-semibold"><td className="py-1.5 pl-1">합계</td><td /><td /><td className="text-right tabular-nums">{m2(land.landM2)} ({py(land.landM2)})</td><td className="text-right tabular-nums">{land.officialPrice != null ? `평균 ${land.officialPrice.toLocaleString('ko-KR')}원/㎡` : '-'}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[12px] text-ink-3">공시지가는 세금 기준 가격이라 실제 매입가(시세)와 다릅니다.{land.parcels?.length ? ' 여러 필지는 면적으로 가중 평균했습니다.' : ''}</p>
      {land.pnu && /^\d{19}$/.test(land.pnu) && (
        <a href={`https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?pnu=${land.pnu}&mode=search&isNoScr=script`} target="_blank" rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-semibold text-brand hover:bg-brand-soft">
          토지이음에서 토지이용계획확인원 보기 ↗
        </a>
      )}
      {land.plans.some((p) => /지구단위|정비|재개발|재건축|특별계획/.test(p)) && (
        <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn"><b>지구단위계획·정비구역 안의 땅입니다.</b> 실제 건폐율·용적률·높이는 그 계획에서 정한 값을 따릅니다 (공공 API로는 받을 수 없음). 토지이음에서 결정 내용을 확인하고 [검토 조건]의 건폐율·용적률 칸에 넣어 주세요.</p>
      )}
    </Card>
  );
}

const Info2 = ({ k, v, wide }: { k: string; v: string; wide?: boolean }) => (
  <div className={cx('min-w-0 rounded-lg bg-sunken px-2.5 py-1.5', wide && 'col-span-2')}>
    <div className="text-[11.5px] text-ink-3">{k}</div>
    <div className="break-keep font-semibold">{v}</div>
  </div>
);

/* ───────────── 단면도 · 배치도 (개략) ───────────── */

function Drawings({ s, r }: { s: ScaleInput; r: ScaleResult }) {
  const D = s.depthNS, W = s.widthEW;
  const above = r.floors.filter((f) => f.level > 0);
  const H = Math.max(r.height + 4, 14);
  // 단면: 가로 = 남(왼)→북(오른) 깊이, 세로 = 높이
  const sw = 360, sh = 260, pad = 28;
  const sx = (sw - pad * 2) / D, sy = (sh - pad * 2) / H, k = Math.min(sx, sy);
  const X = (m: number) => pad + m * k;
  const Y = (h: number) => sh - pad - h * k;
  let bottom = 0;
  const w0 = Math.max(1, W - s.sideGap);
  const blocks = above.map((f) => {
    // 필로티 층은 바닥 면적이 아니라 건물 윤곽(건축면적)으로 그린다
    const area = f.level === 1 && !f.counted ? r.buildingM2 : f.areaM2;
    const depth = Math.min(D - s.southGap - (f.northGap ?? 0), area / w0);
    const b = { x: s.southGap, w: Math.max(0, depth), y0: bottom, y1: f.top, f };
    bottom = f.top;
    return b;
  });
  // 정북 사선: 높이를 조금씩 올리며 띄움 거리를 따라 그린다 (구간이 바뀌는 곳에서 꺾임)
  const env: string[] = [];
  for (let h = 0; h <= H + 0.01; h += 0.25) env.push(`${X(Math.max(0, D - northGapAt(Math.max(h, 0.01), s.region)))},${Y(h)}`);
  // 배치: 가장 넓은 층 바닥
  const typical = blocks.reduce((a, b) => (b.w > a.w ? b : a), blocks[0] ?? { x: 0, w: 0 } as never);
  const pw = 220, ph = 260, pk = Math.min((pw - 40) / W, (ph - 50) / D);
  const PX = (m: number) => 20 + m * pk, PY = (m: number) => 30 + m * pk; // 위가 북
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="mb-1 text-[15px] font-bold">단면 · 배치 (개략)</h3>
      <p className="mb-3 text-[12.5px] text-ink-3">점선은 정북 일조 사선 ({sunlightText(s.region)}). 층마다 북쪽이 물러납니다.</p>
      <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
        <svg viewBox={`0 0 ${sw} ${sh}`} className="w-full rounded-lg border border-line bg-surface" role="img" aria-label="단면도">
          <line x1={X(0)} y1={Y(0)} x2={X(D)} y2={Y(0)} stroke="currentColor" className="text-ink-3" />
          <line x1={X(D)} y1={Y(0)} x2={X(D)} y2={Y(H)} stroke="currentColor" strokeDasharray="2 3" className="text-ink-3" />
          <polyline points={env.join(' ')} fill="none" stroke="currentColor" strokeDasharray="5 4" className="text-danger" />
          {blocks.map((b) => (
            <g key={b.f.label}>
              <rect x={X(b.x)} y={Y(b.y1)} width={b.w * k} height={(b.y1 - b.y0) * k} className={b.f.counted ? 'fill-brand/20 stroke-brand' : 'fill-none stroke-ink-3'} strokeDasharray={b.f.counted ? undefined : '3 2'} strokeWidth={1} />
              <text x={X(b.x) + 4} y={Y(b.y1) + Math.min(12, (b.y1 - b.y0) * k - 2)} className="fill-ink-2 text-[9px]">{b.f.label}</text>
            </g>
          ))}
          <text x={X(0)} y={sh - 8} className="fill-ink-3 text-[9px]">남 (도로)</text>
          <text x={X(D) - 4} y={sh - 8} textAnchor="end" className="fill-ink-3 text-[9px]">북 (이웃 땅)</text>
          <text x={X(D - 5) - 4} y={Y(10) - 4} textAnchor="end" className="fill-danger text-[9px]">10m</text>
        </svg>
        <svg viewBox={`0 0 ${pw} ${ph}`} className="w-full rounded-lg border border-line bg-surface" role="img" aria-label="배치도">
          <rect x={PX(0)} y={PY(0)} width={W * pk} height={D * pk} fill="none" stroke="currentColor" strokeDasharray="4 3" className="text-ink-3" />
          {typical && <rect x={PX(s.sideGap / 2)} y={PY(D - typical.x - typical.w)} width={(W - s.sideGap) * pk} height={typical.w * pk} className="fill-brand/20 stroke-brand" />}
          <text x={PX(W / 2)} y={PY(D) + 14} textAnchor="middle" className="fill-ink-3 text-[9px]">도로 (남)</text>
          <text x={PX(W / 2)} y={18} textAnchor="middle" className="fill-ink-2 text-[10px] font-semibold">N ↑</text>
          <text x={PX(W) - 2} y={PY(0) + 10} textAnchor="end" className="fill-ink-3 text-[9px]">{W}×{D}m</text>
        </svg>
      </div>
      <p className="mt-2 text-[12px] text-ink-3">정북 띄움: 높이 {above.length ? above[above.length - 1].top.toFixed(1) : 0}m에서 {northGapAt(above.length ? above[above.length - 1].top : 0, s.region).toFixed(1)}m</p>
    </Card>
  );
}
