import type { Member } from './types';
import type { LandInfo, ScaleInput } from './siteScale';
import type { BuildingInfo, MarketResult, MarketSnapshot, NearbyResult, TradeKind, TradesQuery, TradesResult } from './market';
import type { NewsResult } from './news';
import { rp, ruleParams, type LawWatchState, type RuleOverride } from './lawRules';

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
  /** 단가 기준: 호당 금액 / 분양(공급)평당 단가 / 전용평당 단가 (감정평가형: 주변 시세 전용평당) */
  priceMode: 'unit' | 'pyeong' | 'excl';
  /** 천원 */
  price: number;
  /** 부가세: auto면 오피스텔·상가·85㎡ 초과 주택을 과세로 본다 */
  vat?: 'auto' | 'yes' | 'no';
  src?: ValueSource;
}

/** 지출 항목의 계산 기준 */
export type CostBasis = 'amount' | 'gfa' | 'units' | 'qty' | 'land' | 'revenue' | 'construction' | 'loanPct' | 'pfLoan' | 'agent' | 'propertyTax' | 'loan' | 'bridge' | 'pf' | 'lhLand' | 'lhGap';
export const COST_BASIS: { id: CostBasis; label: string; hint: string; auto?: boolean }[] = [
  { id: 'amount', label: '금액 직접', hint: '금액(천원)' },
  { id: 'gfa', label: '연면적(평) × 단가', hint: '평당 단가(천원)' },
  { id: 'units', label: '세대수 × 단가', hint: '세대당 단가(천원)' },
  { id: 'qty', label: '수량 × 단가', hint: '수량 · 단가(천원)' },
  { id: 'land', label: '토지매입비 × 요율', hint: '요율(%)' },
  { id: 'revenue', label: '매출 × 요율', hint: '요율(%)' },
  { id: 'construction', label: '공사비 소계 × 요율', hint: '요율(%)' },
  { id: 'loanPct', label: '대출금 × 요율', hint: '요율(%)', auto: true },
  { id: 'pfLoan', label: 'PF 이자 (대출금 × 금리 × 공사기간 × 인출%)', hint: '평균 인출률(%)', auto: true },
  { id: 'agent', label: '분양대행 (주거 세대 × 단가 + 상가 매출 × %)', hint: '세대당(천원) · 상가(%)' },
  { id: 'propertyTax', label: '재산세 (공시지가 자동)', hint: '법규 기준표 세율', auto: true },
  { id: 'loan', label: '(예전) 대출 이자 직접', hint: '원금 · 연이율(%) · 개월 · 평균 인출률(%)' },
  { id: 'bridge', label: '(예전) 브릿지 이자', hint: '연이율(%)', auto: true },
  { id: 'pf', label: '(예전) 본PF 이자', hint: '연이율(%) · 평균 인출률(%)', auto: true },
  { id: 'lhLand', label: '(예전) LH 토지 대출 이자', hint: '연이율(%)', auto: true },
  { id: 'lhGap', label: '(예전) LH 공사 중 부족자금 이자', hint: '연이율(%)', auto: true },
];

/** 값이 어디서 왔는지 (화면에 작은 표시) */
/** 값의 출처: 공공데이터(사실) · 법·조례 계산 · 회사 기준값 · 직접 입력 · 입력 필요 (est는 예전 자료의 추정값) */
export type ValueSource = 'default' | 'input' | 'scale' | 'market' | 'public' | 'need' | 'est';
export const VALUE_SOURCE_LABEL: Record<ValueSource, string> = { default: '회사 기준값', input: '직접 입력', scale: '법·조례 계산', market: '시세 자동', public: '공공데이터', need: '입력 필요', est: '추정 (예전)' };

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
  /** LH: 토지 감정가 (천원). 비우면 토지 매입가와 같다고 본다 */
  lhLandAppraisal?: number | null;
  /** LH: 매출을 '토지 감정가 + 건물값'으로 자동 계산 (예전 자료는 매출 합계 직접 입력) */
  lhAuto?: boolean;
  /** 근린생활시설 면적 (㎡) — LH 매입에서 빠지는 면적 */
  retailM2?: number;
  /** 사업 유형 탭을 바꿔도 유형별 매출 표를 잃지 않게 따로 둔다 (지출은 같이 쓴다) */
  revenueBy?: Partial<Record<ProductType, { rows: RevenueRow[]; revenueOverride: number | null }>>;
  /** (예전) 비교안. 새 화면에서는 쓰지 않는다 */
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
  /** 대출금액 (천원) · 대출금리 (연 %) */
  loan?: number;
  rate?: number;
}

