import type { Member } from './types';
import type { LandInfo, ScaleInput } from './siteScale';
import type { BuildingInfo, MarketResult, MarketSnapshot, TradeKind, TradesQuery, TradesResult } from './market';
import type { NewsResult } from './news';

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
  /** 부가세: auto면 오피스텔·상가·85㎡ 초과 주택을 과세로 본다 */
  vat?: 'auto' | 'yes' | 'no';
  src?: ValueSource;
}

/** 지출 항목의 계산 기준 */
export type CostBasis = 'amount' | 'gfa' | 'units' | 'qty' | 'land' | 'revenue' | 'construction' | 'loan' | 'bridge' | 'pf' | 'lhLand' | 'lhGap';
export const COST_BASIS: { id: CostBasis; label: string; hint: string; auto?: boolean }[] = [
  { id: 'amount', label: '금액 직접', hint: '금액(천원)' },
  { id: 'gfa', label: '연면적(평) × 단가', hint: '평당 단가(천원)' },
  { id: 'units', label: '세대수 × 단가', hint: '세대당 단가(천원)' },
  { id: 'qty', label: '수량 × 단가', hint: '수량 · 단가(천원)' },
  { id: 'land', label: '토지매입비 × 요율', hint: '요율(%)' },
  { id: 'revenue', label: '매출 × 요율', hint: '요율(%)' },
  { id: 'construction', label: '공사비 소계 × 요율', hint: '요율(%)' },
  { id: 'loan', label: '대출 이자 (원금·금리·기간·인출률)', hint: '원금 · 연이율(%) · 개월 · 평균 인출률(%)' },
  { id: 'bridge', label: '브릿지 이자 (자동: 토지 대출)', hint: '연이율(%)', auto: true },
  { id: 'pf', label: '본PF 이자 (자동: 사업비 − 자기자본)', hint: '연이율(%) · 평균 인출률(%)', auto: true },
  { id: 'lhLand', label: 'LH 토지 대출 이자 (자동: 지원금 반영)', hint: '연이율(%)', auto: true },
  { id: 'lhGap', label: 'LH 공사 중 부족자금 이자 (자동)', hint: '연이율(%)', auto: true },
];

/** 값이 어디서 왔는지 (화면에 작은 표시) */
/** 값의 출처: 공공데이터(사실) · 법·조례 계산 · 회사 기준값 · 직접 입력 · 입력 필요 (est는 예전 자료의 추정값) */
export type ValueSource = 'default' | 'input' | 'scale' | 'market' | 'public' | 'need' | 'est';
export const VALUE_SOURCE_LABEL: Record<ValueSource, string> = { default: '회사 기준값', input: '직접 입력', scale: '법·조례 계산', market: '실거래 시세', public: '공공데이터', need: '입력 필요', est: '추정 (예전)' };

export interface CostItem {
  id: string;
  /** 표준 항목 이름표 (설정의 기본값과 연결). 직접 추가한 항목은 없음 */
  key?: string;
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
  /** 수지표에 넣을지 (끄면 0으로 계산). 없으면 켬 */
  on?: boolean;
  src?: ValueSource;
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
  /** 개편: 상품 틀 (없으면 예전 자료 → 매출 방식으로 추정) */
  product?: ProductType;
  /** 착공 전 기간(인허가·브릿지 기간, 개월) */
  preMonths?: number;
  /** 자금 구조 */
  finance?: FinanceInput;
  /** 부가세 계산 (분양): 끄면 매출에서 부가세를 빼지 않는다 */
  vatOn?: boolean;
  /** 매출 직접 입력값의 출처 */
  overrideSrc?: ValueSource;
  /** 부지매입비가 주변 시세 추정값인지 */
  landSrc?: ValueSource;
  /** 비교안 (B안·C안 …). 기본안(A안)은 이 data 자체 */
  alts?: { id: string; name: string; data: FeasibilityData }[];
  /** 기본안 이름 (기본 'A안') */
  altName?: string;
}

/** 자금 구조 입력 (%, 개월) */
export interface FinanceInput {
  /** 자기자본: 토지비의 % */
  equityPct: number;
  /** LH 토지확보지원금: 토지비의 % */
  landSupportPct: number;
  /** LH 공사 중 부족자금: 공사비의 % */
  gapPct: number;
}

