import { ApiError } from './api';
import { calc, canFeasibility, fid, type CostItem, type FeasibilityApi, type FeasibilityData, type FeasibilityProject, type FeasibilitySettings } from './feasibility';
import { fillData, productScale } from './feasibilityAuto';
import { referenceValues } from './market';
import type { Member } from './types';
import type { LandInfo } from './siteScale';
import type { LawWatchState, WatchItem } from './lawRules';
import { DEMO_BUILDINGS, DEMO_CENTER, demoMarket, demoNearby, demoNews, demoTrades } from './demoMarket';

/** 체험판 사업성 검토 (이 브라우저에만 저장). 견본 사업은 가상의 숫자다 */
export const DEMO_FEAS_KEY = (key: string) => `${key}-feasibility`;

export function createDemoFeasibility(ctx: { me(): Member; key: string; today: string }): FeasibilityApi {
  const K = DEMO_FEAS_KEY(ctx.key);
  type Store = { settings: FeasibilitySettings; projects: FeasibilityProject[] };
  const write = (s: Store) => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const read = (): Store => {
    try { const s = JSON.parse(localStorage.getItem(K) ?? '') as Store; if (s?.settings) return s; } catch { /* 처음 */ }
    const s: Store = { settings: { memberIds: ['m_c'], good: 7, low: 3, template: null, target: 2 }, projects: samples(ctx.today) };
    write(s);
    return s;
  };
  const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), 60));
  const guard = () => { if (!canFeasibility(ctx.me(), read().settings)) throw new ApiError('사업성 검토는 지정된 사람만 볼 수 있습니다.'); };
  return {
    async settings() { return delay(read().settings); },
    async saveSettings(next) {
      guard();
      const s = read();
      s.settings = { ...next, memberIds: ctx.me().isAdmin ? next.memberIds : s.settings.memberIds };
      write(s);
      return delay(s.settings);
    },
    async list() { guard(); return delay(read().projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))); },
    async save(p) {
      guard();
      if (!p.name.trim()) throw new ApiError('사업명을 입력해 주세요.');
      const s = read();
      const now = new Date().toISOString();
      const next = { ...p, id: p.id || fid('fp'), name: p.name.trim(), createdBy: p.createdBy || ctx.me().id, createdAt: p.createdAt || now, updatedAt: now };
      s.projects = [...s.projects.filter((x) => x.id !== next.id), next];
      write(s);
      return delay(next);
    },
    async remove(id) { guard(); const s = read(); s.projects = s.projects.filter((x) => x.id !== id); write(s); await delay(null); },
    async lookupLand(query) {
      guard();
      const q = query.replace(/\s/g, '');
      const hit = DEMO_PARCELS.find((p) => p.keys.some((k) => q.includes(k)));
      if (!hit) throw new ApiError('체험판에서는 예시 주소만 찾을 수 있습니다. 아래 예시를 눌러 보세요. (실제 사이트에서는 모든 지번·도로명 주소를 찾습니다)');
      await new Promise((r) => setTimeout(r, 500));
      return { ...hit.land, fetchedAt: new Date().toISOString() };
    },
    async trades(q) { guard(); await new Promise((r) => setTimeout(r, 400)); return demoTrades(q, ctx.today); },
    async market(kind) { guard(); return delay(demoMarket(kind, ctx.today)); },
    async nearby(q) { guard(); await new Promise((r) => setTimeout(r, 300)); return demoNearby(q); },
    async buildings(pnu) { guard(); return delay(DEMO_BUILDINGS[pnu.replace(/^demo:/, '')] ?? []); },
    async mapKey() { return null; },
    async lawWatch() { return delay(demoLawWatch(ctx.today)); },
    async news() { guard(); return delay(demoNews(ctx.today)); },
  };
}

/** 체험판 개정 감시: 2026-12-09 원문 대조 기준 그대로 (개정 감지 없음) */
function demoLawWatch(today: string): LawWatchState {
  const it = (key: string, name: string, promulgated: string, effective: string, org?: string): WatchItem => ({ key, name, org, promulgated, effective, no: '', kind: '' });
  const items = [
    it('law:건축법', '건축법', '20260811', '20261112'),
    it('law:건축법 시행령', '건축법 시행령', '20261110', '20261112'),
    it('law:주택건설기준 등에 관한 규정', '주택건설기준 등에 관한 규정', '20260506', '20261107'),
    it('ordin:서울특별시|서울특별시 도시계획 조례', '서울특별시 도시계획 조례', '20260713', '20260713', '서울특별시'),
    it('ordin:서울특별시|서울특별시 건축 조례', '서울특별시 건축 조례', '20261001', '20261112', '서울특별시'),
  ];
  return { checkedAt: `${today}T08:10:00+09:00`, items: Object.fromEntries(items.map((x) => [x.key, x])) };
}

