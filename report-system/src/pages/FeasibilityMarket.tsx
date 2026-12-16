import { AlertTriangle, GraduationCap, MapPinned, RefreshCw, Store, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, cx, Empty, Segmented, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { toPy, type FeasibilityData } from '../lib/feasibility';
import {
  DEFAULT_MONTHS_MARKET, DEFAULT_RADIUS, KIND_GROUPS, NEW_BUILD_YEARS, RADIUS_OPTIONS, TRADE_KINDS, applyMarketPrices, gapText, gapTone, kindLabel, landComparable, marketGaps, pyManwon, radiusLabel, schoolLevel, summarize,
  type MarketSnapshot, type NearbyResult, type TradeKind, type TradesResult,
} from '../lib/market';
import { useStore } from '../state/store';
import { KIND_COLOR, SiteMap } from './SiteMap';
import { TONE_TEXT } from './feasibilityUi';

/**
 * 주변 시세 (3단계): 국토부 실거래가 → 같은 법정동 최근 거래 → 우리 숫자와 비교(괴리율)
 *  · 시세는 평당 만원. 해제된 거래는 뺀다. 신고는 계약 후 30일 안이라 최근 달은 덜 모였을 수 있다
 */

const man = (v: number | null) => (v == null ? '-' : `${Math.round(v).toLocaleString('ko-KR')}만원`);

export function MarketTab({ d, setQuiet, setData }: { d: FeasibilityData; setQuiet(f: (d: FeasibilityData) => void): void; setData(f: (d: FeasibilityData) => void): void }) {
  const { toast } = useStore();
  const land = d.site?.land ?? null;
  const [months, setMonths] = useState<'12' | '24' | '36'>(String(d.market?.months ?? DEFAULT_MONTHS_MARKET) as '12' | '24' | '36');
  const [view, setView] = useState<'trades' | 'school' | 'shop'>('trades');
  const [res, setRes] = useState<TradesResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<'all' | TradeKind>('all');
  const [mapKey, setMapKey] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [radius, setRadius] = useState<number>(d.market?.radiusM ?? DEFAULT_RADIUS);
  const dRef = useRef(d);
  dRef.current = d;
  const [custom, setCustom] = useState(false);

  const ready = !!(land?.lawdCd && land.dong);
  const zoning = d.site?.scale.zoning || d.zoning || '';
  const load = useCallback(async () => {
    if (!land?.lawdCd || !land.dong) return;
    setBusy(true); setErr('');
    try {
      const r = await api.feasibility.trades({ lawdCd: land.lawdCd, dong: land.dong, addrPrefix: land.addrPrefix ?? '', kinds: TRADE_KINDS.map((k) => k.id), months: Number(months), radiusM: radius, lat: land.lat ?? null, lng: land.lng ?? null });
      setRes(r);
      const snap: MarketSnapshot = { at: r.fetchedAt, months: Number(months), dong: land.dong, kinds: TRADE_KINDS.map((k) => summarize(r.trades, k.id, k.id === 'land' ? zoning : undefined)), source: r.source, radiusM: radius, dongs: r.dongs };
      setQuiet((x) => { x.market = snap; });
      // 분양가 자동: 사람이 고치지 않은 줄은 새 시세(신축 평균)로 바꾼다
      const probe = structuredClone(dRef.current); probe.market = snap;
      const changed = applyMarketPrices(probe);
      if (changed) { setData((x) => { applyMarketPrices(x); }); toast(`분양가 ${changed}줄을 주변 시세(신축 평균)로 바꿨습니다. [저장]을 눌러 주세요.`); }
    } catch (e) { const m = e instanceof Error ? e.message : '실거래가를 가져오지 못했습니다.'; setErr(m); toast(m, 'error'); }
    finally { setBusy(false); }
  }, [land?.lawdCd, land?.dong, land?.addrPrefix, land?.lat, land?.lng, months, radius, setQuiet, toast, zoning]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void api.feasibility.mapKey().then(setMapKey).catch(() => setMapKey(null)); }, []);

  const gaps = useMemo(() => marketGaps(d, d.market ?? null), [d]);
  const sums = useMemo(() => TRADE_KINDS.map((k) => summarize(res?.trades ?? [], k.id, k.id === 'land' ? zoning : undefined)), [res, zoning]);
  const list = (res?.trades ?? []).filter((t) => filter === 'all' || t.kind === filter);

  if (!ready) {
    return <Empty title="주소로 토지 정보를 먼저 찾아 주세요" icon={<MapPinned size={26} />}>[규모 검토] 탭에서 주소를 찾으면, 같은 동네의 국토부 실거래가를 모아 보여 줍니다.</Empty>;
  }

  const avgArea = (k: TradeKind) => {
    const xs = (res?.trades ?? []).filter((t) => t.kind === k && (k !== 'land' || landComparable(t, zoning)) && t.areaM2 > 0).map((t) => t.areaM2);
    return xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null;
  };
  const siteLL = land!.lat != null && land!.lng != null ? { lat: land!.lat, lng: land!.lng } : null;

  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <div className="max-w-full overflow-x-auto scrollbar-thin">
        <Segmented<'trades' | 'school' | 'shop'> value={view} onChange={setView} options={[
          { id: 'trades', label: <span className="inline-flex items-center gap-1.5"><TrendingUp size={14} />실거래 시세</span> },
          { id: 'school', label: <span className="inline-flex items-center gap-1.5"><GraduationCap size={14} />학교</span> },
          { id: 'shop', label: <span className="inline-flex items-center gap-1.5"><Store size={14} />상권</span> },
        ]} />
      </div>
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[15px] font-bold">{land!.dong} {radiusLabel(radius)} {view === 'trades' ? '실거래가' : view === 'school' ? '학교' : '상권'}</h3>
          <Badge tone={res?.source === 'demo' ? 'note' : 'brand'}>{res?.source === 'demo' ? '체험판: 가상의 값' : view === 'trades' ? '국토부 실거래가 (공공데이터)' : view === 'school' ? '카카오 지도 장소' : '카카오 장소 · 소상공인 상가정보'}</Badge>
          {res && view === 'trades' && <span className="text-[12.5px] text-ink-3">{res.from} ~ {res.to} · {res.trades.length}건</span>}
          <div className="flex-1" />
          {view === 'trades' && <Segmented<'12' | '24' | '36'> value={months} onChange={setMonths} options={[{ id: '12', label: '최근 1년' }, { id: '24', label: '2년' }, { id: '36', label: '3년' }]} />}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-ink-2">범위</span>
          <div className="max-w-full overflow-x-auto scrollbar-thin">
            <Segmented<string> value={custom ? 'x' : String(radius)} onChange={(v) => { if (v === 'x') { setCustom(true); return; } setCustom(false); setRadius(Number(v)); }}
              options={[...RADIUS_OPTIONS.map((m) => ({ id: String(m), label: m === 0 ? '같은 동만' : m >= 1000 ? `${m / 1000}km` : `${m}m` })), { id: 'x', label: '직접' }]} />
          </div>
          {custom && (
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); const v = Number(new FormData(e.currentTarget).get('r')); if (v > 0) setRadius(Math.min(3000, Math.round(v))); }}>
              <input name="r" type="number" min={100} max={3000} step={100} defaultValue={radius || 1000} className="h-8 w-24 rounded-lg border border-line bg-surface px-2 text-right text-sm" aria-label="반경(m)" />
              <span className="text-[13px] text-ink-3">m</span>
              <Button size="sm" type="submit">적용</Button>
            </form>
          )}
          {radius > 0 && land!.lat == null && <span className="text-[12px] text-warn">사업지 위치가 없어 같은 동만 봅니다</span>}
          {view === 'trades' && res?.dongs && res.dongs.length > 1 && <span className="text-[12px] text-ink-3">모은 동 {res.dongs.length}곳: {res.dongs.slice(0, 8).join(', ')}{res.dongs.length > 8 ? ' …' : ''}</span>}
          <div className="flex-1" />
          {view === 'trades' && <Button size="sm" onClick={() => void load()} disabled={busy}>{busy ? <Spinner /> : <RefreshCw size={14} />}다시 불러오기</Button>}
        </div>
        {view === 'trades' && err && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-danger"><AlertTriangle size={14} />{err}</p>}
        {view === 'trades' && res?.note && <p className="mt-2 text-[12px] text-ink-3">{res.note}</p>}
      </Card>

      {view !== 'trades' ? <NearbyView view={view} site={siteLL} radius={radius || 1000} mapKey={mapKey} outline={land!.outline} outlines={land!.outlines} /> : busy && !res ? <div className="flex justify-center py-10"><Spinner /></div> : res && (<>
        {/* 괴리율: 우리 숫자 vs 주변 시세 */}
        <Card className="p-4 sm:p-5">
          <h3 className="mb-1 text-[15px] font-bold">우리 숫자 vs 주변 시세</h3>
          <p className="mb-3 text-[12.5px] text-ink-3">토지는 <b>최근 1년 최고가</b>, 분양가는 <b>신축 평균</b>과 비교합니다. <b className="text-ok">초록</b> 시세 이하 · <b className="text-warn">노랑</b> 10% 이내 높음 · <b className="text-danger">빨강</b> 10% 넘게 높음</p>
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold">항목</th><th className="text-right font-semibold">우리 값</th><th className="text-right font-semibold">비교 시세</th><th className="text-right font-semibold">차이</th><th className="pl-3 font-semibold">참고</th>
              </tr></thead>
              <tbody>
                {gaps.map((g) => {
                  const tone = gapTone(g.gap);
                  return (
                    <tr key={g.key} className="border-b border-line last:border-0">
                      <td className="py-2 font-semibold">{g.label}</td>
                      <td className="text-right tabular-nums">{man(g.ours)}</td>
                      <td className="text-right tabular-nums">{man(g.market)}<span className="ml-1 text-[11.5px] text-ink-3">({g.count}건)</span></td>
                      <td className={cx('text-right font-bold tabular-nums', TONE_TEXT[tone])}>{g.gap == null ? '-' : <>{tone === 'danger' && <AlertTriangle size={13} className="mr-1 inline" />}{gapText(g.gap)}</>}</td>
                      <td className="pl-3 text-[12px] text-ink-3">{g.note || (g.count < 5 && g.market != null ? '거래가 적어 참고만' : '')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {land!.officialPrice != null && land!.landM2 > 0 && (
            <p className="mt-2 text-[12px] text-ink-3">
              참고: 공시지가 평당 {man(land!.officialPrice * 3.305785 / 10000)}
              {sums[0].median != null && <> · 주변 토지 시세로 본 이 땅 값 약 {(sums[0].median * (land!.landM2 / 3.305785) / 10000).toFixed(1)}억</>}
            </p>
          )}
        </Card>

        {/* 종류별 시세: 토지 · 주거 · 상업 */}
        <Card className="p-0">
          <div className="px-4 pt-4 sm:px-5">
            <h3 className="text-[15px] font-bold">종류별 시세 <span className="text-[12px] font-normal text-ink-3">금액은 모두 <b>평당 가격(만원/평)</b> · 면적 기준은 종류마다 다름</span></h3>
            <p className="text-[12px] text-ink-3">토지는 우리 땅과 비교할 만한 거래만 셉니다: 지목 '대' · 같은 용도지역({zoning || '확인 필요'}) · 지분거래 제외. <b className="text-ok">신축 평균</b>은 준공 {NEW_BUILD_YEARS}년 이내 거래(3건 미만이면 전체)를 위아래 10% 빼고 낸 평균으로, 수지표 단가에 자동으로 들어갑니다. <b>호당 환산</b> = 신축 평균 × 거래 평균 면적.</p>
          </div>
          <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[860px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold">종류 · 면적 기준</th><th className="text-right font-semibold">거래</th><th className="text-right font-semibold">평균 면적</th><th className="text-right font-semibold">평균</th><th className="text-right font-semibold">중위</th><th className="text-right font-semibold">신축 평균 <span className="font-normal">(단가 기준)</span></th><th className="text-right font-semibold">호당 환산</th><th className="text-right font-semibold">최근 1년 최고가</th><th className="pl-3 font-semibold">참고</th>
              </tr></thead>
              {KIND_GROUPS.map((g) => (
                <tbody key={g.id}>
                  <tr className="bg-sunken/70"><td colSpan={9} className="py-1.5 pl-2 text-[12.5px] font-bold">{g.label} <span className="font-normal text-ink-3">· {g.desc}</span></td></tr>
                  {g.kinds.map((k) => sums.find((x) => x.kind === k)!).map((s) => {
                    const area = avgArea(s.kind);
                    const housing = g.id === 'housing';
                    const per = s.newAvg ?? s.mean ?? null;
                    return (
                      <tr key={s.kind} className="border-b border-line last:border-0">
                        <td className="py-1.5 font-semibold"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[s.kind] }} />{kindLabel(s.kind)} <span className="text-[11.5px] font-normal text-ink-3">{TRADE_KINDS.find((k) => k.id === s.kind)?.area}</span></td>
                        <td className="text-right tabular-nums">{s.count}</td>
                        <td className="text-right tabular-nums text-ink-2">{area == null ? '-' : <>{toPy(area).toFixed(1)}평 <span className="text-[11px] text-ink-3">{Math.round(area)}㎡</span></>}</td>
                        <td className="text-right tabular-nums">{man(s.mean ?? null)}</td>
                        <td className="text-right tabular-nums">{man(s.median)}</td>
                        <td className="text-right font-semibold tabular-nums text-ok">{!housing ? '—' : man(s.newAvg ?? null)}{housing && s.newAvg != null && <span className="ml-1 text-[11px] font-normal text-ink-3">{s.newBasis === 'new' ? `${s.newCount}건` : '전체'}</span>}</td>
                        <td className="text-right tabular-nums">{housing && per != null && area != null ? `${(per * toPy(area) / 10000).toFixed(2)}억` : '—'}</td>
                        <td className={cx('text-right tabular-nums', g.id === 'land' && 'font-bold')}>{man(s.max12 ?? null)}{s.max12Ym && <span className="ml-1 text-[11px] font-normal text-ink-3">{s.max12Ym}</span>}</td>
                        <td className="pl-3 text-[12px] text-ink-3">{s.kind === 'land' ? (s.excluded ? `조건 밖 ${s.excluded}건 제외` : '') : s.kind === 'house' ? '건물값 포함 — 땅값 참고용' : s.kind === 'presale' ? '신축 분양가에 가장 가까움' : s.kind === 'commercial' ? '건물면적 기준 · 참고용' : s.kind === 'rowhouse' ? '도시형생활주택 단가 기준' : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
            {sums[0].count === 0 && (sums[0].excluded ?? 0) > 0 && <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn">비교 조건에 맞는 토지 거래가 없습니다. 다른 지목(전·답·임야)·다른 용도지역·지분거래 {sums[0].excluded}건은 땅값 판단에 맞지 않아 뺐습니다. 도심은 땅이 대부분 건물과 함께 팔려 <b>단독·다가구</b> 거래로 잡힙니다 — 그 대지 평당가를 함께 보세요.</p>}
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <h3 className="mb-2 text-[15px] font-bold">지도</h3>
          <SiteMap site={siteLL ?? res.site} trades={res.trades} mapKey={mapKey} outline={land!.outline} outlines={land!.outlines} radiusM={radius} />
        </Card>

        <Card className="p-0">
          <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
            <h3 className="text-[15px] font-bold">실거래가 목록</h3>
            <div className="flex-1" />
            <div className="max-w-full overflow-x-auto scrollbar-thin">
              <Segmented<'all' | TradeKind> value={filter} onChange={setFilter} options={[{ id: 'all', label: `전체 ${res.trades.length}` }, ...TRADE_KINDS.map((k) => ({ id: k.id, label: `${k.label} ${sums.find((s) => s.kind === k.id)?.count ?? 0}` }))]} />
            </div>
          </div>
          <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold">계약</th><th className="font-semibold">종류</th><th className="font-semibold">동 · 지번 · 이름</th><th className="text-right font-semibold">거리</th><th className="text-right font-semibold">면적(㎡·평)</th><th className="text-right font-semibold">실거래가(만원)</th><th className="text-right font-semibold">평당(만원)</th><th className="text-right font-semibold">층</th><th className="text-right font-semibold">건축</th><th className="pl-3 font-semibold">용도</th>
              </tr></thead>
              <tbody>
                {list.slice(0, more ? 150 : 15).map((t) => (
                  <tr key={t.id} className={cx('border-b border-line last:border-0', !landComparable(t, zoning) && 'text-ink-3')} title={!landComparable(t, zoning) ? '비교 조건 밖 (지목·용도지역·지분)' : undefined}>
                    <td className="py-1.5 tabular-nums">{t.ym}{t.day ? `-${String(t.day).padStart(2, '0')}` : ''}</td>
                    <td><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: KIND_COLOR[t.kind] }} />{kindLabel(t.kind)}</td>
                    <td>{t.dong !== land!.dong && <span className="mr-1 text-ink-3">{t.dong}</span>}{t.jibun}{t.name && <span className="ml-1 text-ink-3">{t.name}</span>}</td>
                    <td className="text-right tabular-nums text-ink-3">{t.dist != null ? (t.dist >= 1000 ? `${(t.dist / 1000).toFixed(1)}km` : `${t.dist}m`) : '—'}</td>
                    <td className="text-right tabular-nums">{t.areaM2.toLocaleString('ko-KR')} <span className="text-[11px] text-ink-3">{toPy(t.areaM2).toFixed(1)}평</span></td>
                    <td className="text-right tabular-nums">{t.priceManwon.toLocaleString('ko-KR')}</td>
                    <td className="text-right font-semibold tabular-nums">{Math.round(pyManwon(t)).toLocaleString('ko-KR')}</td>
                    <td className="text-right tabular-nums">{t.floor ?? '—'}</td>
                    <td className="text-right tabular-nums">{t.buildYear ?? '—'}</td>
                    <td className="pl-3 text-ink-3">{t.use}{t.share ? ' · 지분' : ''}{!landComparable(t, zoning) && <span className="ml-1 rounded bg-sunken px-1 text-[11px]">제외</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!more && list.length > 15 && <div className="mt-2 text-center"><Button size="sm" tone="ghost" onClick={() => setMore(true)}>{Math.min(150, list.length) - 15}건 더 보기</Button></div>}
            {more && list.length > 150 && <p className="mt-2 text-[12px] text-ink-3">최근 150건만 보여 줍니다. 통계는 전체 {list.length}건으로 계산합니다.</p>}
            {!list.length && <p className="py-6 text-center text-[13px] text-ink-3">이 기간에 거래가 없습니다.</p>}
          </div>
        </Card>
        <p className="text-[12px] text-ink-3">※ 국토부 실거래가 공개 자료(신고 기준, 해제 거래 제외, 위에서 고른 범위). 계약 후 30일 안에 신고하므로 최근 달은 덜 모였을 수 있습니다.</p>
      </>)}
    </div>
  );
}

/* ───────────── 주변 학교 · 상권 ───────────── */

const LEVEL_COLOR: Record<string, string> = { 초등학교: '#1f8a5b', 중학교: '#257de0', 고등학교: '#8a5cd6', 대학교: '#c2410c', 기타: '#6b7482' };

function NearbyView({ view, site, radius, mapKey, outline, outlines }: { view: 'school' | 'shop'; site: { lat: number; lng: number } | null; radius: number; mapKey: string | null; outline?: [number, number][] | null; outlines?: [number, number][][] | null }) {
  const [res, setRes] = useState<NearbyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    if (!site) return;
    setBusy(true); setErr('');
    try { setRes(await api.feasibility.nearby({ lat: site.lat, lng: site.lng, radiusM: radius })); }
    catch (e) { setErr(e instanceof Error ? e.message : '가져오지 못했습니다.'); }
    finally { setBusy(false); }
  }, [site?.lat, site?.lng, radius]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  if (!site) return <Empty title="사업지 위치가 없습니다" icon={<MapPinned size={26} />}>주소로 토지 정보를 찾으면 반경 안의 학교·상권을 보여 줍니다.</Empty>;
  if (busy && !res) return <div className="flex justify-center py-10"><Spinner /></div>;
  if (err) return <p className="flex items-center gap-1.5 text-[13px] text-danger"><AlertTriangle size={14} />{err}</p>;
  if (!res) return null;
  const count = (code: string) => res.counts.find((c) => c.code === code)?.count ?? null;
  const notes = res.notes.length > 0 && <p className="text-[12px] text-ink-3">{res.notes.join(' ')}</p>;

  if (view === 'school') {
    const levels = ['초등학교', '중학교', '고등학교', '대학교', '기타'] as const;
    const by = Object.fromEntries(levels.map((l) => [l, res.schools.filter((s) => schoolLevel(s) === l)])) as Record<(typeof levels)[number], NearbyResult['schools']>;
    const places = res.schools.map((s) => ({ lat: s.lat, lng: s.lng, name: s.name, sub: `${schoolLevel(s)} · ${s.dist != null ? `${s.dist}m` : ''}`, color: LEVEL_COLOR[schoolLevel(s)] }));
    return (
      <div className="grid gap-4 [&>*]:min-w-0">
        <Card className="p-4 sm:p-5">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {levels.slice(0, 4).map((l) => <Stat key={l} label={l} v={by[l].length} color={LEVEL_COLOR[l]} />)}
            <Stat label="어린이집·유치원" v={count('PS3')} />
            <Stat label="학원" v={count('AC5')} />
          </div>
          <p className="mt-2 text-[12px] text-ink-3">반경 {radius >= 1000 ? `${radius / 1000}km` : `${radius}m`} 안 · 카카오 지도 장소 기준{res.schools.length >= 45 ? ' (학교는 가까운 45곳까지 목록)' : ''}. 학교 배정(학군)은 교육청 자료로 따로 확인해야 합니다.</p>
          {notes}
        </Card>
        <Card className="p-4 sm:p-5">
          <h3 className="mb-2 text-[15px] font-bold">지도</h3>
          <SiteMap site={site} trades={[]} mapKey={mapKey} outline={outline} outlines={outlines} radiusM={radius} places={places} placeLegend={levels.filter((l) => by[l].length).map((l) => ({ label: l, color: LEVEL_COLOR[l] }))} />
        </Card>
        <Card className="p-0">
          <h3 className="px-4 pt-4 text-[15px] font-bold sm:px-5">학교 목록 <span className="text-[12px] font-normal text-ink-3">가까운 순</span></h3>
          <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3"><th className="py-1.5 font-semibold">학교</th><th className="font-semibold">구분</th><th className="text-right font-semibold">거리</th><th className="pl-3 font-semibold">주소</th></tr></thead>
              <tbody>
                {res.schools.map((s, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="py-1.5 font-semibold"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: LEVEL_COLOR[schoolLevel(s)] }} />{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{s.name}</a> : s.name}</td>
                    <td>{schoolLevel(s)}</td>
                    <td className="text-right tabular-nums">{s.dist != null ? (s.dist >= 1000 ? `${(s.dist / 1000).toFixed(1)}km` : `${s.dist}m`) : '—'}</td>
                    <td className="pl-3 text-ink-3">{s.address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!res.schools.length && <p className="py-6 text-center text-[13px] text-ink-3">반경 안에 학교가 없습니다{res.notes.length ? ' (위 안내 확인)' : ''}.</p>}
          </div>
        </Card>
      </div>
    );
  }

  const maxStore = Math.max(1, ...(res.stores ?? []).map((x) => x.count));
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4 sm:p-5">
        <h3 className="mb-2 text-[15px] font-bold">생활 편의시설 <span className="text-[12px] font-normal text-ink-3">반경 안 개수 (카카오 지도 장소)</span></h3>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {res.counts.filter((c) => c.code !== 'SC4').map((c) => <Stat key={c.code} label={c.label} v={c.count} />)}
        </div>
        {notes}
      </Card>
      <Card className="p-4 sm:p-5">
        <h3 className="mb-1 text-[15px] font-bold">업종별 상가 수 <span className="text-[12px] font-normal text-ink-3">소상공인시장진흥공단 상가(상권)정보</span></h3>
        {res.stores == null ? <p className="text-[13px] text-ink-3">상가(상권)정보는 공공데이터포털 활용신청이 끝나면 나옵니다.</p> : !res.stores.length ? <p className="text-[13px] text-ink-3">반경 안에 등록된 상가가 없습니다.</p> : (
          <>
            <p className="mb-2 text-[12px] text-ink-3">반경 안 상가 {res.storeTotal.toLocaleString()}곳 · 업종 대분류별</p>
            <ul className="grid gap-1.5">
              {res.stores.map((x) => (
                <li key={x.label} className="grid grid-cols-[110px_1fr_56px] items-center gap-2 text-[13px]">
                  <span className="truncate font-semibold">{x.label}</span>
                  <span className="h-2.5 rounded-full bg-sunken"><span className="block h-2.5 rounded-full bg-brand/70" style={{ width: `${(x.count / maxStore) * 100}%` }} /></span>
                  <span className="text-right tabular-nums">{x.count.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, v, color }: { label: string; v: number | null; color?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-sunken px-2.5 py-2">
      <div className="flex items-center gap-1.5 truncate text-[11.5px] text-ink-3">{color && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />}{label}</div>
      <div className="text-[18px] font-extrabold tabular-nums">{v == null ? '—' : v.toLocaleString()}</div>
    </div>
  );
}