/* ───────────── 상품 틀 ───────────── */

export type ProductType = 'lh' | 'officetel' | 'dosi' | 'retail';
export const PRODUCTS: { id: ProductType; label: string; desc: string; mode: RevenueMode }[] = [
  { id: 'lh', label: 'LH 신축매입약정', desc: '준공 후 LH가 감정가로 매입', mode: 'lh' },
  { id: 'officetel', label: '오피스텔 분양', desc: '1층 근생 + 오피스텔', mode: 'sale' },
  { id: 'dosi', label: '도시형생활주택 분양', desc: '1층 필로티 + 소형 주택', mode: 'sale' },
  { id: 'retail', label: '근린생활시설·상가', desc: '상가·근생 분양', mode: 'sale' },
];
export const productOf = (d: Pick<FeasibilityData, 'product' | 'mode'>): ProductType => d.product ?? (d.mode === 'lh' ? 'lh' : 'officetel');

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
  /** 볼 수 있는 사람 (관리자는 늘, 대표님도 여기서 지정) — 관리자만 바꾼다 */
  memberIds: string[];
  /** 판정 기준 수익률(%) */
  good: number;
  low: number;
  /** (예전) 새 사업에 쓰는 기본 지출 틀 */
  template: CostGroup[] | null;
  /** 표준 항목 기본값: 항목 이름표 → 값 (단가·요율·금리) */
  rates?: Record<string, number>;
  /** 상품 틀별 항목 켜기/끄기 */
  itemsOn?: Partial<Record<ProductType, Record<string, boolean>>>;
  /** 자금 구조 기본값 */
  finance?: Partial<FinanceInput> & { preMonths?: number };
  /** 시공 이익률 (공사비 소계의 %, 비우면 표시 안 함) */
  constructionMarginPct?: number | null;
  /** 뉴스 키워드 */
  newsKeywords?: string[];
}

export const DEFAULT_FINANCE: FinanceInput & { preMonths: number } = { equityPct: 20, landSupportPct: 60, gapPct: 15, preMonths: 6 };
export const DEFAULT_NEWS_KEYWORDS = ['신축매입약정', 'LH 매입임대', '부동산 PF', '시행사', '도시형생활주택', '오피스텔 분양', '주택공급', '분양가'];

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
  /** 뉴스·법령·공고 (최근 것부터) */
  news(): Promise<NewsResult>;
}

export const canFeasibility = (me: Member | null | undefined, s: FeasibilitySettings | null) => !!me && (me.isAdmin || !!s?.memberIds.includes(me.id));

let seq = 0;
export const fid = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const item = (name: string, basis: CostBasis, value: number, extra: Partial<CostItem> = {}): CostItem => ({ id: fid('ci'), name, basis, value, ...extra });

/* ───────────── 표준 항목 (실무 수지표 순서) ───────────── */