/** 체험판 예시 필지 (가상의 값) */
/** 체험판 땅 경계: 중심에서 동서 w m · 남북 d m 직사각형 */
const rect = (c: { lat: number; lng: number }, w: number, d: number): [number, number][] => {
  const dl = d / 2 / 110_540, dg = w / 2 / (111_320 * Math.cos(c.lat * Math.PI / 180));
  return [[c.lat - dl, c.lng - dg], [c.lat - dl, c.lng + dg], [c.lat + dl, c.lng + dg], [c.lat + dl, c.lng - dg], [c.lat - dl, c.lng - dg]];
};
export const DEMO_PARCELS: { keys: string[]; label: string; land: LandInfo; dims: [number, number] }[] = [
  {
    keys: ['○○동100-1', '100-1'], label: '서울 ○○구 ○○동 100-1', dims: [25, 40],
    land: { address: '서울 ○○구 ○○동 100-1 (예시)', pnu: 'demo:100-1', lawdCd: '11000', dong: '○○동', addrPrefix: '서울 ○○구 ○○동', ...DEMO_CENTER['11000'], dims: { widthEW: 25, depthNS: 40, areaM2: 1000 }, outline: rect(DEMO_CENTER['11000'], 25, 40), jimok: '대', zoning: '제3종일반주거지역', landM2: 1000, officialPrice: 5_200_000, priceYear: '2026', roadSide: '중로한면', shape: '세로장방', plans: ['가로구역별 최고높이 제한지역 아님 (예시)'], source: 'demo', fetchedAt: '' },
  },
  {
    // 100-1 동쪽에 붙은 필지 (여러 필지 함께 검토 예시)
    keys: ['○○동100-2', '100-2'], label: '서울 ○○구 ○○동 100-2', dims: [14, 30],
    land: { address: '서울 ○○구 ○○동 100-2 (예시)', pnu: 'demo:100-2', lawdCd: '11000', dong: '○○동', addrPrefix: '서울 ○○구 ○○동', lat: DEMO_CENTER['11000'].lat - 0.00005, lng: DEMO_CENTER['11000'].lng + 0.00022, dims: { widthEW: 14, depthNS: 30, areaM2: 420 }, outline: rect({ lat: DEMO_CENTER['11000'].lat - 0.00005, lng: DEMO_CENTER['11000'].lng + 0.00022 }, 14, 30), jimok: '대', zoning: '제3종일반주거지역', landM2: 420, officialPrice: 4_900_000, priceYear: '2026', roadSide: '소로한면', shape: '세로장방', plans: [], source: 'demo', fetchedAt: '' },
  },
  {
    keys: ['△△동581', '581'], label: '서울 ○○구 △△동 581', dims: [19.4, 30],
    land: { address: '서울 ○○구 △△동 581 (예시)', pnu: 'demo:581', lawdCd: '11001', dong: '△△동', addrPrefix: '서울 ○○구 △△동', ...DEMO_CENTER['11001'], dims: { widthEW: 19.4, depthNS: 30, areaM2: 581 }, outline: rect(DEMO_CENTER['11001'], 19.4, 30), jimok: '대', zoning: '제2종일반주거지역', landM2: 581, officialPrice: 4_100_000, priceYear: '2026', roadSide: '소로한면', shape: '세로장방', plans: ['○○ 지구단위계획구역 (예시) — 결정 내용 확인 필요'], source: 'demo', fetchedAt: '' },
  },
  {
    keys: ['○○시○○동20', '동20'], label: '경기 ○○시 ○○동 20', dims: [20, 30],
    land: { address: '경기 ○○시 ○○동 20 (예시)', pnu: 'demo:20', lawdCd: '41000', dong: '○○동', addrPrefix: '경기 ○○시 ○○동', ...DEMO_CENTER['41000'], dims: { widthEW: 20, depthNS: 30, areaM2: 600 }, outline: rect(DEMO_CENTER['41000'], 20, 30), jimok: '대', zoning: '일반상업지역', landM2: 600, officialPrice: 3_000_000, priceYear: '2026', roadSide: '광대소각', shape: '사다리형', plans: [], source: 'demo', fetchedAt: '' },
  },
  {
    keys: ['○○동55', '동55'], label: '경기 ○○시 ○○동 55 (나대지·전)', dims: [24, 33],
    land: { address: '경기 ○○시 ○○동 55 (예시)', pnu: 'demo:55', lawdCd: '41001', dong: '○○동', addrPrefix: '경기 ○○시 ○○동', ...DEMO_CENTER['41001'], dims: { widthEW: 24, depthNS: 33, areaM2: 800 }, outline: rect(DEMO_CENTER['41001'], 24, 33), jimok: '전', zoning: '제2종일반주거지역', landM2: 800, officialPrice: 1_200_000, priceYear: '2026', roadSide: '세로한면(가)', shape: '세로장방', plans: ['성장관리권역 (예시)'], source: 'demo', fetchedAt: '' },
  },
];

