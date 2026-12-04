import { ApiError } from './api';
import { blankData, calc, canFeasibility, fid, type FeasibilityApi, type FeasibilityProject, type FeasibilitySettings } from './feasibility';
import type { Member } from './types';
import { defaultScale, type LandInfo } from './siteScale';
import { DEMO_BUILDINGS, DEMO_CENTER, demoMarket, demoTrades } from './demoMarket';

/** 체험판 사업성 검토 (이 브라우저에만 저장). 견본 사업은 가상의 숫자다 */
export const DEMO_FEAS_KEY = (key: string) => `${key}-feasibility`;

export function createDemoFeasibility(ctx: { me(): Member; key: string; today: string }): FeasibilityApi {
  const K = DEMO_FEAS_KEY(ctx.key);
  type Store = { settings: FeasibilitySettings; projects: FeasibilityProject[] };
  const write = (s: Store) => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const read = (): Store => {
    try { const s = JSON.parse(localStorage.getItem(K) ?? '') as Store; if (s?.settings) return s; } catch { /* 처음 */ }
    const s: Store = { settings: { memberIds: ['m_c'], good: 7, low: 3, template: null }, projects: samples(ctx.today) };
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
    async buildings(pnu) { guard(); return delay(DEMO_BUILDINGS[pnu.replace(/^demo:/, '')] ?? []); },
    async mapKey() { return null; },
  };
}

/** 체험판 예시 필지 (가상의 값) */
export const DEMO_PARCELS: { keys: string[]; label: string; land: LandInfo; dims: [number, number] }[] = [
  {
    keys: ['○○동100-1', '100-1'], label: '서울 ○○구 ○○동 100-1', dims: [25, 40],
    land: { address: '서울 ○○구 ○○동 100-1 (예시)', pnu: 'demo:100-1', lawdCd: '11000', dong: '○○동', addrPrefix: '서울 ○○구 ○○동', ...DEMO_CENTER['11000'], jimok: '대', zoning: '제3종일반주거지역', landM2: 1000, officialPrice: 5_200_000, priceYear: '2026', roadSide: '중로한면', shape: '세로장방', plans: ['가로구역별 최고높이 제한지역 아님 (예시)'], source: 'demo', fetchedAt: '' },
  },
  {
    keys: ['△△동581', '581'], label: '서울 ○○구 △△동 581', dims: [19.4, 30],
    land: { address: '서울 ○○구 △△동 581 (예시)', pnu: 'demo:581', lawdCd: '11001', dong: '△△동', addrPrefix: '서울 ○○구 △△동', ...DEMO_CENTER['11001'], jimok: '대', zoning: '제2종일반주거지역', landM2: 581, officialPrice: 4_100_000, priceYear: '2026', roadSide: '소로한면', shape: '세로장방', plans: ['○○ 지구단위계획구역 (예시) — 결정 내용 확인 필요'], source: 'demo', fetchedAt: '' },
  },
  {
    keys: ['○○시○○동20', '동20'], label: '경기 ○○시 ○○동 20', dims: [20, 30],
    land: { address: '경기 ○○시 ○○동 20 (예시)', pnu: 'demo:20', lawdCd: '41000', dong: '○○동', addrPrefix: '경기 ○○시 ○○동', ...DEMO_CENTER['41000'], jimok: '대', zoning: '일반상업지역', landM2: 600, officialPrice: 3_000_000, priceYear: '2026', roadSide: '광대소각', shape: '사다리형', plans: [], source: 'demo', fetchedAt: '' },
  },
];

/** 견본: 가상의 사업지 두 곳 (실제 사업과 관계없는 숫자) */
function samples(today: string): FeasibilityProject[] {
  const at = `${today}T09:00:00.000Z`;
  const a = blankData();
  Object.assign(a, { address: '서울 ○○구 ○○동 100-1 (예시)', zoning: '제3종일반주거지역', landM2: 1000, coverage: 50, far: 299, buildingM2: 500, aboveM2: 2990, belowM2: 150, scale: '지하1 / 지상8', parking: 22, months: 14, mode: 'lh', revenueOverride: 27_000_000 });
  a.rows = [
    { id: fid('rv'), kind: '오피스텔', type: '27A', exclusiveM2: 27, supplyM2: 45, count: 50, priceMode: 'unit', price: 0 },
    { id: fid('rv'), kind: '도시형생활주택', type: '27B', exclusiveM2: 27, supplyM2: 43, count: 20, priceMode: 'unit', price: 0 },
  ];
  a.site = { land: { ...DEMO_PARCELS[0].land, fetchedAt: at }, scale: { ...defaultScale(DEMO_PARCELS[0].land), widthEW: 25, depthNS: 40 } };
  a.groups[0].items[0].value = 15_000_000; // 부지매입비
  a.groups[0].items[1].apply = 30; // 취득세 70% 감면
  a.groups[0].items[3].value = 300_000;
  a.groups[1].items[2].qty = 250;
  a.groups[3].items[2].value = 50_000;
  a.groups[3].items[3].value = 10_000;
  Object.assign(a.groups[4].items[0], { qty: 9_000_000, months: 16, draw: 60 });
  a.groups[4].items[1].value = 90_000;
  a.groups[4].items[2].value = 90_000;

  const b = blankData();
  Object.assign(b, { address: '경기 ○○시 ○○동 20 (예시)', zoning: '일반상업지역', landM2: 600, coverage: 60, far: 600, buildingM2: 360, aboveM2: 3600, belowM2: 900, scale: '지하2 / 지상10', parking: 30, months: 18, mode: 'sale', revenueOverride: null });
  b.rows = [
    { id: fid('rv'), kind: '상가', type: '1층', exclusiveM2: 50, supplyM2: 90, count: 6, priceMode: 'pyeong', price: 45_000 },
    { id: fid('rv'), kind: '오피스텔', type: '24A', exclusiveM2: 24, supplyM2: 48, count: 80, priceMode: 'pyeong', price: 22_000 },
  ];
  b.groups[0].items[0].value = 9_000_000;
  b.groups[1].items[0].value = 7500;
  Object.assign(b.groups[4].items[0], { qty: 12_000_000, months: 20, draw: 60 });

  const mk = (name: string, d: typeof a, status: FeasibilityProject['status'], memo: string): FeasibilityProject => {
    const r = calc(d);
    return {
      id: fid('fp'), name, status, memo, data: d, createdBy: 'm_c', createdAt: at, updatedAt: at,
      versions: [{ id: fid('fv'), at, by: 'm_c', note: '1차 검토', revenue: r.revenue, cost: r.cost, profit: r.profit, margin: r.margin, data: structuredClone(d) }],
    };
  };
  return [
    mk('예시) ○○동 오피스텔·도생 신축 (LH 매입)', a, 'review', '토지비 협상 여지 확인 필요'),
    mk('예시) ○○동 근린생활·오피스텔 분양', b, 'hold', ''),
  ];
}
