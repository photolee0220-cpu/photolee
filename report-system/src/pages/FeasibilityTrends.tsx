import { ArrowDown, ArrowUp, BarChart3 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, cx, Empty, Segmented, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { REGIONS, MARKET_TRADE_KINDS as TRADE_KINDS, prevQuarter, quarterLabel, quarterOf, type MarketResult, type MarketStat, type TradeKind } from '../lib/market';
import { todayIso } from '../lib/week';
import { useStore } from '../state/store';

/**
 * 지역별 시장 동향: 서울 25개 구 + 경기 주요 시·구, 분기별 중위 평당가(만원)
 *  · 변화율은 갈라지는 막대(오름 빨강 · 내림 파랑, 가운데 0) + 숫자 · 추이는 최근 8개 분기 작은 선
 *  · 서버가 매일 조금씩 모아 둔다 (처음엔 다 모이기까지 며칠)
 */

const UP = '#dc3c3d', DOWN = '#257de0';
type Group = 'all' | '서울' | '경기';
type Sort = 'qoq' | 'yoy' | 'median' | 'count' | 'name';

export function TrendsView() {
  const { toast } = useStore();
  const [kind, setKind] = useState<TradeKind>('land');
  const [group, setGroup] = useState<Group>('all');
  const [sort, setSort] = useState<Sort>('qoq');
  const [res, setRes] = useState<MarketResult | null>(null);

  useEffect(() => {
    setRes(null);
    api.feasibility.market(kind).then(setRes).catch((e) => { toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error'); setRes({ stats: [], updatedAt: null, progress: null, source: 'public' }); });
  }, [kind, toast]);

  // 기준 분기: 지난 분기 (이번 분기는 아직 신고가 덜 모였다)
  const latest = prevQuarter(quarterOf(todayIso().slice(0, 7)));
  const quarters = useMemo(() => Array.from({ length: 8 }, (_, i) => prevQuarter(latest, 7 - i)), [latest]);
  const rows = useMemo(() => {
    const by = new Map<string, Map<string, MarketStat>>();
    for (const s of res?.stats ?? []) { if (!by.has(s.regionCode)) by.set(s.regionCode, new Map()); by.get(s.regionCode)!.set(s.quarter, s); }
    const pct = (a?: number | null, b?: number | null) => (a && b ? a / b - 1 : null);
    return REGIONS.filter((g) => group === 'all' || g.group === group).map((g) => {
      const m = by.get(g.code);
      const cur = m?.get(latest);
      return {
        ...g, median: cur?.median ?? null, count: cur?.count ?? 0,
        qoq: pct(cur?.median, m?.get(prevQuarter(latest))?.median), yoy: pct(cur?.median, m?.get(prevQuarter(latest, 4))?.median),
        series: quarters.map((q) => m?.get(q)?.median ?? null),
      };
    }).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'count' ? b.count - a.count : sort === 'median' ? (b.median ?? -1) - (a.median ?? -1) : ((b[sort] ?? -9) - (a[sort] ?? -9)));
  }, [res, group, sort, latest, quarters]);
  const maxAbs = Math.max(0.05, ...rows.map((r) => Math.abs(r.qoq ?? 0)), ...rows.map((r) => Math.abs(r.yoy ?? 0)));
  const avg = (g: '서울' | '경기') => { const xs = rows.filter((r) => r.group === g && r.yoy != null).map((r) => r.yoy!); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  const has = rows.some((r) => r.median != null);

  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<TradeKind> value={kind} onChange={setKind} options={TRADE_KINDS.map((k) => ({ id: k.id, label: k.label }))} />
          <Segmented<Group> value={group} onChange={setGroup} options={[{ id: 'all', label: '전체' }, { id: '서울', label: '서울' }, { id: '경기', label: '경기' }]} />
          <div className="flex-1" />
          {res && <Badge tone={res.source === 'demo' ? 'note' : 'brand'}>{res.source === 'demo' ? '체험판: 가상의 숫자' : '국토부 실거래가'}</Badge>}
        </div>
        <p className="mt-2 text-[12.5px] text-ink-3">
          {quarterLabel(latest)} 기준 {TRADE_KINDS.find((k) => k.id === kind)?.area} 평당 중위가(만원) · 직전 분기·전년 같은 분기와 비교
          {res?.updatedAt && ` · ${new Date(res.updatedAt).toLocaleDateString('ko-KR')} 갱신`}
        </p>
        {res?.progress && res.progress.done < res.progress.total && (
          <p className="mt-1 text-[12.5px] font-semibold text-warn">자료를 모으는 중입니다 ({Math.round((res.progress.done / res.progress.total) * 100)}%). 하루 조회 한도가 있어 며칠에 걸쳐 채워집니다.</p>
        )}
        {has && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {(['서울', '경기'] as const).filter((g) => group === 'all' || group === g).map((g) => { const a = avg(g); return a == null ? null : (
              <span key={g} className="rounded-lg bg-sunken px-3 py-1.5">{g} 평균 전년 대비 <b className="tabular-nums" style={{ color: a >= 0 ? UP : DOWN }}>{a >= 0 ? '▲' : '▼'} {(Math.abs(a) * 100).toFixed(1)}%</b></span>
            ); })}
          </div>
        )}
      </Card>

      {!res ? <div className="flex justify-center py-10"><Spinner /></div> : !has ? (
        <Empty title="아직 모인 자료가 없습니다" icon={<BarChart3 size={26} />}>공공데이터포털 키를 넣으면 서버가 매일 자동으로 모읍니다. 처음 2~3일 동안 채워집니다.</Empty>
      ) : (
        <Card className="p-0">
          <div className="overflow-x-auto px-4 py-3 scrollbar-thin sm:px-5">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="py-1.5 font-semibold"><button type="button" onClick={() => setSort('name')} className={cx('hover:text-ink', sort === 'name' && 'text-ink underline underline-offset-4')}>지역</button></th>
                <Th label="중위 평당가" on={() => setSort('median')} active={sort === 'median'} right />
                <Th label="직전 분기 대비" on={() => setSort('qoq')} active={sort === 'qoq'} />
                <Th label="전년 대비" on={() => setSort('yoy')} active={sort === 'yoy'} />
                <Th label="거래" on={() => setSort('count')} active={sort === 'count'} right />
                <th className="pl-3 font-semibold">최근 8분기</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code} className="border-b border-line last:border-0">
                    <td className="py-1.5 font-semibold">{r.name}<span className="ml-1 text-[11px] font-normal text-ink-3">{r.group}</span></td>
                    <td className="text-right tabular-nums">{r.median != null ? r.median.toLocaleString('ko-KR') : '—'}</td>
                    <td className="pl-5"><Diverge v={r.qoq} max={maxAbs} /></td>
                    <td className="pl-5"><Diverge v={r.yoy} max={maxAbs} /></td>
                    <td className={cx('text-right tabular-nums', r.count < 5 && 'text-ink-3')}>{r.count}</td>
                    <td className="pl-3"><Spark xs={r.series} labels={quarters} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-ink-3">※ 거래가 5건 미만인 곳은 값이 크게 흔들릴 수 있습니다(회색 숫자). 열 제목을 누르면 정렬됩니다.</p>
          </div>
        </Card>
      )}
    </div>
  );
}