/* ───────────── 상품 틀 ───────────── */

/**
 * 사업 수지 유형 (사업수지 시트 안의 탭). 지출 항목은 같이 쓰고, 매출만 유형별로 다르다
 *  · lh: LH 매입약정 공사비 연동형 — 토지 감정가 + LH 적산 건물값
 *  · lh_appr: LH 매입약정 감정평가형 — 주변 시세(전용평당) × 전용평 × 세대수
 *  · shop · church: 양식을 받아 항목을 맞춘다 (지금은 호실·금액 입력)
 *  · officetel·dosi·retail은 예전 자료
 */
export type ProductType = 'lh' | 'lh_appr' | 'sale' | 'shop' | 'church' | 'officetel' | 'dosi' | 'retail';
export const PRODUCTS: { id: ProductType; label: string; desc: string; mode: RevenueMode; lh?: boolean; draft?: boolean }[] = [
  { id: 'lh', label: 'LH 연동형', desc: '토지 감정가 + LH 적산 건물값 (공사비 연동형)', mode: 'lh', lh: true },
  { id: 'lh_appr', label: 'LH 감정평가형', desc: '주변 시세 전용평당 × 전용평 × 세대수', mode: 'lh', lh: true },
  { id: 'sale', label: '일반 분양', desc: '도시형·오피스텔·아파트·근생 분양', mode: 'sale' },
  { id: 'shop', label: '상가', desc: '호실(층)별 분양가 — 양식을 받으면 항목을 맞춥니다', mode: 'sale', draft: true },
  { id: 'church', label: '교회', desc: '교회 건축 — 양식을 받으면 항목을 맞춥니다', mode: 'sale', draft: true },
];
/** 새 사업의 기본 유형 (시행부서가 가장 많이 검토하는 감정평가형) */
export const DEFAULT_PRODUCT: ProductType = 'lh_appr';
export const isLhProduct = (p: ProductType) => p === 'lh' || p === 'lh_appr';
const OLD_LABEL: Partial<Record<ProductType, string>> = { officetel: '일반 분양 (오피스텔)', dosi: '일반 분양 (도시형)', retail: '일반 분양 (상가)' };
export const productLabel = (p: ProductType) => PRODUCTS.find((x) => x.id === p)?.label ?? OLD_LABEL[p] ?? '일반 분양';
export const productOf = (d: Pick<FeasibilityData, 'product' | 'mode'>): ProductType => d.product ?? (d.mode === 'lh' ? 'lh' : 'officetel');
/** 매출 줄이 상가·근생인지 */
export const rowIsRetail = (r: Pick<RevenueRow, 'kind'>) => /상가|근생|근린|업무|사무/.test(r.kind);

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
  /** 목표 수익률 (토지가 역산, %). 기본 2 */
  target?: number;
  /** 법규 기준표에서 관리자가 고친 값 */
  lawRules?: Record<string, RuleOverride>;
}

export const DEFAULT_FINANCE: FinanceInput & { preMonths: number } = { equityPct: 20, landSupportPct: 60, gapPct: 15, loan: 0, rate: 8, preMonths: 6 };
export const DEFAULT_TARGET = 2;
export const DEFAULT_MONTHS = 24;
/** 공사비 평당 기본 (천원) · 실무 범위 안내 */
export const DEFAULT_BUILD_PY = 8000;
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
  /** 사업지 주변 학교 · 상권 (반경 m) */
  nearby(q: { lat: number; lng: number; radiusM: number }): Promise<NearbyResult>;
  /** 배경지도 키 (브이월드, 없으면 배경 없이) */
  mapKey(): Promise<string | null>;
  /** 법령·조례 개정 감시 결과 (서버가 매주 기록) */
  lawWatch(): Promise<LawWatchState | null>;
  /** 뉴스·법령·공고 (최근 것부터) */
  news(before?: string): Promise<NewsResult>;
}

export const canFeasibility = (me: Member | null | undefined, s: FeasibilitySettings | null) => !!me && (me.isAdmin || !!s?.memberIds.includes(me.id));

