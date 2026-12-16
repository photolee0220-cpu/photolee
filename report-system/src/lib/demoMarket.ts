import { REGIONS, TRADE_KINDS, quarterOf, recentMonths, type BuildingInfo, type MarketResult, type MarketStat, type NearbyResult, type Trade, type TradeKind, type TradesQuery, type TradesResult } from './market';
import { toPy } from './feasibility';

/** 체험판 실거래·시장 동향·건축물대장: 모두 가상의 숫자 (실제 거래가 아님) */

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

/** 평당 만원 기준값 (지역 시드로 조금씩 다르게) */
const BASE: Record<TradeKind, number> = { land: 2600, officetel: 4300, rowhouse: 3800, commercial: 4800, apt: 5200, presale: 5900, house: 3100 };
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
  // 반경 조회: 이웃 동 두 곳을 더하고, 위치를 반경 안팎으로 흩는다 (가상의 값)
  const rad = q.radiusM && q.radiusM > 0 ? q.radiusM : 0;
  const dongs = rad ? [q.dong, '△△동', '□□동'] : [q.dong];
  const site = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : center;
  const spread = (rad || 600) / 111_000;
  const trades: Trade[] = [];
  let n = 0;
  for (const kind of q.kinds) {
    const per = (kind === 'land' ? 0.9 : kind === 'house' ? 0.8 : kind === 'commercial' || kind === 'presale' ? 0.5 : kind === 'apt' ? 1.2 : 1.6) * (rad ? 1 + rad / 1500 : 1);
    months.forEach((ym, mi) => {
      const k = Math.floor(per + r() * per * 1.5);
      for (let i = 0; i < k; i++) {
        const trend = 1 + (mi - months.length) * 0.003;
        const unitPy = BASE[kind] * scale * trend * (0.8 + r() * 0.4);
        const masked = kind === 'land' || kind === 'house';
        const area = kind === 'land' ? 120 + r() * 380 : kind === 'house' ? 90 + r() * 200 : kind === 'commercial' ? 60 + r() * 240 : kind === 'apt' || kind === 'presale' ? 59 + r() * 26 : 18 + r() * 40;
        const jibun = masked ? `${Math.floor(1 + r() * 9)}**` : `${Math.floor(10 + r() * 600)}-${Math.floor(1 + r() * 30)}`;
        trades.push({
          id: `dt${n++}`, kind, ym, day: Math.floor(1 + r() * 27), dong: dongs[Math.floor(r() * dongs.length)], jibun,
          name: kind === 'officetel' ? `예시오피스텔${Math.floor(1 + r() * 6)}` : kind === 'rowhouse' ? `예시빌라${Math.floor(1 + r() * 9)}` : kind === 'apt' || kind === 'presale' ? `예시아파트${Math.floor(1 + r() * 4)}` : '',
          areaM2: Math.round(area * 10) / 10, priceManwon: Math.round(unitPy * toPy(area) / 10) * 10,
          floor: masked ? null : Math.floor(1 + r() * 12), buildYear: kind === 'land' ? null : kind === 'house' ? Math.floor(1975 + r() * 35) : Math.floor(1995 + r() * 30),
          use: kind === 'land' ? demoLandUse(r, DEMO_ZONE[q.lawdCd] ?? '제2종일반주거') : kind === 'commercial' ? (r() > 0.5 ? '제2종근린생활' : '업무') : kind === 'house' ? `${r() > 0.5 ? '다가구' : '단독'} · 연면적 ${Math.round(area * (1.2 + r()))}㎡` : '',
          ...(kind === 'land' ? { share: r() < 0.15 } : {}),
          lat: masked ? null : site.lat + (r() - 0.5) * 1.6 * spread, lng: masked ? null : site.lng + (r() - 0.5) * 2 * spread,
        });
      }
    });
  }
  const dist = (t: Trade) => (t.lat == null || t.lng == null ? null : Math.round(Math.hypot((t.lat - site.lat) * 110_540, (t.lng - site.lng) * 111_320 * Math.cos(site.lat * Math.PI / 180))));
  const list = trades.map((t) => ({ ...t, dist: dist(t) })).filter((t) => !rad || t.dist == null || t.dist <= rad);
  return {
    trades: list.sort((a, b) => b.ym.localeCompare(a.ym) || (b.day ?? 0) - (a.day ?? 0)),
    from: months[0], to: months[months.length - 1], site: center, source: 'demo', radiusM: rad, dongs,
    note: `체험판: 가상의 거래입니다.${rad ? ` 반경 ${rad >= 1000 ? `${rad / 1000}km` : `${rad}m`}에 걸치는 동 ${dongs.length}곳을 모았습니다.` : ''} 토지·단독다가구 거래는 지번 일부가 가려져 나와 동 단위로만 거릅니다.`, fetchedAt: new Date().toISOString(),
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

/** 체험판 주변 학교·상권 (가상의 이름·숫자) */
export function demoNearby(q: { lat: number; lng: number; radiusM: number }): NearbyResult {
  const r = rng(`${q.lat.toFixed(3)}${q.lng.toFixed(3)}`);
  const k = q.radiusM / 1000;
  const names: [string, string][] = [['예시초등학교', '초등학교'], ['예시중학교', '중학교'], ['예시고등학교', '고등학교'], ['예시제2초등학교', '초등학교'], ['예시여자중학교', '중학교'], ['예시정보고등학교', '고등학교'], ['예시대학교', '대학교']];
  const n = Math.max(1, Math.round((3 + r() * 4) * k));
  const schools = names.slice(0, Math.min(names.length, n)).map(([name, kind], i) => {
    const ang = r() * Math.PI * 2, dist = Math.round((0.15 + 0.8 * (i + r()) / n) * q.radiusM);
    return { name, kind, address: `예시로 ${10 + i * 7}`, dist, lat: q.lat + Math.sin(ang) * dist / 110_540, lng: q.lng + Math.cos(ang) * dist / (111_320 * Math.cos(q.lat * Math.PI / 180)) };
  }).sort((a, b) => a.dist - b.dist);
  const c = (base: number) => Math.round(base * k * k * (0.7 + r() * 0.6));
  const counts = [['SC4', '학교', schools.length], ['PS3', '어린이집·유치원', c(14)], ['AC5', '학원', c(60)], ['SW8', '지하철역', Math.round(1 + r() * 2 * k)], ['MT1', '대형마트', c(2)], ['CS2', '편의점', c(30)], ['FD6', '음식점', c(320)], ['CE7', '카페', c(90)], ['HP8', '병원', c(45)], ['PM9', '약국', c(14)], ['BK9', '은행', c(8)]]
    .map(([code, label, count]) => ({ code: String(code), label: String(label), count: Number(count) }));
  const stores = [['음식', 0.31], ['소매', 0.24], ['과학·기술', 0.04], ['교육', 0.08], ['보건의료', 0.06], ['수리·개인', 0.1], ['부동산', 0.05], ['숙박', 0.01], ['예술·스포츠', 0.03], ['시설관리·임대', 0.08]]
    .map(([label, w]) => ({ label: String(label), count: c(1500 * Number(w)) })).sort((a, b) => b.count - a.count);
  return { radiusM: q.radiusM, schools, counts, stores, storeTotal: stores.reduce((a, x) => a + x.count, 0), notes: ['체험판: 가상의 학교·상가 숫자입니다.'], source: 'demo', fetchedAt: new Date().toISOString() };
}

export const DEMO_BUILDINGS: Record<string, BuildingInfo[]> = {
  '100-1': [
    { name: '', mainUse: '제2종근린생활시설', structure: '철근콘크리트구조', totalM2: 820.5, archM2: 410.2, floorsAbove: 2, floorsBelow: 1, approvedOn: '1991-05-20' },
    { name: '', mainUse: '단독주택', structure: '벽돌구조', totalM2: 165.0, archM2: 92.4, floorsAbove: 2, floorsBelow: 0, approvedOn: '1984-11-02' },
  ],
  '100-2': [{ name: '', mainUse: '단독주택', structure: '벽돌구조', totalM2: 198.4, archM2: 110.0, floorsAbove: 2, floorsBelow: 0, approvedOn: '1982-03-10' }],
  '581': [{ name: '', mainUse: '다가구주택', structure: '철근콘크리트구조', totalM2: 412.3, archM2: 198.6, floorsAbove: 3, floorsBelow: 1, approvedOn: '1993-08-14' }],
  '20': [],
  '55': [],
};

/** 체험판 뉴스 (가상의 제목, 링크 없음) — 항목마다 몇 건씩 */
export function demoNews(today: string): import('./news').NewsResult {
  const d = (n: number, h = 8) => { const x = new Date(`${today}T0${h}:00:00+09:00`); x.setDate(x.getDate() - n); return x.toISOString(); };
  type K = import('./news').NewsKind;
  const rows: [string, K, string, string, number, number][] = [
    ['gov', 'notice', '[예시] 국토부, 내년 건설현장 AI 전환 지원사업 공모 시작', '국토교통부(예시)', 0, 8],
    ['gov', 'news', '[예시] 중소건설사 스마트 안전장비 구입비 지원 확대', '예시경제', 2, 7],
    ['law', 'law', '[예시] 건축법 시행령 일부개정령안 입법예고', '예시 관보', 0, 7],
    ['law', 'law', '[개정 감지] 주택건설기준 등에 관한 규정 — 공포 · 시행 (예시). 법규 기준표 확인 필요', '법제처 국가법령정보', 1, 8],
    ['safety', 'news', '[예시] 겨울철 건설현장 질식사고 주의보… 갈탄 양생 작업 점검', '예시안전신문', 0, 6],
    ['safety', 'news', '[예시] 중대재해처벌법 판결 동향 — 원청 안전보건 확보 의무', '예시법률', 1, 9],
    ['safety', 'notice', '[예시] 고용노동부, 동절기 건설현장 집중 점검 실시', '고용노동부(예시)', 3, 8],
    ['cost', 'news', '[예시] 철근 유통가격 3주째 보합… 레미콘 단가 협상 난항', '예시건설경제', 0, 7],
    ['cost', 'news', '[예시] 11월 건설공사비지수 전월 대비 소폭 상승', '예시통계', 2, 8],
    ['lh', 'notice', '[예시] LH 신축매입약정 수도권 접수 재개… 토지확보지원금 상향', 'LH(예시)', 0, 9],
    ['lh', 'news', '[예시] 공공주택 입찰 공고 이번 주 12건', '예시입찰정보', 1, 7],
    ['realty', 'news', '[예시] 부동산 PF 자기자본비율 단계적 상향… 시행사 대응 과제', '예시경제', 0, 7],
    ['realty', 'news', '[예시] 서울 오피스텔 분양가 상승세 둔화', '예시신문', 2, 8],
    ['church', 'news', '[예시] 지방 중소교회 리모델링 수요 늘어', '예시종교신문', 1, 8],
    ['church', 'news', '[예시] 교회 건축 헌금·대출 구조, 시공사 선정 시 확인할 점', '예시신문', 4, 9],
    ['interior', 'news', '[예시] 상업공간 인테리어, 친환경 자재 선호 뚜렷', '예시디자인', 0, 9],
    ['interior', 'news', '[예시] 노후 아파트 리모델링 시장 규모 전망', '예시경제', 3, 7],
    ['hr', 'news', '[예시] 내년 최저임금 확정… 건설 일용직 임금 영향', '예시노동', 1, 7],
    ['hr', 'law', '[예시] 근로기준법 개정안 국회 통과 — 연장근로 관리 강화', '예시 관보', 2, 8],
    ['industry', 'news', '[예시] 건설사들 AI 인재 확보 경쟁… 신입 공채 신설', '예시일보', 0, 8],
    ['industry', 'news', '[예시] 스마트건설 기술 현장 실증 확대', '예시건설경제', 3, 9],
  ];
  const items = rows.map(([topic, kind, title, source, ago, h], i) => ({ id: `n${i}`, kind, title, url: '', source, publishedAt: d(ago, h), keyword: '', topic }));
  return { items, updatedAt: d(0, 8), source: 'demo' };
}
