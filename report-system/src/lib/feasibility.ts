import type { Member } from './types';
import type { LandInfo, ScaleInput } from './siteScale';
import type { BuildingInfo, MarketResult, MarketSnapshot, TradeKind, TradesQuery, TradesResult } from './market';

/**
 * 사업성 검토 (시행): 매출 · 지출 · 손익 개략
 *  · 계산은 정해진 공식으로만 한다 (AI 없음). 금액 단위는 천원
 *  · 항목·단가·산식은 사업마다 자유롭게 고친다. 기본 틀은 신축매입약정 수지표(서식10)를 따른다
 *  · 볼 수 있는 사람: 관리자 + 관리자가 지정한 사람 (대표님도 지정해야 보인다)
 */

export const PY = 3.305785;
export const toPy = (m2: number) => (Number(m2) || 0) / PY;

export type RevenueMode = 'lh' | 'sale';
export const REVENUE_MODE: { id: RevenueMode; label: string }[] = [
  { id: 'lh', label: 'LH 매입 (감정평가형 등)' },
  { id: 'sale', label: '일반 분양' },
];

/** 매출 한 줄: 타입별 */
export interface RevenueRow {
  id: string;
  /** 구분 (오피스텔·도생·아파트·상가 …) */
  kind: string;
  /** 타입 (28A 등) */
  type: string;
  exclusiveM2: number;
  /** 분양(공급)면적 */
  supplyM2: number;
  count: number;
  /** 단가 기준: 호당 금액 / 분양평당 단가 */
  priceMode: 'unit' | 'pyeong';
  /** 천원 */
  price: number;
}

/** 지출 항목의 계산 기준 */
export type CostBasis = 'amount' | 'gfa' | 'units' | 'qty' | 'land' | 'revenue' | 'construction' | 'loan';
export const COST_BASIS: { id: CostBasis; label: string; hint: string }[] = [
  { id: 'amount', label: '금액 직접', hint: '금액(천원)' },
  { id: 'gfa', label: '연면적(평) × 단가', hint: '평당 단가(천원)' },
  { id: 'units', label: '세대수 × 단가', hint: '세대당 단가(천원)' },
  { id: 'qty', label: '수량 × 단가', hint: '수량 · 단가(천원)' },
  { id: 'land', label: '토지매입비 × 요율', hint: '요율(%)' },
  { id: 'revenue', label: '매출 × 요율', hint: '요율(%)' },
  { id: 'construction', label: '공사비 소계 × 요율', hint: '요율(%)' },
  { id: 'loan', label: '대출 이자 (원금·금리·기간·인출률)', hint: '원금 · 연이율(%) · 개월 · 평균 인출률(%)' },
];

export interface CostItem {
  id: string;
  name: string;
  basis: CostBasis;
  /** 금액·단가(천원) 또는 요율(%) 또는 연이율(%) */
  value: number;
  /** 수량 (qty), 대출 원금(천원, loan) */
  qty?: number;
  /** 대출 기간(개월) */
  months?: number;
  /** 평균 인출률(%) */
  draw?: number;
  /** 요율에 곱하는 감면 후 적용 비율(%) — 예: 취득세 70% 감면이면 30 */
  apply?: number;
  /** 토지매입비 (요율 항목의 기준) */
  isLand?: boolean;
  note?: string;
}

export interface CostGroup { id: string; name: string; items: CostItem[]; isConstruction?: boolean }

export interface FeasibilityData {
  /* 개요 */
  address: string;
  zoning: string;
  landM2: number;
  donationM2: number;
  coverage: number;
  far: number;
  buildingM2: number;
  aboveM2: number;
  belowM2: number;
  scale: string;
  parking: number;
  months: number;
  /* 매출 */
  mode: RevenueMode;
  rows: RevenueRow[];
  /** 매출 합계를 직접 넣을 때 (LH 감정가 총액 등). 없으면 표 합계 */
  revenueOverride: number | null;
  /* 지출 */
  groups: CostGroup[];
  /** 2단계: 주소로 찾은 토지 정보와 규모 검토 입력 (없으면 아직 안 함) */
  site?: { land: LandInfo | null; scale: ScaleInput } | null;
  /** 3단계: 주변 실거래 시세 요약 (괴리율·보고서용) */
  market?: MarketSnapshot | null;
}

export type ProjectStatus = 'review' | 'go' | 'hold' | 'drop';
export const PROJECT_STATUS: { id: ProjectStatus; label: string; tone: 'brand' | 'ok' | 'warn' | 'neutral' }[] = [
  { id: 'review', label: '검토 중', tone: 'brand' },
  { id: 'go', label: '진행', tone: 'ok' },
  { id: 'hold', label: '보류', tone: 'warn' },
  { id: 'drop', label: '포기', tone: 'neutral' },
];

export interface FeasibilityVersion { id: string; at: string; by: string; note: string; revenue: number; cost: number; profit: number; margin: number | null; data: FeasibilityData }

