import { REGIONS, TRADE_KINDS, quarterOf, recentMonths, type BuildingInfo, type MarketResult, type MarketStat, type Trade, type TradeKind, type TradesQuery, type TradesResult } from './market';
import { toPy } from './feasibility';

/** 체험판 실거래·시장 동향·건축물대장: 모두 가상의 숫자 (실제 거래가 아님) */

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

/** 평당 만원 기준값 (지역 시드로 조금씩 다르게) */
const BASE: Record<TradeKind, number> = { land: 5200, officetel: 3900, rowhouse: 2700, commercial: 4600 };

/** 체험판 필지 위치 (배경지도 없이 상대 위치만 쓴다) */
export const DEMO_CENTER: Record<string, { lat: number; lng: number }> = {
  '11000': { lat: 37.5400, lng: 127.0500 },
  '11001': { lat: 37.5700, lng: 126.9300 },
  '41000': { lat: 37.3900, lng: 126.9500 },
};

export function demoTrades(q: TradesQuery, today: string): TradesResult {
  const r = rng(q.lawdCd + q.dong);
  const months = recentMonths(today, q.months);
  const center = DEMO_CENTER[q.lawdCd] ?? { lat: 37.5, lng: 127.0 };
  const scale = 0.7 + r() * 0.8;
  const trades: Trade[] = [];
  let n = 0;
  for (const kind of q.kinds) {
    const per = kind === 'land' ? 0.6 : kind === 'commercial' ? 0.5 : 1.6;
    months.forEach((ym, mi) => {
      const k = Math.floor(per + r() * per * 1.5);
      for (let i = 0; i < k; i++) {
        const trend = 1 + (mi - months.length) * 0.003;
        const unitPy = BASE[kind] * scale * trend * (0.8 + r() * 0.4);
        const area = kind === 'land' ? 120 + r() * 380 : kind === 'commercial' ? 60 + r() * 240 : 18 + r() * 40;
        const jibun = kind === 'land' ? `${Math.floor(1 + r() * 9)}**` : `${Math.floor(10 + r() * 600)}-${Math.floor(1 + r() * 30)}`;
        trades.push({
          id: `dt${n++}`, kind, ym, day: Math.floor(1 + r() * 27), dong: q.dong, jibun,
          name: kind === 'officetel' ? `예시오피스텔${Math.floor(1 + r() * 6)}` : kind === 'rowhouse' ? `예시빌라${Math.floor(1 + r() * 9)}` : '',
          areaM2: Math.round(area * 10) / 10, priceManwon: Math.round(unitPy * toPy(area) / 10) * 10,
          floor: kind === 'land' ? null : Math.floor(1 + r() * 12), buildYear: kind === 'land' ? null : Math.floor(1995 + r() * 30),
          use: kind === 'land' ? (r() > 0.3 ? '대 · 제2종일반주거' : '대 · 제3종일반주거') : kind === 'commercial' ? (r() > 0.5 ? '제2종근린생활' : '업무') : '',
          lat: kind === 'land' ? null : center.lat + (r() - 0.5) * 0.012, lng: kind === 'land' ? null : center.lng + (r() - 0.5) * 0.015,
        });
      }
    });
  }
  return {
    trades: trades.sort((a, b) => b.ym.localeCompare(a.ym) || (b.day ?? 0) - (a.day ?? 0)),
    from: months[0], to: months[months.length - 1], site: center, source: 'demo',
    note: '체험판: 가상의 거래입니다. 토지 거래는 지번 일부가 가려져 나와 지도에는 찍지 않습니다.', fetchedAt: new Date().toISOString(),
  };
}

export function demoMarket(kind: TradeKind, today: string): MarketResult {
  const quarters = [...new Set(recentMonths(today, 27).map(quarterOf))].slice(-9);
  const stats: MarketStat[] = [];
  for (const g of REGIONS) {
    const r = rng(g.code + kind);
    const lvl = BASE[kind] * (g.group === '서울' ? 0.8 + r() * 1.1 : 0.45 + r() * 0.5);
    const slope = (r() - 0.45) * 0.035;
    quarters.forEach((q, i) => {
      const count = Math.floor((g.group === '서울' ? 8 : 5) + r() * (kind === 'rowhouse' ? 60 : 25));
      stats.push({ regionCode: g.code, kind, quarter: q, median: Math.round(lvl * (1 + slope * i + (r() - 0.5) * 0.03)), count });
    });
  }
  void TRADE_KINDS;
  return { stats, updatedAt: `${today}T03:00:00.000Z`, progress: null, source: 'demo' };
}

export const DEMO_BUILDINGS: Record<string, BuildingInfo[]> = {
  '100-1': [
    { name: '', mainUse: '제2종근린생활시설', structure: '철근콘크리트구조', totalM2: 820.5, archM2: 410.2, floorsAbove: 2, floorsBelow: 1, approvedOn: '1991-05-20' },
    { name: '', mainUse: '단독주택', structure: '벽돌구조', totalM2: 165.0, archM2: 92.4, floorsAbove: 2, floorsBelow: 0, approvedOn: '1984-11-02' },
  ],
  '581': [{ name: '', mainUse: '다가구주택', structure: '철근콘크리트구조', totalM2: 412.3, archM2: 198.6, floorsAbove: 3, floorsBelow: 1, approvedOn: '1993-08-14' }],
  '20': [],
};
