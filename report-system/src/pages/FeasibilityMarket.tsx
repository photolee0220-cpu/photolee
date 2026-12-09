import { AlertTriangle, MapPinned, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, cx, Empty, Segmented, Spinner } from '../components/ui';
import { api } from '../lib/client';
import type { FeasibilityData } from '../lib/feasibility';
import {
  TRADE_KINDS, gapText, gapTone, kindLabel, landComparable, marketGaps, pyManwon, summarize,
  type MarketSnapshot, type TradeKind, type TradesResult,
} from '../lib/market';
import { useStore } from '../state/store';
import { KIND_COLOR, SiteMap } from './SiteMap';
import { TONE_TEXT } from './feasibilityUi';

/**
 * 주변 시세 (3단계): 국토부 실거래가 → 같은 법정동 최근 거래 → 우리 숫자와 비교(괴리율)
 *  · 시세는 평당 만원. 해제된 거래는 뺀다. 신고는 계약 후 30일 안이라 최근 달은 덜 모였을 수 있다
 */

const man = (v: number | null) => (v == null ? '-' : `${Math.round(v).toLocaleString('ko-KR')}만원`);

export function MarketTab({ d, setQuiet }: { d: FeasibilityData; setQuiet(f: (d: FeasibilityData) => void): void }) {
  const { toast } = useStore();
  const land = d.site?.land ?? null;
  const [months, setMonths] = useState<'12' | '24' | '36'>(String(d.market?.months ?? 24) as '12' | '24' | '36');
  const [res, setRes] = useState<TradesResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<'all' | TradeKind>('all');
  const [mapKey, setMapKey] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  const ready = !!(land?.lawdCd && land.dong);
  const zoning = d.site?.scale.zoning || d.zoning || '';
  const load = useCallback(async () => {
    if (!land?.lawdCd || !land.dong) return;
    setBusy(true); setErr('');
    try {
      const r = await api.feasibility.trades({ lawdCd: land.lawdCd, dong: land.dong, addrPrefix: land.addrPrefix ?? '', kinds: TRADE_KINDS.map((k) => k.id), months: Number(months) });
      setRes(r);
      const snap: MarketSnapshot = { at: r.fetchedAt, months: Number(months), dong: land.dong, kinds: TRADE_KINDS.map((k) => summarize(r.trades, k.id, k.id === 'land' ? zoning : undefined)), source: r.source };
      setQuiet((x) => { x.market = snap; });
    } catch (e) { const m = e instanceof Error ? e.message : '실거래가를 가져오지 못했습니다.'; setErr(m); toast(m, 'error'); }
    finally { setBusy(false); }
  }, [land?.lawdCd, land?.dong, land?.addrPrefix, months, setQuiet, toast, zoning]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void api.feasibility.mapKey().then(setMapKey).catch(() => setMapKey(null)); }, []);

  const gaps = useMemo(() => marketGaps(d, d.market ?? null), [d]);
  const sums = useMemo(() => TRADE_KINDS.map((k) => summarize(res?.trades ?? [], k.id, k.id === 'land' ? zoning : undefined)), [res, zoning]);
  const list = (res?.trades ?? []).filter((t) => filter === 'all' || t.kind === filter);

  if (!ready) {
    return <Empty title="주소로 토지 정보를 먼저 찾아 주세요" icon={<MapPinned size={26} />}>[규모 검토] 탭에서 주소를 찾으면, 같은 동네의 국토부 실거래가를 모아 보여 줍니다.</Empty>;
  }

  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[15px] font-bold">{land!.dong} 실거래</h3>
          <Badge tone={res?.source === 'demo' ? 'note' : 'brand'}>{res?.source === 'demo' ? '체험판: 가상의 거래' : '국토부 실거래가 (공공데이터)'}</Badge>
          {res && <span className="text-[12.5px] text-ink-3">{res.from} ~ {res.to} · {res.trades.length}건</span>}
          <div className="flex-1" />
          <Segmented<'12' | '24' | '36'> value={months} onChange={setMonths} options={[{ id: '12', label: '최근 1년' }, { id: '24', label: '2년' }, { id: '36', label: '3년' }]} />
          <Button size="sm" onClick={() => void load()} disabled={busy}>{busy ? <Spinner /> : <RefreshCw size={14} />}다시 불러오기</Button>
        </div>
        {err && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-danger"><AlertTriangle size={14} />{err}</p>}
        {res?.note && <p className="mt-2 text-[12px] text-ink-3">{res.note}</p>}
      </Card>

      {busy && !res ? <div className="flex justify-center py-10"><Spinner /></div> : res && (<>
        {/* 괴리율: 우리 숫자 vs 주변 시세 */}
        <Card className="p-4 sm:p-5">
          <h3 className="mb-1 text-[15px] font-bold">우리 숫자 vs 주변 시세</h3>
          <p className="mb-3 text-[12.5px] text-ink-3">토지는 <b>최근 1년 최고가</b>, 분양가는 중위값과 비교합니다. <b className="text-ok">초록</b> 시세 이하 · <b className="text-warn">노랑</b> 10% 이내 높음 · <b className="text-danger">빨강</b> 10% 넘게 높음</p>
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

        {/* 종류별 요약 */}
        <Card className="p-0">
          <div className="px-4 pt-4 sm:px-5">
            <h3 className="text-[15px] font-bold">종류별 시세 <span className="text-[12px] font-normal text-ink-3">평당 만원</span></h3>
            <p className="text-[12px] text-ink-3">토지는 우리 땅과 비교할 만한 거래만 셉니다: 지목 '대' · 같은 용도지역({zoning || '확인 필요'}) · 지분거래 제외.</p>
          </div>
          <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold">종류</th><th className="text-right font-semibold">거래</th><th className="text-right font-semibold">평균</th><th className="text-right font-semibold">중위</th><th className="text-right font-semibold">최근 1년 최고가</th><th className="text-right font-semibold">가장 최근</th><th className="pl-3 font-semibold">참고</th>
              </tr></thead>
              <tbody>
                {sums.map((s) => (
                  <tr key={s.kind} className="border-b border-line last:border-0">
                    <td className="py-1.5 font-semibold"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[s.kind] }} />{kindLabel(s.kind)} <span className="text-[11.5px] font-normal text-ink-3">{TRADE_KINDS.find((k) => k.id === s.kind)?.area}</span></td>
                    <td className="text-right tabular-nums">{s.count}</td>
                    <td className="text-right tabular-nums">{man(s.mean ?? null)}</td>
                    <td className="text-right tabular-nums">{man(s.median)}</td>
                    <td className={cx('text-right tabular-nums', s.kind === 'land' && 'font-bold')}>{man(s.max12 ?? null)}{s.max12Ym && <span className="ml-1 text-[11px] font-normal text-ink-3">{s.max12Ym}</span>}</td>
                    <td className="text-right tabular-nums">{man(s.recent ?? null)}{s.recentYm && <span className="ml-1 text-[11px] text-ink-3">{s.recentYm}</span>}</td>
                    <td className="pl-3 text-[12px] text-ink-3">{s.kind === 'land' ? (s.excluded ? `조건 밖 ${s.excluded}건 제외` : '') : s.kind === 'presale' ? '신축 분양가에 가장 가까움' : s.kind === 'commercial' ? '건물면적 기준 · 참고용' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sums[0].count === 0 && (sums[0].excluded ?? 0) > 0 && <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn">비교 조건에 맞는 토지 거래가 없습니다. 다른 지목(전·답·임야)·다른 용도지역·지분거래 {sums[0].excluded}건은 땅값 판단에 맞지 않아 뺐습니다.</p>}
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <h3 className="mb-2 text-[15px] font-bold">지도</h3>
          <SiteMap site={land!.lat != null && land!.lng != null ? { lat: land!.lat, lng: land!.lng } : res.site} trades={res.trades} mapKey={mapKey} outline={land!.outline} />
        </Card>

        <Card className="p-0">
          <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
            <h3 className="text-[15px] font-bold">거래 목록</h3>
            <div className="flex-1" />
            <div className="max-w-full overflow-x-auto scrollbar-thin">
              <Segmented<'all' | TradeKind> value={filter} onChange={setFilter} options={[{ id: 'all', label: `전체 ${res.trades.length}` }, ...TRADE_KINDS.map((k) => ({ id: k.id, label: `${k.label} ${sums.find((s) => s.kind === k.id)?.count ?? 0}` }))]} />
            </div>
          </div>
          <div className="overflow-x-auto px-4 pb-4 pt-2 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold">계약</th><th className="font-semibold">종류</th><th className="font-semibold">지번 · 이름</th><th className="text-right font-semibold">면적(㎡)</th><th className="text-right font-semibold">금액(만원)</th><th className="text-right font-semibold">평당(만원)</th><th className="text-right font-semibold">층</th><th className="text-right font-semibold">건축</th><th className="pl-3 font-semibold">용도</th>
              </tr></thead>
              <tbody>
                {list.slice(0, more ? 150 : 15).map((t) => (
                  <tr key={t.id} className={cx('border-b border-line last:border-0', !landComparable(t, zoning) && 'text-ink-3')} title={!landComparable(t, zoning) ? '비교 조건 밖 (지목·용도지역·지분)' : undefined}>
                    <td className="py-1.5 tabular-nums">{t.ym}{t.day ? `-${String(t.day).padStart(2, '0')}` : ''}</td>
                    <td><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: KIND_COLOR[t.kind] }} />{kindLabel(t.kind)}</td>
                    <td>{t.jibun}{t.name && <span className="ml-1 text-ink-3">{t.name}</span>}</td>
                    <td className="text-right tabular-nums">{t.areaM2.toLocaleString('ko-KR')}</td>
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
        <p className="text-[12px] text-ink-3">※ 국토부 실거래가 공개 자료(신고 기준, 해제 거래 제외, 같은 법정동만). 계약 후 30일 안에 신고하므로 최근 달은 덜 모였을 수 있습니다.</p>
      </>)}
    </div>
  );
}