type GroupKey = 'land' | 'build' | 'design' | 'levy' | 'sales' | 'tax' | 'trust' | 'finance' | 'admin' | 'contingency';
export const STD_GROUPS: { key: GroupKey; name: string; isConstruction?: boolean }[] = [
  { key: 'land', name: '토지비' }, { key: 'build', name: '공사비', isConstruction: true }, { key: 'design', name: '설계·감리' },
  { key: 'levy', name: '부담금' }, { key: 'sales', name: '분양경비' }, { key: 'tax', name: '제세공과금' }, { key: 'trust', name: '신탁·보증' },
  { key: 'finance', name: '금융비' }, { key: 'admin', name: '일반관리비' }, { key: 'contingency', name: '예비비' },
];
export interface StdItem {
  key: string; group: GroupKey; name: string; basis: CostBasis; value: number; extra?: Partial<CostItem>;
  /** 이 상품에만 있는 항목 (없으면 모든 상품) */
  only?: ProductType[];
  /** 처음에 꺼 둘 상품 */
  off?: ProductType[];
  /** 상품별 기본값 */
  per?: Partial<Record<ProductType, number>>;
  note?: string;
}
const ALL: ProductType[] = ['lh', 'officetel', 'dosi', 'retail'];
const SALE: ProductType[] = ['officetel', 'dosi', 'retail'];
export const STD_ITEMS: StdItem[] = [
  { key: 'land_price', group: 'land', name: '부지매입비', basis: 'amount', value: 0, extra: { isLand: true } },
  { key: 'acq_tax', group: 'land', name: '취득세 (토지)', basis: 'land', value: 4.6, extra: { apply: 100 }, note: '취득세 4% + 농특세 0.2% + 교육세 0.4%. 감면이면 적용 비율을 낮추세요 (70% 감면 → 30%)' },
  { key: 'broker', group: 'land', name: '중개·법무비', basis: 'land', value: 1.1 },
  { key: 'rights', group: 'land', name: '사업권 인수비', basis: 'amount', value: 0, off: ALL },
  { key: 'build', group: 'build', name: '직접공사비', basis: 'gfa', value: 7000, note: '도급 금액 (부가세 별도). 시공 이익이 포함된 금액' },
  { key: 'utility', group: 'build', name: '인입공사비', basis: 'gfa', value: 100 },
  { key: 'demolish', group: 'build', name: '철거비', basis: 'qty', value: 600, extra: { qty: 0 }, note: '철거 면적(평) × 평당 단가. 건축물대장으로 면적을 채울 수 있음' },
  { key: 'extra', group: 'build', name: '기타 부대공사', basis: 'gfa', value: 100 },
  { key: 'design', group: 'design', name: '설계비', basis: 'gfa', value: 150 },
  { key: 'supervise', group: 'design', name: '감리비', basis: 'gfa', value: 150 },
  { key: 'water', group: 'levy', name: '상하수도 원인자부담금', basis: 'units', value: 600 },
  { key: 'gas', group: 'levy', name: '도시가스 시설부담금', basis: 'units', value: 600 },
  { key: 'power', group: 'levy', name: '전기 시설부담금', basis: 'units', value: 600 },
  { key: 'agent', group: 'sales', name: '분양대행 수수료', basis: 'revenue', value: 1.5, per: { retail: 3 }, off: ['lh'], note: '실무 범위: 주택 약 1.5%, 상가 3~6%' },
  { key: 'ad', group: 'sales', name: '광고·홍보비', basis: 'revenue', value: 1, off: ['lh'], note: '실무 범위: 매출의 0.5~2%' },
  { key: 'model', group: 'sales', name: '모델하우스', basis: 'amount', value: 0, off: ALL },
  { key: 'preserve', group: 'tax', name: '보존등기비', basis: 'construction', value: 3.16, note: '원시취득 2.8% + 농특세 0.2% + 교육세 0.16%' },
  { key: 'property', group: 'tax', name: '재산세 등', basis: 'amount', value: 0, note: '공시지가 × 면적 × 공정시장가액비율 × 세율 × 연수' },
  { key: 'trust', group: 'trust', name: '신탁수수료', basis: 'revenue', value: 1, per: { lh: 0.3 }, note: '관리형 1~1.5%, 차입형 약 3.5%' },
  { key: 'hug', group: 'trust', name: '분양보증 수수료', basis: 'revenue', value: 0.3, only: SALE, off: SALE, note: '주택 30세대 이상 분양 시' },
  { key: 'lh_land', group: 'finance', name: 'LH 토지 대출 이자', basis: 'lhLand', value: 6, only: ['lh'], note: '토지비 − 토지확보지원금 − 자기자본을 빌린다고 보고, 착공 전 + 공사 기간 동안' },
  { key: 'lh_gap', group: 'finance', name: 'LH 공사 중 부족자금 이자', basis: 'lhGap', value: 6, only: ['lh'], note: 'LH 대금이 3개월마다 들어와 공사비의 일부만 잠깐 빌린다고 봄' },
  { key: 'bridge', group: 'finance', name: '브릿지 이자', basis: 'bridge', value: 8, only: SALE, note: '토지비 − 자기자본을 착공 전 기간 동안' },
  { key: 'pf', group: 'finance', name: '본PF 이자', basis: 'pf', value: 6, extra: { draw: 60 }, only: SALE, note: '(토지비 + 공사비 − 자기자본) × 평균 인출률 × 공사 기간' },
  { key: 'fin_fee', group: 'finance', name: '금융 수수료', basis: 'amount', value: 0 },
  { key: 'admin', group: 'admin', name: '일반관리비', basis: 'revenue', value: 1 },
  { key: 'contingency', group: 'contingency', name: '예비비', basis: 'construction', value: 2, note: '실무 범위: 공사비의 2% 또는 매출의 1%' },
];
export const stdItemsFor = (product: ProductType) => STD_ITEMS.filter((i) => !i.only || i.only.includes(product));
export const stdDefault = (it: StdItem, product: ProductType, s?: FeasibilitySettings | null) => ({
  value: s?.rates?.[`${product}.${it.key}`] ?? it.per?.[product] ?? it.value,
  on: s?.itemsOn?.[product]?.[it.key] ?? !it.off?.includes(product),
});