/** 견본: 가상의 사업지 두 곳 (실제 사업과 관계없는 숫자) */
function samples(today: string): FeasibilityProject[] {
  const at = `${today}T09:00:00.000Z`;
  const setKey = (d: FeasibilityData, key: string, patch: Partial<CostItem>) => { const it = d.groups.flatMap((g) => g.items).find((i) => i.key === key); if (it) Object.assign(it, patch); };
  const parcel = (i: number) => ({ ...DEMO_PARCELS[i].land, fetchedAt: at });
  const trades = (i: number) => demoTrades({ lawdCd: DEMO_PARCELS[i].land.lawdCd!, dong: DEMO_PARCELS[i].land.dong!, addrPrefix: '', kinds: ['land', 'officetel', 'rowhouse', 'apt', 'presale', 'commercial'], months: 24, radiusM: 1000, lat: DEMO_PARCELS[i].land.lat, lng: DEMO_PARCELS[i].land.lng }, today);

  // ① LH 매입 (○○동 100-1, 서울 3종 → 한시 완화 용적률 300%): 주소 → 규모 → 시세로 채운 뒤 토지가·대출은 담당자 입력 (예시)
  const s0 = { ...productScale(parcel(0), 'lh'), widthEW: DEMO_PARCELS[0].dims[0], depthNS: DEMO_PARCELS[0].dims[1], basements: 1 };
  const a = fillData({ product: 'lh', settings: null, land: parcel(0), scale: s0, buildings: DEMO_BUILDINGS['100-1'], trades: trades(0) });
  setKey(a, 'land_price', { value: 9_000_000, src: 'input' }); a.landSrc = 'input';
  a.finance = { ...(a.finance ?? { equityPct: 20, landSupportPct: 60, gapPct: 15 }), loan: 12_000_000, rate: 8 };
  a.lhLandAppraisal = 11_500_000; // 담당자가 넣은 예상 토지 감정가 (예시)

  // ② 일반 분양 (경기 ○○동 20, 일반상업 · 오피스텔 + 1층 근생)
  const s2 = { ...productScale(parcel(2), 'sale'), use: 'officetel' as const, firstFloor: 'retail' as const, unitM2: 27, efficiency: 55, far: 800, basements: 2 };
  const b = fillData({ product: 'sale', settings: null, land: parcel(2), scale: s2, buildings: DEMO_BUILDINGS['20'], trades: trades(2) });
  setKey(b, 'land_price', { value: 9_000_000, src: 'input' }); b.landSrc = 'input';
  b.finance = { ...(b.finance ?? { equityPct: 20, landSupportPct: 60, gapPct: 15 }), loan: 25_000_000, rate: 8 };
  // 분양가: 주변 실거래 참고값을 [이 값 넣기]로 넣은 상태 (예시)
  referenceValues(b).rows.forEach((rr) => { const t = b.rows.find((x) => x.id === rr.id); if (t) { t.price = rr.perSupplyPy; t.src = 'market'; } });

  const mk = (name: string, d: FeasibilityData, status: FeasibilityProject['status'], memo: string): FeasibilityProject => {
    const r = calc(d);
    return {
      id: fid('fp'), name, status, memo, data: d, createdBy: 'm_c', createdAt: at, updatedAt: at,
      versions: [{ id: fid('fv'), at, by: 'm_c', note: '1차 검토', revenue: r.revenue, cost: r.cost, profit: r.profit, margin: r.margin, data: structuredClone(d) }],
    };
  };
  return [
    mk('예시) ○○동 100-1 LH 매입', a, 'review', '토지비 협상 여지 확인 필요'),
    mk('예시) 경기 ○○동 20 오피스텔 분양', b, 'hold', ''),
  ];
}