let seq = 0;
export const fid = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const item = (name: string, basis: CostBasis, value: number, extra: Partial<CostItem> = {}): CostItem => ({ id: fid('ci'), name, basis, value, ...extra });

/* ───────────── 표준 항목 (실무 수지표 순서) ───────────── */

type GroupKey = 'land' | 'build' | 'design' | 'levy' | 'sales' | 'tax' | 'trust' | 'finance' | 'contingency';
export const STD_GROUPS: { key: GroupKey; name: string; isConstruction?: boolean }[] = [
  { key: 'land', name: '토지비' }, { key: 'build', name: '공사비', isConstruction: true }, { key: 'design', name: '설계·감리' },
  { key: 'levy', name: '부담금' }, { key: 'sales', name: '분양경비' }, { key: 'tax', name: '제세공과금' }, { key: 'trust', name: '신탁·보증' },
  { key: 'finance', name: '금융비' }, { key: 'contingency', name: '예비비' },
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
const ALL: ProductType[] = ['lh', 'lh_appr', 'sale', 'shop', 'church', 'officetel', 'dosi', 'retail'];
const SALE: ProductType[] = ['sale', 'shop', 'officetel', 'dosi', 'retail'];
/** 표준 항목 (2026-12 백이사님 검토 반영). 법·세율 값은 법규 기준표에서 가져온다 */
export const STD_ITEMS: StdItem[] = [
  { key: 'land_price', group: 'land', name: '부지매입비', basis: 'amount', value: 0, extra: { isLand: true } },
  { key: 'acq_tax', group: 'land', name: '취득세 (토지)', basis: 'land', value: 4.6, extra: { apply: 100 }, note: '취득세 4% + 농특세 0.2% + 지방교육세 0.4% (법규 기준표). 감면이면 적용 비율을 낮추세요 (70% 감면 → 30%)' },
  { key: 'broker', group: 'land', name: '중개·법무비', basis: 'land', value: 1.1 },
  { key: 'rights', group: 'land', name: '사업권 인수비', basis: 'amount', value: 0, off: ALL },
  { key: 'build', group: 'build', name: '직접공사비', basis: 'gfa', value: DEFAULT_BUILD_PY, note: '평당 공사비 × 연면적(지상+지하). 실무 범위 750~800만원/평' },
  { key: 'utility', group: 'build', name: '인입공사비', basis: 'gfa', value: 100 },
  { key: 'demolish', group: 'build', name: '철거비', basis: 'qty', value: 600, extra: { qty: 0 }, note: '철거 면적(평) × 평당 단가. 건축물대장으로 면적을 채울 수 있음' },
  { key: 'extra', group: 'build', name: '기타 부대공사', basis: 'gfa', value: 100 },
  { key: 'design', group: 'design', name: '설계비', basis: 'gfa', value: 150 },
  { key: 'supervise', group: 'design', name: '감리비', basis: 'gfa', value: 150 },
  { key: 'infra', group: 'levy', name: '기반시설 부담금', basis: 'units', value: 500, note: '주거 세대수 × 세대당 50만원 (회사 기준)' },
  { key: 'traffic', group: 'levy', name: '교통시설 부담금 (규모)', basis: 'amount', value: 0, note: '광역교통시설부담금 등 규모에 따른 부담금. 대상이면 금액을 넣으세요 (설정에서 기본값)' },
  { key: 'devlevy', group: 'levy', name: '개발부담금 (용도변경)', basis: 'amount', value: 0, note: '용도변경·지목변경으로 땅값이 오르면 부과. 대상이면 금액을 넣으세요' },
  { key: 'water', group: 'levy', name: '상하수도 원인자부담금', basis: 'units', value: 600, off: ALL, note: '기반시설 부담금에 포함해 보는 경우 빼 둠. 따로 고지되면 켜세요' },
  { key: 'gas', group: 'levy', name: '도시가스 시설부담금', basis: 'units', value: 600, off: ALL },
  { key: 'power', group: 'levy', name: '전기 시설부담금', basis: 'units', value: 600, off: ALL },
  { key: 'agent', group: 'sales', name: '분양대행 수수료', basis: 'agent', value: 10000, extra: { apply: 6 }, only: SALE, note: '주거(도시형·오피스텔·아파트) 세대당 1,000만원 + 상가 판매가의 6%' },
  { key: 'ad', group: 'sales', name: '광고·홍보비', basis: 'revenue', value: 2, only: SALE, note: '매출의 2%' },
  { key: 'model', group: 'sales', name: '홍보관', basis: 'qty', value: 2500, extra: { qty: 200 }, only: SALE, off: SALE, note: '평당 250만원 × 200평. 필요할 때 켜세요' },
  { key: 'preserve', group: 'tax', name: '보존등기비', basis: 'construction', value: 3.16, note: '원시취득 2.8% + 농특세 0.2% + 지방교육세 0.16% (법규 기준표)' },
  { key: 'property', group: 'tax', name: '재산세·도시지역분', basis: 'propertyTax', value: 0, note: '개별공시지가 × 대지면적으로 자동 계산 (세율은 법규 기준표)' },
  { key: 'jongbu', group: 'tax', name: '종합부동산세', basis: 'land', value: 0.5, note: '토지가의 0.5% (회사 기준, 늘 넣음)' },
  { key: 'trust', group: 'trust', name: '신탁수수료', basis: 'revenue', value: 0.3, note: '매출의 0.3%' },
  { key: 'hug', group: 'trust', name: '분양보증 수수료', basis: 'revenue', value: 0.3, only: SALE, off: SALE, note: '주택 30세대 이상 분양 시' },
  { key: 'loan_fee', group: 'finance', name: '취급수수료', basis: 'loanPct', value: 1, note: '대출금의 1%' },
  { key: 'arrange_fee', group: 'finance', name: '주관수수료', basis: 'loanPct', value: 1, note: '대출금의 1%' },
  { key: 'pf_interest', group: 'finance', name: 'PF 이자', basis: 'pfLoan', value: 60, note: '대출금 × 금리 × 공사기간 × 60% (기성에 따라 나눠 쓰므로 평균 60%만 이자가 붙는다고 봄)' },
  { key: 'contingency', group: 'contingency', name: '예비비', basis: 'revenue', value: 1, note: '매출의 1%' },
];
/** 법규 기준표 값을 기본값으로 쓰는 항목 */
const LAW_DEFAULT: Record<string, () => number> = { acq_tax: () => rp('acq_tax', 'rate'), preserve: () => rp('preserve_tax', 'rate') };
export const stdItemsFor = (product: ProductType) => STD_ITEMS.filter((i) => !i.only || i.only.includes(product));
/** 이 유형에 쓰는 항목인지 (분양대행·광고처럼 분양에만 있는 표준 항목은 LH·교회에서 0) */
export function itemApplies(i: Pick<CostItem, 'key'>, product: ProductType): boolean {
  const std = i.key ? STD_ITEMS.find((x) => x.key === i.key) : null;
  return !std?.only || std.only.includes(product);
}
export const stdDefault = (it: StdItem, product: ProductType, s?: FeasibilitySettings | null) => ({
  value: s?.rates?.[`${product}.${it.key}`] ?? it.per?.[product] ?? LAW_DEFAULT[it.key]?.() ?? it.value,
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
  return { equityPct: s?.finance?.equityPct ?? DEFAULT_FINANCE.equityPct, landSupportPct: s?.finance?.landSupportPct ?? DEFAULT_FINANCE.landSupportPct, gapPct: s?.finance?.gapPct ?? DEFAULT_FINANCE.gapPct, loan: 0, rate: s?.finance?.rate ?? DEFAULT_FINANCE.rate };
}

/** 유형별 기본 단가 기준 */
export const priceModeFor = (product: ProductType): RevenueRow['priceMode'] => (product === 'lh_appr' ? 'excl' : product === 'lh' || product === 'church' ? 'unit' : 'pyeong');
/** 유형별 부가세 계산 기본값 (분양·상가만 켬) */
export const vatDefault = (product: ProductType) => product === 'sale' || product === 'shop' || product === 'officetel' || product === 'dosi' || product === 'retail';

export function blankData(template?: CostGroup[] | null, product: ProductType = DEFAULT_PRODUCT, s?: FeasibilitySettings | null): FeasibilityData {
  const mode = isLhProduct(product) ? 'lh' : 'sale';
  return {
    address: '', zoning: '', landM2: 0, donationM2: 0, coverage: 0, far: 0, buildingM2: 0, aboveM2: 0, belowM2: 0, scale: '', parking: 0, months: DEFAULT_MONTHS,
    mode, product, preMonths: s?.finance?.preMonths ?? DEFAULT_FINANCE.preMonths, finance: financeDefaults(s), vatOn: vatDefault(product),
    ...(product === 'lh' ? { lhAuto: true, lhLandAppraisal: null } : {}),
    rows: [{ id: fid('rv'), kind: product === 'shop' ? '상가' : product === 'church' ? '교회' : '', type: product === 'shop' ? '1층' : '', exclusiveM2: 0, supplyM2: 0, count: product === 'church' ? 1 : 0, priceMode: priceModeFor(product), price: 0 }], revenueOverride: null,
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
  /** 대출금 (천원) */
  loan: number;
  /** LH 매출 내역 (자동 계산일 때) */
  lh: LhRevenue | null;
}

/** LH 매출 = 토지 감정가 + 건물값 (공사비연동형 매뉴얼 개략) */
export interface LhRevenue {
  appraisal: number; appraisalAuto: boolean;
  housingPy: number; buildPerPy: number;
  construction: number; design: number; etc: number; indirect: number; interest: number;
  building: number; retail: number; total: number;
  rates: { etc: number; indirect: number; rate: number; lhPay: number };
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const won = (v: number) => Math.round(v).toLocaleString('ko-KR');

export function rowRevenue(r: RevenueRow): number {
  return r.priceMode === 'unit' ? n(r.count) * n(r.price) : r.priceMode === 'excl' ? toPy(r.exclusiveM2) * n(r.count) * n(r.price) : toPy(r.supplyM2) * n(r.count) * n(r.price);
}
/** 호당 금액 (천원) */
export const rowUnitPrice = (r: RevenueRow) => (r.priceMode === 'unit' ? n(r.price) : r.priceMode === 'excl' ? toPy(r.exclusiveM2) * n(r.price) : toPy(r.supplyM2) * n(r.price));
/** 전용면적 → 공급면적 (전용률 %) */
export const supplyOf = (exclM2: number, efficiencyPct: number) => (efficiencyPct > 0 ? Math.round(n(exclM2) / (efficiencyPct / 100) * 10) / 10 : n(exclM2));
/** 부가세 과세 매출인지: 오피스텔·상가·근생·업무, 전용 85㎡ 초과 주택 (토지·국민주택규모 이하 주택은 면세) */
export const rowTaxable = (r: RevenueRow) => (r.vat === 'yes' ? true : r.vat === 'no' ? false : /오피스텔|상가|근생|근린|업무|사무/.test(r.kind) || n(r.exclusiveM2) > 85);

export interface CalcOpts { landOverride?: number; constructionScale?: number; constructionMarginPct?: number | null }

export function calc(d: FeasibilityData, opts: CalcOpts = {}): Result {
  const landPy = toPy(d.landM2);
  const gfaM2 = n(d.aboveM2) + n(d.belowM2);
  const gfaPy = toPy(gfaM2);
  const units = d.rows.filter((r) => !rowIsRetail(r)).reduce((s, r) => s + n(r.count), 0);
  const rowRev = d.rows.reduce((s, r) => s + rowRevenue(r), 0);
  const retailRev = d.rows.filter(rowIsRetail).reduce((s, r) => s + rowRevenue(r), 0);
  const product = productOf(d);
  const lhAuto = product === 'lh' && !!d.lhAuto;
  let gross = lhAuto ? 0 : d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : rowRev;
  const scale = opts.constructionScale ?? 1;
  const all = d.groups.flatMap((g) => g.items);
  const landItem = all.find((i) => i.isLand);
  const land = opts.landOverride != null ? opts.landOverride : landItem && landItem.on !== false ? n(landItem.value) : 0;
  const fin = d.finance ?? { ...DEFAULT_FINANCE };
  const equity = land * n(fin.equityPct) / 100;
  const loan = n(fin.loan);
  const loanRate = n(fin.rate ?? DEFAULT_FINANCE.rate);
  const pre = n(d.preMonths ?? DEFAULT_FINANCE.preMonths);
  const months = n(d.months);
  let construction = 0;
  let revenue = gross;

  const one = (i: CostItem, inConstruction: boolean): ItemResult => {
    if (i.on === false) return { id: i.id, amount: 0, formula: '빼 둠' };
    if (!itemApplies(i, product)) return { id: i.id, amount: 0, formula: '이 유형에는 해당 없음' };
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
      case 'loanPct': return { id: i.id, amount: loan * rate, formula: `대출 ${won(loan)} × ${n(i.value)}%` };
      case 'propertyTax': {
        const op = n(d.site?.land?.officialPrice);
        if (!op || !(n(d.landM2) > 0)) return { id: i.id, amount: 0, formula: '공시지가가 없어 계산 못 함 — 계산 기준을 [금액 직접]으로 바꿔 넣어 주세요' };
        const t = propertyTaxYear(op * n(d.landM2));
        const years = Math.max(1, Math.ceil((pre + months) / 12));
        return { id: i.id, amount: t.total / 1000 * years, formula: `공시지가 ${op.toLocaleString('ko-KR')}원/㎡ × ${n(d.landM2)}㎡ → 연 ${won(t.total / 1000)} (재산세 ${won(t.tax / 1000)} + 도시지역분 ${won(t.urban / 1000)} + 교육세 ${won(t.edu / 1000)}) × ${years}년` };
      }
      case 'pfLoan': return { id: i.id, amount: loan * loanRate / 100 * months / 12 * rate, formula: `대출 ${won(loan)} × 금리 ${loanRate}% × ${months}개월/12 × ${n(i.value)}%` };
      case 'agent': {
        const resUnits = units;
        const shop = retailRev * n(i.apply ?? 6) / 100;
        return { id: i.id, amount: resUnits * n(i.value) + shop, formula: `주거 ${resUnits}세대 × ${won(n(i.value))}${retailRev ? ` + 상가 ${won(retailRev)} × ${n(i.apply ?? 6)}%` : ''}` };
      }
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
  const late = (i: CostItem) => i.basis === 'construction' || i.basis === 'revenue' || i.basis === 'pf' || i.basis === 'lhGap' || i.basis === 'agent';
  const first = d.groups.map((g) => g.items.map((i) => (late(i) ? null : one(i, !!g.isConstruction))));
  construction = d.groups.reduce((s, g, gi) => (g.isConstruction ? s + first[gi].reduce((a, r) => a + (r?.amount ?? 0), 0) : s), 0);
  // LH 매출: 토지 감정가 + 건물값 (근생은 빼고 따로 분양)
  let lh: LhRevenue | null = null;
  if (lhAuto) {
    const retailM2 = n(d.retailM2) || d.rows.filter(rowIsRetail).reduce((a, r) => a + n(r.supplyM2) * Math.max(1, n(r.count)), 0);
    const housingPy = Math.max(0, gfaPy - toPy(retailM2));
    const share = gfaPy > 0 ? housingPy / gfaPy : 0;
    const buildItem = d.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build' && i.on !== false);
    const buildPerPy = buildItem ? n(buildItem.value) * scale : gfaPy > 0 ? construction / gfaPy : 0;
    const lhConstruction = buildPerPy * housingPy;
    const designGroup = d.groups.findIndex((g) => g.items.some((i) => i.key === 'design' || i.key === 'supervise'));
    const design = designGroup >= 0 ? d.groups[designGroup].items.reduce((a, it, ii) => a + ((it.key === 'design' || it.key === 'supervise') ? (first[designGroup][ii]?.amount ?? 0) : 0), 0) * share : 0;
    const rates = { etc: rp('lh_build', 'etc'), indirect: rp('lh_build', 'indirect'), rate: rp('lh_build', 'rate'), lhPay: rp('lh_build', 'lhPay') };
    const etc = lhConstruction * rates.etc / 100;
    const indirect = lhConstruction * rates.indirect / 100;
    const interest = (lhConstruction + indirect) * (1 - rates.lhPay / 100) * rates.rate / 100 * months / 12 / 2;
    const building = lhConstruction + design + etc + indirect + interest;
    const baseLand = landItem && landItem.on !== false ? n(landItem.value) : 0;
    const appraisalAuto = d.lhLandAppraisal == null || !(n(d.lhLandAppraisal) > 0);
    const appraisal = appraisalAuto ? baseLand : n(d.lhLandAppraisal);
    lh = { appraisal, appraisalAuto, housingPy, buildPerPy, construction: lhConstruction, design, etc, indirect, interest, building, retail: retailRev, total: appraisal + building + retailRev, rates };
    gross = lh.total;
  }
  // 부가세: 과세 분양가 × 건물분 비율 × 10/110 (건물분 비율은 공사비 ÷ (토지비 + 공사비)로 나눔)
  // 예전 자료(상품 틀 없음)는 부가세를 계산하지 않던 그대로 둔다
  const vatOn = d.vatOn ?? (d.product ? vatDefault(d.product) : false);
  const taxableRow = d.rows.filter(rowTaxable).reduce((a, r) => a + rowRevenue(r), 0);
  const taxableRevenue = vatOn ? (lh ? taxableRow : rowRev > 0 ? gross * (taxableRow / rowRev) : 0) : 0;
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
    constructionProfit, companyProfit: constructionProfit != null ? profit + constructionProfit : null, loan, lh,
  };
}

/** 토지 재산세 1년치 (원): 공시지가 총액 → 과세표준(공정시장가액비율) → 종합합산 누진세율 + 도시지역분 + 지방교육세 */
export function propertyTaxYear(officialTotalWon: number) {
  const p = ruleParams('property_tax');
  const base = officialTotalWon * p.fair / 100;
  const t1 = 50_000_000, t2 = 100_000_000;
  const tax = base <= t1 ? base * p.r1 / 100 : base <= t2 ? t1 * p.r1 / 100 + (base - t1) * p.r2 / 100 : t1 * p.r1 / 100 + (t2 - t1) * p.r2 / 100 + (base - t2) * p.r3 / 100;
  const urban = base * p.urban / 100;
  const edu = tax * p.edu / 100;
  return { base, tax, urban, edu, total: tax + urban + edu };
}

/* ───────────── 칸 구분: 직접 넣을 것 · 기본값 · 자동 계산 ───────────── */

export type ItemRole = 'need' | 'optional' | 'default' | 'auto';
export const ROLE_LABEL: Record<ItemRole, string> = { need: '입력', optional: '해당하면 입력', default: '기본값', auto: '자동 계산' };
/** 지출 항목의 칸 성격: 토지 매입가는 꼭 입력 · 금액 직접은 해당하면 입력 · 단가×수량은 회사 기본값 · 나머지는 자동 계산 */
export function itemRole(i: Pick<CostItem, 'isLand' | 'basis'>): ItemRole {
  if (i.isLand) return 'need';
  if (i.basis === 'amount' || i.basis === 'loan') return 'optional';
  if (i.basis === 'gfa' || i.basis === 'units' || i.basis === 'qty') return 'default';
  return 'auto';
}
/** 기본값·자동 칸을 사람이 고쳤는지 */
export const itemEdited = (i: CostItem) => i.src === 'input' && (itemRole(i) === 'default' || itemRole(i) === 'auto');
/** 표준 항목의 기본값 (되돌리기용) */
export function itemDefault(i: CostItem, product: ProductType, s?: FeasibilitySettings | null): number | null {
  const std = STD_ITEMS.find((x) => x.key === i.key);
  return std ? stdDefault(std, product, s).value : null;
}

/** 직접 넣어야 하는 값과 채움 여부 (핵심 입력 진행 표시) */
export function requiredInputs(d: FeasibilityData): { key: string; label: string; done: boolean; auto?: boolean }[] {
  const land = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  const out: { key: string; label: string; done: boolean; auto?: boolean }[] = [
    { key: 'land', label: '토지 매입가', done: Number(land?.value) > 0 },
    { key: 'loan', label: '대출금액', done: Number(d.finance?.loan) > 0 },
  ];
  const lh = productOf(d) === 'lh' && !!d.lhAuto;
  const appr = productOf(d) === 'lh_appr';
  d.rows.filter((r) => !lh || rowIsRetail(r)).forEach((r) => out.push({ key: `row:${r.id}`, label: `${appr && !rowIsRetail(r) ? '감정가 단가' : '분양가'} · ${r.kind || '타입'} ${r.type}`.trim(), done: Number(r.price) > 0, auto: r.src === 'market' }));
  return out;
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
  if (productOf(d) === 'lh' && d.lhAuto) return out; // LH 매출은 토지 감정가 + 건물값으로 자동
  const gross = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : d.rows.reduce((a, r) => a + rowRevenue(r), 0);
  if (!(gross > 0)) out.push('revenue');
  return out;
}
