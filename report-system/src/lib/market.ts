import { calc, rowRevenue, toPy, type FeasibilityData } from './feasibility';

/**
 * 사업성 검토 3단계: 국토부 실거래가 (공공데이터포털)
 *  · 사업지 주변 거래 → 평당가 중위값 → 우리 숫자(토지 매입가·분양 단가)와 비교(괴리율)
 *  · 지역별 시장 동향: 서울 25개 구 + 경기 주요 시·구, 분기별 중위 평당가 (서버가 매일 조금씩 모아 둔다)
 *  · 금액: 실거래 원자료는 만원. 화면의 시세는 '평당 만원'으로 보여 준다
 */

export type TradeKind = 'land' | 'officetel' | 'rowhouse' | 'commercial' | 'apt' | 'presale' | 'house';
export const TRADE_KINDS: { id: TradeKind; label: string; area: string }[] = [
  { id: 'land', label: '토지', area: '거래면적' },
  { id: 'house', label: '단독·다가구', area: '대지면적 (건물 포함)' },
  { id: 'officetel', label: '오피스텔', area: '전용면적' },
  { id: 'rowhouse', label: '연립·다세대', area: '전용면적' },
  { id: 'apt', label: '아파트', area: '전용면적' },
  { id: 'presale', label: '분양권', area: '전용면적' },
  { id: 'commercial', label: '상업·업무', area: '건물면적' },
];
/** 시장 동향(지역별 통계)에 쓰는 종류 */
export const MARKET_TRADE_KINDS = TRADE_KINDS.filter((k) => k.id !== 'apt' && k.id !== 'presale' && k.id !== 'house');
/** 주변 시세 묶음: 토지 · 주거 · 상업 */
export type KindGroup = 'land' | 'housing' | 'commercial';
export const KIND_GROUPS: { id: KindGroup; label: string; kinds: TradeKind[]; desc: string }[] = [
  { id: 'land', label: '토지 시세', kinds: ['land', 'house'], desc: '땅만 거래 + 단독·다가구 (건물 포함 대지 평당)' },
  { id: 'housing', label: '주거 시세', kinds: ['apt', 'presale', 'rowhouse', 'officetel'], desc: '전용면적 평당' },
  { id: 'commercial', label: '상업 시세', kinds: ['commercial'], desc: '건물면적 평당' },
];
/** 주변 시세 기본 기간 (개월) */
export const DEFAULT_MONTHS_MARKET = 12;
/** 지도·범례 색 (종류별 고정 순서, 색 대비가 낮은 칸은 범례·표로 보완) */
export const KIND_COLOR: Record<TradeKind, string> = { house: '#6b4f3a', land: '#257de0', officetel: '#f47230', rowhouse: '#00b894', commercial: '#f2a600', apt: '#ee7fac', presale: '#8a5cd6' };
export const kindLabel = (k: TradeKind) => TRADE_KINDS.find((x) => x.id === k)?.label ?? k;

export interface Trade {
  id: string;
  kind: TradeKind;
  /** 계약 연월 YYYY-MM */
  ym: string;
  day: number | null;
  dong: string;
  /** 지번 (토지는 일부 가려져 나옴) */
  jibun: string;
  name: string;
  areaM2: number;
  /** 거래금액 (만원) */
  priceManwon: number;
  floor: number | null;
  buildYear: number | null;
  /** 토지: 지목·용도지역 / 상업: 건물 용도 */
  use: string;
  /** 토지 지분거래 (서버가 표시, 예전 자료는 없음) */
  share?: boolean;
  /** 사업지에서 거리 (m, 위치를 찾은 거래만) */
  dist?: number | null;
  lat: number | null;
  lng: number | null;
}

/** 평당가 (만원/평) */
export const pyManwon = (t: Pick<Trade, 'priceManwon' | 'areaM2'>) => (t.areaM2 > 0 ? t.priceManwon / toPy(t.areaM2) : 0);