/** 상품 틀에 맞는 지출 구성 (설정의 기본값 반영) */
export function buildGroups(product: ProductType, s?: FeasibilitySettings | null): CostGroup[] {
  return STD_GROUPS.map((g) => ({
    id: fid('cg'), name: g.name, isConstruction: g.isConstruction,
    items: stdItemsFor(product).filter((i) => i.group === g.key).map((i) => {
      const d = stdDefault(i, product, s);
      return item(i.name, i.basis, d.value, { key: i.key, on: d.on, src: 'default', note: i.note, ...(i.extra ?? {}) });
    }),
  })).filter((g) => g.items.length);
}

/** (예전) 기본 지출 틀 — 서식10 구성 */
export function defaultGroups(): CostGroup[] { return buildGroups('lh'); }

export function financeDefaults(s?: FeasibilitySettings | null): FinanceInput {
  return { equityPct: s?.finance?.equityPct ?? DEFAULT_FINANCE.equityPct, landSupportPct: s?.finance?.landSupportPct ?? DEFAULT_FINANCE.landSupportPct, gapPct: s?.finance?.gapPct ?? DEFAULT_FINANCE.gapPct };
}

export function blankData(template?: CostGroup[] | null, product: ProductType = 'lh', s?: FeasibilitySettings | null): FeasibilityData {
  const mode = PRODUCTS.find((x) => x.id === product)?.mode ?? 'lh';
  return {
    address: '', zoning: '', landM2: 0, donationM2: 0, coverage: 0, far: 0, buildingM2: 0, aboveM2: 0, belowM2: 0, scale: '', parking: 0, months: 14,
    mode, product, preMonths: s?.finance?.preMonths ?? DEFAULT_FINANCE.preMonths, finance: financeDefaults(s), vatOn: product !== 'lh',
    rows: [{ id: fid('rv'), kind: '', type: '', exclusiveM2: 0, supplyM2: 0, count: 0, priceMode: mode === 'sale' ? 'pyeong' : 'unit', price: 0 }], revenueOverride: null,
    groups: template ? structuredClone(template).map((g) => ({ ...g, id: fid('cg'), items: g.items.map((i) => ({ ...i, id: fid('ci') })) })) : buildGroups(product, s),
  };
}

/* ───────────── 계산 ───────────── */