export interface FeasibilityProject {
  id: string;
  name: string;
  status: ProjectStatus;
  memo: string;
  data: FeasibilityData;
  versions: FeasibilityVersion[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeasibilitySettings {
  /** 볼 수 있는 사람 (관리자는 늘, 대표님도 여기서 지정) */
  memberIds: string[];
  /** 판정 기준 수익률(%) */
  good: number;
  low: number;
  /** 새 사업에 쓰는 기본 지출 틀 */
  template: CostGroup[] | null;
}

export interface FeasibilityApi {
  settings(): Promise<FeasibilitySettings>;
  saveSettings(s: FeasibilitySettings): Promise<FeasibilitySettings>;
  list(): Promise<FeasibilityProject[]>;
  save(p: FeasibilityProject): Promise<FeasibilityProject>;
  remove(id: string): Promise<void>;
  /** 주소(지번·도로명)로 토지 정보 찾기: 용도지역·면적·공시지가·토지이용계획 */
  /** exact: 후보 중에서 고른 주소 (다시 후보를 묻지 않는다). 후보가 여럿이면 error.candidates로 돌려준다 */
  lookupLand(query: string, exact?: boolean): Promise<LandInfo>;
  /** 사업지 주변 실거래 (국토부, 같은 법정동) */
  trades(q: TradesQuery): Promise<TradesResult>;
  /** 지역별 시장 동향 (분기별 중위 평당가) */
  market(kind: TradeKind): Promise<MarketResult>;
  /** 지금 서 있는 건물 (건축물대장 표제부) */
  buildings(pnu: string): Promise<BuildingInfo[]>;
  /** 배경지도 키 (브이월드, 없으면 배경 없이) */
  mapKey(): Promise<string | null>;
}

export const canFeasibility = (me: Member | null | undefined, s: FeasibilitySettings | null) => !!me && (me.isAdmin || !!s?.memberIds.includes(me.id));

let seq = 0;
export const fid = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const item = (name: string, basis: CostBasis, value: number, extra: Partial<CostItem> = {}): CostItem => ({ id: fid('ci'), name, basis, value, ...extra });

/** 기본 지출 틀 (신축매입약정 수지표 서식10의 항목 구성, 단가·요율은 고쳐 쓰는 예시값) */
export function defaultGroups(): CostGroup[] {
  return [
    { id: fid('cg'), name: '토지비', items: [
      item('부지매입비', 'amount', 0, { isLand: true }),
      item('제세공과금(취득세)', 'land', 4.6, { apply: 100, note: '감면이 있으면 적용 비율을 낮추세요 (70% 감면 → 30%)' }),
      item('중개료·법무사비용', 'land', 1.1),
      item('사업권 인수비용', 'amount', 0),
    ] },
    { id: fid('cg'), name: '공사비', isConstruction: true, items: [
      item('직접공사비', 'gfa', 7000),
      item('인입비', 'gfa', 100),
      item('철거비', 'qty', 600, { qty: 0, note: '철거 면적(평) × 평당 단가' }),
      item('기타 부대공사비', 'gfa', 100),
      item('설계비', 'gfa', 150),
      item('감리비', 'gfa', 150),
    ] },
    { id: fid('cg'), name: '부담금', items: [
      item('상하수도 원인자부담금', 'units', 600),
      item('도시가스 시설부담금', 'units', 600),
      item('전기 시설부담금', 'units', 600),
    ] },
    { id: fid('cg'), name: '판매·관리비', items: [
      item('신탁수수료', 'revenue', 0.3),
      item('보존등기비', 'construction', 3.2),
      item('재산세(토지)', 'amount', 0, { note: '공시지가 × 면적 × 공정시장가액비율 × 세율 × 연수' }),
      item('지방교육세', 'amount', 0),
    ] },
    { id: fid('cg'), name: '금융비', items: [
      item('금융이자', 'loan', 8, { qty: 0, months: 14, draw: 60 }),
      item('금융수수료', 'amount', 0),
      item('금융주관수수료', 'amount', 0),
    ] },
  ];
}

export function blankData(template?: CostGroup[] | null): FeasibilityData {
  return {
    address: '', zoning: '', landM2: 0, donationM2: 0, coverage: 0, far: 0, buildingM2: 0, aboveM2: 0, belowM2: 0, scale: '', parking: 0, months: 14,
    mode: 'lh', rows: [{ id: fid('rv'), kind: '', type: '', exclusiveM2: 0, supplyM2: 0, count: 0, priceMode: 'unit', price: 0 }], revenueOverride: null,
    groups: template ? structuredClone(template).map((g) => ({ ...g, id: fid('cg'), items: g.items.map((i) => ({ ...i, id: fid('ci') })) })) : defaultGroups(),
  };
}

/* ───────────── 계산 ───────────── */

export interface ItemResult { id: string; amount: number; formula: string }
export interface GroupResult { id: string; name: string; total: number; items: ItemResult[] }
export interface Result {
  landPy: number; gfaM2: number; gfaPy: number; units: number;
  revenue: number; rowRevenue: number;
  groups: GroupResult[]; land: number; construction: number;
  cost: number; profit: number; margin: number | null;
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const won = (v: number) => Math.round(v).toLocaleString('ko-KR');

export function rowRevenue(r: RevenueRow): number {
  return r.priceMode === 'unit' ? n(r.count) * n(r.price) : toPy(r.supplyM2) * n(r.count) * n(r.price);
}

/** landOverride: 역산용 (토지매입비만 바꿔 계산) */
export function calc(d: FeasibilityData, opts: { landOverride?: number; constructionScale?: number } = {}): Result {
  const landPy = toPy(d.landM2);
  const gfaM2 = n(d.aboveM2) + n(d.belowM2);
  const gfaPy = toPy(gfaM2);
  const units = d.rows.reduce((s, r) => s + n(r.count), 0);
  const rowRev = d.rows.reduce((s, r) => s + rowRevenue(r), 0);
  const revenue = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : rowRev;
  const scale = opts.constructionScale ?? 1;
  const all = d.groups.flatMap((g) => g.items);
  const landItem = all.find((i) => i.isLand);
  const land = opts.landOverride != null ? opts.landOverride : landItem ? n(landItem.value) : 0;

  const one = (i: CostItem, constructionSubtotal: number | null, inConstruction: boolean): ItemResult => {
    const k = inConstruction ? scale : 1;
    const applied = (i.apply ?? 100) / 100;
    switch (i.basis) {
      case 'amount': return { id: i.id, amount: (i.isLand ? land : n(i.value)) * k, formula: '직접 입력' };
      case 'gfa': return { id: i.id, amount: gfaPy * n(i.value) * k, formula: `${gfaPy.toFixed(1)}평 × ${won(n(i.value) * k)}` };
      case 'units': return { id: i.id, amount: units * n(i.value) * k, formula: `${units}세대 × ${won(n(i.value) * k)}` };
      case 'qty': return { id: i.id, amount: n(i.qty) * n(i.value) * k, formula: `${n(i.qty)} × ${won(n(i.value) * k)}` };
      case 'land': return { id: i.id, amount: land * n(i.value) / 100 * applied, formula: `토지 ${won(land)} × ${n(i.value)}%${applied !== 1 ? ` × ${i.apply}%` : ''}` };
      case 'revenue': return { id: i.id, amount: revenue * n(i.value) / 100 * applied, formula: `매출 × ${n(i.value)}%` };
      case 'construction': return { id: i.id, amount: (constructionSubtotal ?? 0) * n(i.value) / 100 * applied, formula: `공사비 ${won(constructionSubtotal ?? 0)} × ${n(i.value)}%` };
      case 'loan': {
        const amt = n(i.qty) * n(i.value) / 100 * n(i.months) / 12 * n(i.draw ?? 100) / 100;
        return { id: i.id, amount: amt, formula: `${won(n(i.qty))} × ${n(i.value)}% × ${n(i.months)}개월/12 × 인출 ${n(i.draw ?? 100)}%` };
      }
    }
  };
  // 1차: 공사비 소계를 쓰지 않는 항목, 2차: 공사비 소계 × 요율
  const first = d.groups.map((g) => g.items.map((i) => (i.basis === 'construction' ? null : one(i, null, !!g.isConstruction))));
  const construction = d.groups.reduce((s, g, gi) => (g.isConstruction ? s + first[gi].reduce((a, r) => a + (r?.amount ?? 0), 0) : s), 0);
  const groups: GroupResult[] = d.groups.map((g, gi) => {
    const items = g.items.map((i, ii) => first[gi][ii] ?? one(i, g.isConstruction ? 0 : construction, !!g.isConstruction));
    return { id: g.id, name: g.name, total: items.reduce((s, r) => s + r.amount, 0), items };
  });
  const cost = groups.reduce((s, g) => s + g.total, 0);
  const profit = revenue - cost;
  return { landPy, gfaM2, gfaPy, units, revenue, rowRevenue: rowRev, groups, land, construction, cost, profit, margin: revenue > 0 ? profit / revenue : null };
}

/** 목표 수익률이 되는 최대 토지매입비 (지출이 토지비에 대해 직선이므로 두 점으로 푼다) */
export function maxLandFor(d: FeasibilityData, target: number): number | null {
  const a = calc(d, { landOverride: 0 });
  const b = calc(d, { landOverride: 1_000_000 });
  const slope = (b.cost - a.cost) / 1_000_000;
  if (a.revenue <= 0 || slope <= 0) return null;
  const L = (a.revenue * (1 - target) - a.cost) / slope;
  return L > 0 ? L : 0;
}

/** 민감도: 토지비 × 공사비 변동에 따른 수익률 */
export function sensitivity(d: FeasibilityData, steps = [-0.1, -0.05, 0, 0.05, 0.1]) {
  const base = calc(d).land;
  return steps.map((cs) => steps.map((ls) => calc(d, { landOverride: base * (1 + ls), constructionScale: 1 + cs }).margin));
}
