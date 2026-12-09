import { REGIONS, TRADE_KINDS, quarterOf, recentMonths, type BuildingInfo, type MarketResult, type MarketStat, type Trade, type TradeKind, type TradesQuery, type TradesResult } from './market';
import { toPy } from './feasibility';

/** 체험판 실거래·시장 동향·건축물대장: 모두 가상의 숫자 (실제 거래가 아님) */

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

/** 평당 만원 기준값 (지역 시드로 조금씩 다르게) */
const BASE: Record<TradeKind, number> = { land: 2600, officetel: 4300, rowhouse: 3800, commercial: 4800, apt: 5200, presale: 5900 };
/** 체험판 필지별 용도지역 (토지 거래 예시를 섞을 때 씀) */
const DEMO_ZONE: Record<string, string> = { '11000': '제3종일반주거', '11001': '제2종일반주거', '41000': '일반상업', '41001': '제2종일반주거' };

/** 체험판 필지 위치 (배경지도 없이 상대 위치만 쓴다) */
export const DEMO_CENTER: Record<string, { lat: number; lng: number }> = {
  '11000': { lat: 37.5400, lng: 127.0500 },
  '11001': { lat: 37.5700, lng: 126.9300 },
  '41000': { lat: 37.3900, lng: 126.9500 },
  '41001': { lat: 37.2700, lng: 127.0300 },
};

export function demoTrades(q: TradesQuery, today: string): TradesResult {
  const r = rng(q.lawdCd + q.dong);
  const months = recentMonths(today, q.months);
  const center = DEMO_CENTER[q.lawdCd] ?? { lat: 37.5, lng: 127.0 };
  const scale = 0.7 + r() * 0.8;
  const trades: Trade[] = [];
  let n = 0;
  for (const kind of q.kinds) {
    const per = kind === 'land' ? 0.9 : kind === 'commercial' || kind === 'presale' ? 0.5 : kind === 'apt' ? 1.2 : 1.6;
    months.forEach((ym, mi) => {
      const k = Math.floor(per + r() * per * 1.5);
      for (let i = 0; i < k; i++) {
        const trend = 1 + (mi - months.length) * 0.003;
        const unitPy = BASE[kind] * scale * trend * (0.8 + r() * 0.4);
        const area = kind === 'land' ? 120 + r() * 380 : kind === 'commercial' ? 60 + r() * 240 : kind === 'apt' || kind === 'presale' ? 59 + r() * 26 : 18 + r() * 40;
        const jibun = kind === 'land' ? `${Math.floor(1 + r() * 9)}**` : `${Math.floor(10 + r() * 600)}-${Math.floor(1 + r() * 30)}`;
        trades.push({
          id: `dt${n++}`, kind, ym, day: Math.floor(1 + r() * 27), dong: q.dong, jibun,
          name: kind === 'officetel' ? `예시오피스텔${Math.floor(1 + r() * 6)}` : kind === 'rowhouse' ? `예시빌라${Math.floor(1 + r() * 9)}` : kind === 'apt' || kind === 'presale' ? `예시아파트${Math.floor(1 + r() * 4)}` : '',
          areaM2: Math.round(area * 10) / 10, priceManwon: Math.round(unitPy * toPy(area) / 10) * 10,
          floor: kind === 'land' ? null : Math.floor(1 + r() * 12), buildYear: kind === 'land' ? null : Math.floor(1995 + r() * 30),
          use: kind === 'land' ? demoLandUse(r, DEMO_ZONE[q.lawdCd] ?? '제2종일반주거') : kind === 'commercial' ? (r() > 0.5 ? '제2종근린생활' : '업무') : '',
          ...(kind === 'land' ? { share: r() < 0.15 } : {}),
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

/** 체험판 토지 거래: 대지가 대부분이지만 전·답·임야와 다른 용도지역도 섞는다 (비교 조건 거르기를 보여 주려고) */
function demoLandUse(r: () => number, zone: string): string {
  const j = r();
  const jimok = j < 0.72 ? '대' : j < 0.84 ? '전' : j < 0.92 ? '답' : '임야';
  const z = r() < 0.7 ? zone : ['제1종일반주거', '제2종일반주거', '제3종일반주거', '자연녹지'][Math.floor(r() * 4)];
  return `${jimok} · ${z}`;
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
  '55': [],
};

/** 체험판 뉴스·법령 (가상의 제목, 링크 없음) */
export function demoNews(today: string): import('./news').NewsResult {
  const d = (n: number, h = 8) => { const x = new Date(`${today}T0${h}:00:00+09:00`); x.setDate(x.getDate() - n); return x.toISOString(); };
  const items: import('./news').NewsItem[] = [
    { id: 'n1', kind: 'news', title: '[예시] LH 신축매입약정, 수도권 접수 재개… 토지확보지원금 상향', url: '', source: '예시일보', publishedAt: d(0), keyword: '신축매입약정' },
    { id: 'n2', kind: 'news', title: '[예시] 부동산 PF 자기자본비율 단계적 상향… 시행사 대응 과제', url: '', source: '예시경제', publishedAt: d(0, 7), keyword: '부동산 PF' },
    { id: 'n3', kind: 'law', title: '[예시] 주차장법 시행령 일부개정령안 입법예고', url: '', source: '예시 관보', publishedAt: d(1), keyword: '입법예고 주차장법' },
    { id: 'n4', kind: 'notice', title: '[예시] 국토교통부, 도시형생활주택 규제 완화 보도자료', url: '', source: '국토교통부(예시)', publishedAt: d(1, 6), keyword: '국토교통부 보도자료' },
    { id: 'n5', kind: 'news', title: '[예시] 서울 오피스텔 분양가 상승세 둔화', url: '', source: '예시신문', publishedAt: d(2), keyword: '오피스텔 분양' },
    { id: 'n6', kind: 'law', title: '[예시] 건축법 시행규칙 개정 — 일조 기준 일부 완화 검토', url: '', source: '예시 법률신문', publishedAt: d(3), keyword: '입법예고 건축법' },
    { id: 'n7', kind: 'notice', title: '[예시] LH 매입임대 신축약정 사업 설명회 안내', url: '', source: 'LH(예시)', publishedAt: d(4), keyword: 'LH 신축매입약정 공고' },
  ];
  return { items, updatedAt: d(0, 8), source: 'demo' };
}