export function quantile(xs: number[], q: number): number | null {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export const median = (xs: number[]) => quantile(xs, 0.5);

export interface KindSummary {
  kind: TradeKind; count: number; median: number | null; p25: number | null; p75: number | null;
  /** 평균 · 최근 1년 최고가 · 가장 최근 거래 (평당 만원) */
  mean?: number | null; max12?: number | null; max12Ym?: string | null; recent?: number | null; recentYm?: string | null;
  /** 토지: 비교 조건(지목 대 · 같은 용도지역 · 지분 제외)으로 빠진 거래 수 */
  excluded?: number;
  /** 분양가 기준: 신축(준공 N년 이내) 평균 · 위아래 10% 제외. 신축이 적으면 전체로 */
  newAvg?: number | null; newCount?: number; newBasis?: 'new' | 'all';
}

/** 분양가 자동 계산에 쓰는 신축 기준 (준공 후 몇 년 이내) · 최소 거래 수 · 위아래 잘라낼 비율 */
export const NEW_BUILD_YEARS = 5;
const NEW_MIN = 3;
const TRIM = 0.1;
/** 위아래 10%를 빼고 낸 평균 */
export function trimmedMean(xs: number[]): number | null {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  const k = s.length >= 5 ? Math.floor(s.length * TRIM) : 0;
  const t = s.slice(k, s.length - k);
  return t.reduce((a, x) => a + x, 0) / t.length;
}
/** 신축(준공 5년 이내) 평균, 신축 거래가 3건 미만이면 전체 평균 (둘 다 위아래 10% 제외) */
export function newBuildAvg(list: Trade[], thisYear = new Date().getFullYear()): { avg: number | null; count: number; basis: 'new' | 'all' } {
  const fresh = list.filter((t) => t.buildYear != null && t.buildYear >= thisYear - NEW_BUILD_YEARS);
  if (fresh.length >= NEW_MIN) return { avg: trimmedMean(fresh.map(pyManwon)), count: fresh.length, basis: 'new' };
  return { avg: trimmedMean(list.map(pyManwon)), count: list.length, basis: 'all' };
}

/** 토지 거래의 지목 · 용도지역 */
export const landJimok = (t: Pick<Trade, 'use'>) => t.use.split(' · ')[0]?.trim() ?? '';
export const landZone = (t: Pick<Trade, 'use'>) => t.use.split(' · ')[1]?.trim() ?? '';
const zkey = (z: string) => z.replace(/\s|지역$/g, '').replace(/지역/g, '');
/** 우리 땅과 비교할 만한 토지 거래인지: 지목 '대' · 같은 용도지역 · 지분거래 아님 */
export function landComparable(t: Trade, zoning?: string | null): boolean {
  if (t.kind !== 'land') return true;
  if (landJimok(t) !== '대') return false;
  if (t.share) return false;
  if (zoning) { const a = zkey(landZone(t)), b = zkey(zoning); if (a && b && !(a.includes(b) || b.includes(a))) return false; }
  return true;
}
/** 오늘 기준 n개월 전 YYYY-MM */
const monthsAgo = (n: number, today = new Date()) => { const d = new Date(today.getFullYear(), today.getMonth() - n + 1, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/** 종류별 요약. 토지는 zoning을 주면 비교 조건으로 걸러서 계산한다 */
export function summarize(trades: Trade[], kind: TradeKind, zoning?: string | null): KindSummary {
  const all = trades.filter((t) => t.kind === kind);
  const list = kind === 'land' && zoning !== undefined ? all.filter((t) => landComparable(t, zoning)) : all;
  const xs = list.map(pyManwon);
  const since = monthsAgo(12);
  const last12 = list.filter((t) => t.ym >= since);
  const top = last12.reduce<Trade | null>((a, t) => (!a || pyManwon(t) > pyManwon(a) ? t : a), null);
  const newest = [...list].sort((a, b) => b.ym.localeCompare(a.ym) || (b.day ?? 0) - (a.day ?? 0))[0] ?? null;
  const mean = xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null;
  return {
    kind, count: xs.length, median: median(xs), p25: quantile(xs, 0.25), p75: quantile(xs, 0.75),
    mean, max12: top ? pyManwon(top) : null, max12Ym: top?.ym ?? null, recent: newest ? pyManwon(newest) : null, recentYm: newest?.ym ?? null,
    excluded: all.length - list.length,
    ...(kind === 'land' || kind === 'house' ? {} : (() => { const n = kind === 'presale' ? { avg: trimmedMean(xs), count: xs.length, basis: 'new' as const } : newBuildAvg(list); return { newAvg: n.avg, newCount: n.count, newBasis: n.basis }; })()),
  };
}

export interface TradesQuery {
  /** 시군구 코드 5자리 (PNU 앞 5자리) */
  lawdCd: string;
  /** 법정동 이름 (예: 잠실동) */
  dong: string;
  /** 위치 찾기에 쓰는 주소 앞부분 (예: 서울특별시 송파구 잠실동) */
  addrPrefix: string;
  kinds: TradeKind[];
  months: number;
  /** 반경(m). 0이면 같은 동만 · 반경이면 사업지 위치가 필요 */
  radiusM?: number;
  lat?: number | null;
  lng?: number | null;
}
/** 주변 시세 반경 선택지 (0 = 같은 동만) */
export const RADIUS_OPTIONS = [0, 500, 1000, 2000];
export const DEFAULT_RADIUS = 1000;
export const radiusLabel = (m: number) => (m <= 0 ? '같은 동만' : m >= 1000 ? `반경 ${m / 1000}km` : `반경 ${m}m`);
export interface TradesResult {
  trades: Trade[];
  /** 조회 기간 YYYY-MM */
  from: string;
  to: string;
  site: { lat: number; lng: number } | null;
  source: 'public' | 'demo';
  /** 아직 못 가져온 달이 있으면 안내 */
  note: string | null;
  /** 반경 조회였으면 반경과 모은 동 */
  radiusM?: number;
  dongs?: string[];
  fetchedAt: string;
}

/** 수지표에 같이 저장하는 시세 요약 (보고서·엑셀용) */
export interface MarketSnapshot { at: string; months: number; dong: string; kinds: KindSummary[]; source: 'public' | 'demo'; radiusM?: number; dongs?: string[] }

/* ───────────── 괴리율 ───────────── */

/** 우리 값이 시세보다 몇 % 높은지 (+면 비쌈·낙관) */
export const gapOf = (ours: number | null, market: number | null) => (ours && market ? ours / market - 1 : null);
export const gapTone = (g: number | null): 'ok' | 'warn' | 'danger' | 'neutral' => (g == null ? 'neutral' : g <= 0 ? 'ok' : g <= 0.1 ? 'warn' : 'danger');
export const gapText = (g: number | null) => (g == null ? '-' : `${g > 0 ? '+' : ''}${(g * 100).toFixed(1)}%`);

/** 매출 표의 구분 → 비교할 실거래 종류 */
export function kindForRow(kind: string): TradeKind | null {
  if (/오피스텔/.test(kind)) return 'officetel';
  if (/아파트/.test(kind)) return 'apt';
  if (/도시형|다세대|연립|빌라|주택/.test(kind)) return 'rowhouse';
  if (/상가|근생|근린|업무|사무/.test(kind)) return 'commercial';
  return null;
}

/* ───────────── 지역별 시장 동향 ───────────── */

export interface Region { code: string; name: string; group: '서울' | '경기' }
/** 서울 25개 구 + 경기 주요 시·구 (시군구 코드). 구 개편이 있었던 곳(부천·화성)은 코드 확인 후 추가 */
export const REGIONS: Region[] = [
  ['11110', '종로구'], ['11140', '중구'], ['11170', '용산구'], ['11200', '성동구'], ['11215', '광진구'], ['11230', '동대문구'], ['11260', '중랑구'],
  ['11290', '성북구'], ['11305', '강북구'], ['11320', '도봉구'], ['11350', '노원구'], ['11380', '은평구'], ['11410', '서대문구'], ['11440', '마포구'],
  ['11470', '양천구'], ['11500', '강서구'], ['11530', '구로구'], ['11545', '금천구'], ['11560', '영등포구'], ['11590', '동작구'], ['11620', '관악구'],
  ['11650', '서초구'], ['11680', '강남구'], ['11710', '송파구'], ['11740', '강동구'],
].map(([code, name]): Region => ({ code, name, group: '서울' })).concat([
  ['41111', '수원 장안구'], ['41113', '수원 권선구'], ['41115', '수원 팔달구'], ['41117', '수원 영통구'], ['41131', '성남 수정구'], ['41133', '성남 중원구'],
  ['41135', '성남 분당구'], ['41150', '의정부시'], ['41171', '안양 만안구'], ['41173', '안양 동안구'], ['41210', '광명시'], ['41220', '평택시'],
  ['41271', '안산 상록구'], ['41273', '안산 단원구'], ['41281', '고양 덕양구'], ['41285', '고양 일산동구'], ['41287', '고양 일산서구'], ['41290', '과천시'],
  ['41310', '구리시'], ['41360', '남양주시'], ['41370', '오산시'], ['41390', '시흥시'], ['41410', '군포시'], ['41430', '의왕시'], ['41450', '하남시'],
  ['41461', '용인 처인구'], ['41463', '용인 기흥구'], ['41465', '용인 수지구'], ['41480', '파주시'], ['41500', '이천시'], ['41570', '김포시'], ['41610', '광주시'],
].map(([code, name]): Region => ({ code, name, group: '경기' })));

export interface MarketStat { regionCode: string; kind: TradeKind; quarter: string; median: number | null; count: number }
export interface MarketResult { stats: MarketStat[]; updatedAt: string | null; progress: { done: number; total: number } | null; source: 'public' | 'demo' }

/** 2026-08 → 2026Q3 */
export const quarterOf = (ym: string) => `${ym.slice(0, 4)}Q${Math.floor((Number(ym.slice(5, 7)) - 1) / 3) + 1}`;
export const quarterLabel = (q: string) => `${q.slice(2, 4)}년 ${q.slice(5)}분기`;
export function prevQuarter(q: string, n = 1): string {
  let y = Number(q.slice(0, 4)), k = Number(q.slice(5));
  for (let i = 0; i < n; i++) { k -= 1; if (k === 0) { k = 4; y -= 1; } }
  return `${y}Q${k}`;
}

/** 최근 n개월 YYYY-MM (이번 달 포함, 오래된 순) */
export function recentMonths(today: string, n: number): string[] {
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m).padStart(2, '0')}`); m -= 1; if (m === 0) { m = 12; y -= 1; } }
  return out;
}

/** 주소에서 법정동 이름 (예: '서울특별시 송파구 잠실동 1-1' → '잠실동') */
export function dongOf(address: string): string {
  const m = address.match(/(\S+(?:동|가|리|읍|면))(?:\d+가)?\s+(?:산\s*)?\d/);
  return m ? m[1] : '';
}
export const addrPrefixOf = (address: string, dong: string) => (dong && address.includes(dong) ? address.slice(0, address.indexOf(dong) + dong.length) : '');

/* ───────────── 주변 학교 · 상권 ───────────── */

export interface NearbyPlace { name: string; kind: string; address: string; dist: number | null; lat: number; lng: number; url?: string }
export interface NearbyResult {
  radiusM: number;
  /** 학교 (거리순, 최대 45곳) */
  schools: NearbyPlace[];
  /** 카카오 장소 분류별 개수 (학교·어린이집·학원·지하철역·마트·편의점·음식점·카페·병원·약국·은행) */
  counts: { code: string; label: string; count: number }[];
  /** 소상공인 상가정보: 업종 대분류별 상가 수 (활용신청 전이면 null) */
  stores: { label: string; count: number }[] | null;
  storeTotal: number;
  notes: string[];
  source: 'public' | 'demo';
  fetchedAt: string;
}
/** 학교 이름·분류로 급 나누기 */
export function schoolLevel(p: Pick<NearbyPlace, 'name' | 'kind'>): '초등학교' | '중학교' | '고등학교' | '대학교' | '기타' {
  const s = `${p.kind} ${p.name}`;
  if (/초등/.test(s)) return '초등학교';
  if (/중학/.test(s)) return '중학교';
  if (/고등|고교|과학고|외고|예고/.test(s)) return '고등학교';
  if (/대학/.test(s)) return '대학교';
  return '기타';
}

/* ───────────── 기존 건물 (건축물대장 표제부) ───────────── */

export interface BuildingInfo { name: string; mainUse: string; structure: string; totalM2: number; archM2: number; floorsAbove: number; floorsBelow: number; approvedOn: string | null }

/* ───────────── 우리 숫자 vs 주변 시세 ───────────── */

export interface GapRow { key: string; label: string; ours: number | null; market: number | null; count: number; gap: number | null; note: string }

/** 토지 매입가·분양 단가를 주변 실거래 중위 평당가(만원)와 비교 */
export function marketGaps(d: FeasibilityData, snap: MarketSnapshot | null): GapRow[] {
  if (!snap) return [];
  const sum = (k: TradeKind) => snap.kinds.find((x) => x.kind === k) ?? { kind: k, count: 0, median: null, p25: null, p75: null };
  const r = calc(d);
  const rows: GapRow[] = [];
  const land = sum('land');
  const ourLand = r.land > 0 && r.landPy > 0 ? r.land / r.landPy / 10 : null;
  const landRef = land.max12 ?? land.median;
  rows.push({ key: 'land', label: '토지 매입가 (대지 평당) vs 최근 1년 최고가', ours: ourLand, market: landRef, count: land.count, gap: gapOf(ourLand, landRef), note: ourLand ? (land.max12 == null && land.median != null ? '최근 1년 거래가 없어 중위값과 비교' : '') : '토지 매입가를 넣으면 비교합니다' });
  // 매출: 타입별 전용 평당가 (LH 감정가 총액을 직접 넣었으면 전용면적 비율로 나눈다)
  const exclPyTotal = d.rows.reduce((a, x) => a + toPy(x.exclusiveM2) * (Number(x.count) || 0), 0);
  const exclPyTotalRes = d.rows.filter((x) => kindForRow(x.kind) !== 'commercial').reduce((a, x) => a + toPy(x.exclusiveM2) * (Number(x.count) || 0), 0);
  const override = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : null;
  for (const row of d.rows) {
    const k = kindForRow(row.kind);
    if (!k || !row.count || !row.exclusiveM2) continue;
    const m = sum(k);
    const lhRes = r.lh && kindForRow(row.kind) !== 'commercial' ? exclPyTotalRes : 0;
    const perExcl = r.lh ? (lhRes ? (r.lh.total - r.lh.retail) / lhRes / 10 : 0) : override && exclPyTotal ? override / exclPyTotal / 10 : rowRevenue(row) / row.count / toPy(row.exclusiveM2) / 10;
    const mk = m.newAvg ?? m.median;
    rows.push({
      key: row.id, label: `${row.kind} ${row.type} (전용 평당) vs 신축 평균`, ours: perExcl || null, market: mk, count: m.newAvg != null ? m.newCount ?? m.count : m.count, gap: gapOf(perExcl || null, mk),
      note: !perExcl ? '매출 단가를 넣으면 비교합니다' : k === 'commercial' ? '상가 실거래는 건물면적 기준이라 참고용' : r.lh ? 'LH 매입가(감정가+건물값)를 전용면적으로 나눈 값' : override ? '매출 합계(직접 입력)를 전용면적 비율로 나눈 값' : '',
    });
  }
  return rows;
}

/* ───────────── 입력 필요 칸의 참고값 (사실만: 공시지가 · 주변 실거래 중위) ───────────── */

export interface RefValues {
  /** 공시지가 × 대지면적 (천원) */
  landOfficial: number | null;
  /** 주변 토지 거래 평당 중위 × 대지 평 (천원) */
  landMarket: { value: number; median: number; count: number } | null;
  /** 최근 1년 최고가 · 평균 (평당 만원 · 대지 전체 천원) */
  landMax: { perPy: number; value: number; ym: string | null; count: number } | null;
  landMean: { perPy: number; value: number; count: number } | null;
  /** 매출 줄별: 주변 실거래 전용평당 중위를 공급평당(천원)으로 바꾼 값 */
  rows: { id: string; perSupplyPy: number; perExclPy: number; median: number; count: number; kindLabel: string; basis?: string }[];
  /** LH: 주변 연립·다세대(없으면 오피스텔) 전용평당 중위 × 전용 평 합계 (천원) */
  lhTotal: { value: number; median: number; count: number; kindLabel: string } | null;
}
export function referenceValues(d: FeasibilityData): RefValues {
  const land = d.site?.land ?? null;
  const snap = d.market ?? null;
  const k = (x: TradeKind) => snap?.kinds.find((y) => y.kind === x && y.median != null && y.count > 0) ?? null;
  const landPy = toPy(d.landM2);
  const lk = k('land');
  const rows = d.rows.flatMap((r) => {
    const kind0 = kindForRow(r.kind);
    const kind = kind0 === 'apt' && k('presale') ? 'presale' : kind0;
    const m = kind ? k(kind) : null;
    if (!m || !r.exclusiveM2) return [];
    const base = m.newAvg ?? m.median!;
    const supply = r.supplyM2 > 0 ? r.supplyM2 : r.exclusiveM2;
    return [{ id: r.id, perSupplyPy: Math.round(base * 10 * (r.exclusiveM2 / supply)), perExclPy: Math.round(base * 10), median: Math.round(base), count: m.newAvg != null ? m.newCount ?? m.count : m.count, kindLabel: kindLabel(kind!), basis: m.newAvg != null ? (m.newBasis === 'new' ? `신축 ${NEW_BUILD_YEARS}년 이내 평균` : '전체 평균') : '중위' }];
  });
  const lhKind = k('rowhouse') ? 'rowhouse' : k('officetel') ? 'officetel' : null;
  const lm = snap?.kinds.find((y) => y.kind === 'land') ?? null;
  const exclPy = d.rows.reduce((a, r) => a + toPy(r.exclusiveM2) * (Number(r.count) || 0), 0);
  return {
    landOfficial: land?.officialPrice && d.landM2 > 0 ? Math.round(land.officialPrice * d.landM2 / 1000) : null,
    landMarket: lk && landPy > 0 ? { value: Math.round(lk.median! * 10 * landPy), median: Math.round(lk.median!), count: lk.count } : null,
    landMax: lm?.max12 != null && landPy > 0 ? { perPy: Math.round(lm.max12), value: Math.round(lm.max12 * 10 * landPy), ym: lm.max12Ym ?? null, count: lm.count } : null,
    landMean: lm?.mean != null && landPy > 0 ? { perPy: Math.round(lm.mean), value: Math.round(lm.mean * 10 * landPy), count: lm.count } : null,
    rows,
    lhTotal: lhKind && exclPy > 0 ? { value: Math.round(k(lhKind)!.median! * 10 * exclPy), median: Math.round(k(lhKind)!.median!), count: k(lhKind)!.count, kindLabel: kindLabel(lhKind) } : null,
  };
}

/**
 * 단가 자동: 매출 표의 각 줄을 주변 시세(신축 평균)로 채운다. 사람이 고친 줄(src 'input')은 건드리지 않는다. 바뀐 줄 수를 돌려준다
 *  · 감정평가형: 전용평당 시세 그대로 (전용평 × 단가 × 세대수) — 감정평가가 주변 시세를 따르므로
 *  · 일반 분양·상가: 전용평당 시세를 공급평당으로 바꿔 분양평당 단가로
 *  · LH 연동형 주거 줄·교회는 단가를 쓰지 않는다
 */
export function applyMarketPrices(d: FeasibilityData, force?: string): number {
  const ref = referenceValues(d);
  const retail = (k: string) => /상가|근생|근린|업무|사무/.test(k);
  let n = 0;
  for (const row of d.rows) {
    if (row.src === 'input' && row.id !== force) continue;
    if (d.product === 'church') continue;
    if (d.product === 'lh' && d.lhAuto && !retail(row.kind)) continue;
    const rr = ref.rows.find((x) => x.id === row.id);
    if (!rr) continue;
    const excl = d.product === 'lh_appr' && !retail(row.kind);
    const price = excl ? rr.perExclPy : rr.perSupplyPy;
    const mode = excl ? 'excl' : 'pyeong';
    if (row.price !== price || row.priceMode !== mode || row.src !== 'market') { row.price = price; row.priceMode = mode; row.src = 'market'; n++; }
  }
  return n;
}
