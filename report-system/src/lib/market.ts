import { calc, rowRevenue, toPy, type FeasibilityData } from './feasibility';

/**
 * 사업성 검토 3단계: 국토부 실거래가 (공공데이터포털)
 *  · 사업지 주변 거래 → 평당가 중위값 → 우리 숫자(토지 매입가·분양 단가)와 비교(괴리율)
 *  · 지역별 시장 동향: 서울 25개 구 + 경기 주요 시·구, 분기별 중위 평당가 (서버가 매일 조금씩 모아 둔다)
 *  · 금액: 실거래 원자료는 만원. 화면의 시세는 '평당 만원'으로 보여 준다
 */

export type TradeKind = 'land' | 'officetel' | 'rowhouse' | 'commercial';
export const TRADE_KINDS: { id: TradeKind; label: string; area: string }[] = [
  { id: 'land', label: '토지', area: '거래면적' },
  { id: 'officetel', label: '오피스텔', area: '전용면적' },
  { id: 'rowhouse', label: '연립·다세대', area: '전용면적' },
  { id: 'commercial', label: '상업·업무', area: '건물면적' },
];
/** 지도·범례 색 (종류별 고정 순서, 색 대비가 낮은 칸은 범례·표로 보완) */
export const KIND_COLOR: Record<TradeKind, string> = { land: '#257de0', officetel: '#f47230', rowhouse: '#00b894', commercial: '#f2a600' };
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

export interface KindSummary { kind: TradeKind; count: number; median: number | null; p25: number | null; p75: number | null }
export function summarize(trades: Trade[], kind: TradeKind): KindSummary {
  const xs = trades.filter((t) => t.kind === kind).map(pyManwon);
  return { kind, count: xs.length, median: median(xs), p25: quantile(xs, 0.25), p75: quantile(xs, 0.75) };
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
}
export interface TradesResult {
  trades: Trade[];
  /** 조회 기간 YYYY-MM */
  from: string;
  to: string;
  site: { lat: number; lng: number } | null;
  source: 'public' | 'demo';
  /** 아직 못 가져온 달이 있으면 안내 */
  note: string | null;
  fetchedAt: string;
}

/** 수지표에 같이 저장하는 시세 요약 (보고서·엑셀용) */
export interface MarketSnapshot { at: string; months: number; dong: string; kinds: KindSummary[]; source: 'public' | 'demo' }

/* ───────────── 괴리율 ───────────── */

/** 우리 값이 시세보다 몇 % 높은지 (+면 비쌈·낙관) */
export const gapOf = (ours: number | null, market: number | null) => (ours && market ? ours / market - 1 : null);
export const gapTone = (g: number | null): 'ok' | 'warn' | 'danger' | 'neutral' => (g == null ? 'neutral' : g <= 0 ? 'ok' : g <= 0.1 ? 'warn' : 'danger');
export const gapText = (g: number | null) => (g == null ? '-' : `${g > 0 ? '+' : ''}${(g * 100).toFixed(1)}%`);

/** 매출 표의 구분 → 비교할 실거래 종류 */
export function kindForRow(kind: string): TradeKind | null {
  if (/오피스텔/.test(kind)) return 'officetel';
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
  rows.push({ key: 'land', label: '토지 매입가 (대지 평당)', ours: ourLand, market: land.median, count: land.count, gap: gapOf(ourLand, land.median), note: ourLand ? '' : '지출 탭의 부지매입비를 넣으면 비교합니다' });
  // 매출: 타입별 전용 평당가 (LH 감정가 총액을 직접 넣었으면 전용면적 비율로 나눈다)
  const exclPyTotal = d.rows.reduce((a, x) => a + toPy(x.exclusiveM2) * (Number(x.count) || 0), 0);
  const override = d.revenueOverride != null && d.revenueOverride > 0 ? d.revenueOverride : null;
  for (const row of d.rows) {
    const k = kindForRow(row.kind);
    if (!k || !row.count || !row.exclusiveM2) continue;
    const m = sum(k);
    const perExcl = override && exclPyTotal ? override / exclPyTotal / 10 : rowRevenue(row) / row.count / toPy(row.exclusiveM2) / 10;
    rows.push({
      key: row.id, label: `${row.kind} ${row.type} (전용 평당)`, ours: perExcl || null, market: m.median, count: m.count, gap: gapOf(perExcl || null, m.median),
      note: !perExcl ? '매출 단가를 넣으면 비교합니다' : k === 'commercial' ? '상가 실거래는 건물면적 기준이라 참고용' : override ? '매출 합계(직접 입력)를 전용면적 비율로 나눈 값' : '',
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
  /** 매출 줄별: 주변 실거래 전용평당 중위를 공급평당(천원)으로 바꾼 값 */
  rows: { id: string; perSupplyPy: number; median: number; count: number; kindLabel: string }[];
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
    const kind = kindForRow(r.kind);
    const m = kind ? k(kind) : null;
    if (!m || !r.exclusiveM2 || !r.supplyM2) return [];
    return [{ id: r.id, perSupplyPy: Math.round(m.median! * 10 * (r.exclusiveM2 / r.supplyM2)), median: Math.round(m.median!), count: m.count, kindLabel: kindLabel(kind!) }];
  });
  const lhKind = k('rowhouse') ? 'rowhouse' : k('officetel') ? 'officetel' : null;
  const exclPy = d.rows.reduce((a, r) => a + toPy(r.exclusiveM2) * (Number(r.count) || 0), 0);
  return {
    landOfficial: land?.officialPrice && d.landM2 > 0 ? Math.round(land.officialPrice * d.landM2 / 1000) : null,
    landMarket: lk && landPy > 0 ? { value: Math.round(lk.median! * 10 * landPy), median: Math.round(lk.median!), count: lk.count } : null,
    rows,
    lhTotal: lhKind && exclPy > 0 ? { value: Math.round(k(lhKind)!.median! * 10 * exclPy), median: Math.round(k(lhKind)!.median!), count: k(lhKind)!.count, kindLabel: kindLabel(lhKind) } : null,
  };
}