export interface ItemResult { id: string; amount: number; formula: string }
export interface GroupResult { id: string; name: string; total: number; items: ItemResult[] }
export interface Result {
  landPy: number; gfaM2: number; gfaPy: number; units: number;
  /** 매출 (부가세 뺀 금액) */
  revenue: number;
  /** 분양가 합계 (부가세 포함) */
  grossRevenue: number;
  rowRevenue: number;
  /** 매출 부가세 (건물분 10%) */
  vat: number;
  /** 과세 매출 (부가세 포함, 건물+토지) */
  taxableRevenue: number;
  buildingRatio: number;
  groups: GroupResult[]; land: number; construction: number;
  cost: number; profit: number;
  /** 매출 대비 이익률 (판정) */
  margin: number | null;
  /** 총사업비 대비 이익률 */
  costReturn: number | null;
  /** 자기자본 대비 이익률 */
  roe: number | null;
  equity: number;
  /** 시공 이익 (설정의 시공 이익률이 있을 때) */
  constructionProfit: number | null;
  companyProfit: number | null;
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const won = (v: number) => Math.round(v).toLocaleString('ko-KR');

export function rowRevenue(r: RevenueRow): number {
  return r.priceMode === 'unit' ? n(r.count) * n(r.price) : toPy(r.supplyM2) * n(r.count) * n(r.price);
}
/** 부가세 과세 매출인지: 오피스텔·상가·근생·업무, 전용 85㎡ 초과 주택 (토지·국민주택규모 이하 주택은 면세) */
export const rowTaxable = (r: RevenueRow) => (r.vat === 'yes' ? true : r.vat === 'no' ? false : /오피스텔|상가|근생|근린|업무|사무/.test(r.kind) || n(r.exclusiveM2) > 85);

export interface CalcOpts { landOverride?: number; constructionScale?: number; constructionMarginPct?: number | null }

export function calc(d: FeasibilityData, opts: CalcOpts = {}): Result {
  const landPy = toPy(d.landM2);
  const gfaM2 = n(d.aboveM2) + n(d.belowM2);
  const gfaPy = toPy(gfaM2);
  const units = d.rows.reduce((s, r) => s + n(r.count), 0);
  const rowRev = d.rows.reduce((s, r) => s + rowRevenue(r), 0);
  const gross = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : rowRev;
  const scale = opts.constructionScale ?? 1;
  const all = d.groups.flatMap((g) => g.items);
  const landItem = all.find((i) => i.isLand);
  const land = opts.landOverride != null ? opts.landOverride : landItem && landItem.on !== false ? n(landItem.value) : 0;
  const fin = d.finance ?? { ...DEFAULT_FINANCE };
  const equity = land * n(fin.equityPct) / 100;
  const pre = n(d.preMonths ?? DEFAULT_FINANCE.preMonths);
  const months = n(d.months);
  let construction = 0;
  let revenue = gross;

  const one = (i: CostItem, inConstruction: boolean): ItemResult => {
    if (i.on === false) return { id: i.id, amount: 0, formula: '빼 둠' };
    const k = inConstruction ? scale : 1;
    const applied = (i.apply ?? 100) / 100;
    const rate = n(i.value) / 100;
    switch (i.basis) {
      case 'amount': return { id: i.id, amount: (i.isLand ? land : n(i.value)) * k, formula: '직접 입력' };
      case 'gfa': return { id: i.id, amount: gfaPy * n(i.value) * k, formula: `${gfaPy.toFixed(1)}평 × ${won(n(i.value) * k)}` };
      case 'units': return { id: i.id, amount: units * n(i.value) * k, formula: `${units}세대 × ${won(n(i.value) * k)}` };
      case 'qty': return { id: i.id, amount: n(i.qty) * n(i.value) * k, formula: `${n(i.qty)} × ${won(n(i.value) * k)}` };
      case 'land': return { id: i.id, amount: land * rate * applied, formula: `토지 ${won(land)} × ${n(i.value)}%${applied !== 1 ? ` × ${i.apply}%` : ''}` };
      case 'revenue': return { id: i.id, amount: revenue * rate * applied, formula: `매출 ${won(revenue)} × ${n(i.value)}%` };
      case 'construction': return { id: i.id, amount: construction * rate * applied, formula: `공사비 ${won(construction)} × ${n(i.value)}%` };
      case 'loan': {
        const amt = n(i.qty) * rate * n(i.months) / 12 * n(i.draw ?? 100) / 100;
        return { id: i.id, amount: amt, formula: `${won(n(i.qty))} × ${n(i.value)}% × ${n(i.months)}개월/12 × 인출 ${n(i.draw ?? 100)}%` };
      }
      case 'bridge': {
        const p = Math.max(0, land - equity);
        return { id: i.id, amount: p * rate * pre / 12, formula: `(토지 − 자기자본) ${won(p)} × ${n(i.value)}% × ${pre}개월/12` };
      }
      case 'pf': {
        const p = Math.max(0, land + construction - equity);
        const dr = n(i.draw ?? 60);
        return { id: i.id, amount: p * dr / 100 * rate * months / 12, formula: `${won(p)} × 인출 ${dr}% × ${n(i.value)}% × ${months}개월/12` };
      }
      case 'lhLand': {
        const p = Math.max(0, land * (1 - n(fin.landSupportPct) / 100) - equity);
        return { id: i.id, amount: p * rate * (pre + months) / 12, formula: `(토지 − 지원금 ${n(fin.landSupportPct)}% − 자기자본) ${won(p)} × ${n(i.value)}% × ${pre + months}개월/12` };
      }
      case 'lhGap': {
        const p = construction * n(fin.gapPct) / 100;
        return { id: i.id, amount: p * rate * months / 12, formula: `공사비 × ${n(fin.gapPct)}% = ${won(p)} × ${n(i.value)}% × ${months}개월/12` };
      }
    }
  };
  // 1차: 공사비 소계·매출에 기대지 않는 항목 → 공사비 소계 → 부가세·매출 → 2차: 나머지
  const late = (i: CostItem) => i.basis === 'construction' || i.basis === 'revenue' || i.basis === 'pf' || i.basis === 'lhGap';
  const first = d.groups.map((g) => g.items.map((i) => (late(i) ? null : one(i, !!g.isConstruction))));
  construction = d.groups.reduce((s, g, gi) => (g.isConstruction ? s + first[gi].reduce((a, r) => a + (r?.amount ?? 0), 0) : s), 0);
  // 부가세: 과세 분양가 × 건물분 비율 × 10/110 (건물분 비율은 공사비 ÷ (토지비 + 공사비)로 나눔)
  // 예전 자료(상품 틀 없음)는 부가세를 계산하지 않던 그대로 둔다
  const vatOn = d.vatOn ?? (d.product ? d.product !== 'lh' : false);
  const taxableRow = d.rows.filter(rowTaxable).reduce((a, r) => a + rowRevenue(r), 0);
  const taxableRevenue = vatOn ? (rowRev > 0 ? gross * (taxableRow / rowRev) : 0) : 0;
  const buildingRatio = land + construction > 0 ? construction / (land + construction) : 0.5;
  const vat = taxableRevenue * buildingRatio * 10 / 110;
  revenue = gross - vat;
  const groups: GroupResult[] = d.groups.map((g, gi) => {
    const items = g.items.map((i, ii) => first[gi][ii] ?? one(i, !!g.isConstruction));
    return { id: g.id, name: g.name, total: items.reduce((s, r) => s + r.amount, 0), items };
  });
  const cost = groups.reduce((s, g) => s + g.total, 0);
  const profit = revenue - cost;
  const cm = opts.constructionMarginPct;
  const constructionProfit = cm != null && cm > 0 ? construction * cm / 100 : null;
  return {
    landPy, gfaM2, gfaPy, units, revenue, grossRevenue: gross, rowRevenue: rowRev, vat, taxableRevenue, buildingRatio, groups, land, construction, cost, profit,
    margin: revenue > 0 ? profit / revenue : null, costReturn: cost > 0 ? profit / cost : null, roe: equity > 0 ? profit / equity : null, equity,
    constructionProfit, companyProfit: constructionProfit != null ? profit + constructionProfit : null,
  };
}

/** 목표 수익률(매출 대비)이 되는 최대 토지매입비 (토지비가 늘면 이익률이 줄어드므로 나눠 찾기) */
export function maxLandFor(d: FeasibilityData, target: number): number | null {
  const base = calc(d, { landOverride: 0 });
  if (base.revenue <= 0 || base.margin == null || base.margin < target) return base.revenue > 0 ? 0 : null;
  let lo = 0, hi = Math.max(base.revenue, 1);
  while ((calc(d, { landOverride: hi }).margin ?? -1) >= target && hi < base.revenue * 100) hi *= 2;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if ((calc(d, { landOverride: mid }).margin ?? -1) >= target) lo = mid; else hi = mid;
  }
  return lo;
}

/** 민감도: 토지비 × 공사비 변동에 따른 수익률 */
export function sensitivity(d: FeasibilityData, steps = [-0.1, -0.05, 0, 0.05, 0.1]) {
  const base = calc(d).land;
  return steps.map((cs) => steps.map((ls) => calc(d, { landOverride: base * (1 + ls), constructionScale: 1 + cs }).margin));
}

/** 비교안 목록 (기본안 포함) */
export const scenariosOf = (d: FeasibilityData) => [{ id: 'base', name: d.altName || 'A안', data: d }, ...(d.alts ?? [])];

/** 결과를 크게 좌우하는데 아직 사람이 넣지 않은 값 (토지 매입가 · 매출) */
export function missingInputs(d: FeasibilityData): ('land' | 'revenue')[] {
  const out: ('land' | 'revenue')[] = [];
  const landItem = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  if (landItem && landItem.on !== false && !(Number(landItem.value) > 0)) out.push('land');
  const gross = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : d.rows.reduce((a, r) => a + rowRevenue(r), 0);
  if (!(gross > 0)) out.push('revenue');
  return out;
}