function Th({ label, on, active, right }: { label: string; on(): void; active: boolean; right?: boolean }) {
  return <th className={cx('py-1.5 font-semibold', right ? 'text-right' : 'pl-5')}><button type="button" onClick={on} className={cx('hover:text-ink', active && 'text-ink underline underline-offset-4')}>{label}</button></th>;
}

/** 0을 가운데로 오름(빨강)·내림(파랑) 막대 + 숫자 (글자는 본문 색, 화살표로 방향도 표시) */
function Diverge({ v, max }: { v: number | null; max: number }) {
  if (v == null) return <span className="text-ink-3">—</span>;
  const w = Math.min(1, Math.abs(v) / max) * 50;
  return (
    <div className="flex items-center gap-2" title={`${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`}>
      <div className="relative h-3 w-[96px] shrink-0 rounded-sm bg-sunken">
        <div className="absolute left-1/2 top-0 h-3 w-px bg-line-strong" />
        <div className="absolute top-0.5 h-2 rounded-[2px]" style={{ background: v >= 0 ? UP : DOWN, width: `${w}%`, left: v >= 0 ? '50%' : `${50 - w}%` }} />
      </div>
      <span className="w-[58px] text-right tabular-nums">{v >= 0 ? <ArrowUp size={11} className="mr-0.5 inline" /> : <ArrowDown size={11} className="mr-0.5 inline" />}{(Math.abs(v) * 100).toFixed(1)}%</span>
    </div>
  );
}

/** 추이 작은 선 (점에 마우스를 올리면 분기·값) */
function Spark({ xs, labels }: { xs: (number | null)[]; labels: string[] }) {
  const vals = xs.filter((x): x is number => x != null);
  if (vals.length < 2) return <span className="text-ink-3">—</span>;
  const lo = Math.min(...vals), hi = Math.max(...vals), W = 110, H = 26;
  const X = (i: number) => 3 + (i / (xs.length - 1)) * (W - 6);
  const Y = (v: number) => H - 4 - ((v - lo) / Math.max(1, hi - lo)) * (H - 8);
  const pts = xs.map((v, i) => (v == null ? null : `${X(i)},${Y(v)}`)).filter(Boolean).join(' ');
  return (
    <svg width={W} height={H} className="text-ink-2" role="img" aria-label="최근 8분기 추이">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {xs.map((v, i) => v != null && (
        <circle key={i} cx={X(i)} cy={Y(v)} r={i === xs.length - 1 ? 3 : 6} fill={i === xs.length - 1 ? 'currentColor' : 'transparent'}>
          <title>{quarterLabel(labels[i])}: {v.toLocaleString('ko-KR')}만원</title>
        </circle>
      ))}
    </svg>
  );
}
