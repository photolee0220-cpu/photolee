import {
  STD_GROUPS, fid, isLhProduct, priceModeFor, productOf, rowIsRetail, stdDefault, stdItemsFor, supplyOf, vatDefault,
  type FeasibilityData, type FeasibilitySettings, type ProductType, type RevenueRow,
} from './feasibility';
import { applyMarketPrices } from './market';
import { USE_LABEL, computeScale } from './siteScale';

/**
 * 사업수지 유형 탭 바꾸기 (LH 연동형 · LH 감정평가형 · 일반 분양 · 상가 · 교회)
 *  · 지출 항목·토지가·공사비는 그대로 같이 쓴다 (유형에 없는 표준 항목은 0으로 계산)
 *  · 매출 표는 유형별로 따로 둔다. 처음 여는 유형은 규모 검토의 세대수·면적으로 채우고, 단가는 주변 시세로 넣는다
 */

const r1 = (v: number) => Math.round(v * 10) / 10;
const cleanKind = (k: string) => k.replace(/\s*\(LH 매입\)\s*$/, '');

/** 규모 검토의 주거 한 줄 (세대수·평균 전용) */
function housingFromScale(d: FeasibilityData, to: ProductType): RevenueRow | null {
  const sIn = d.site?.scale;
  if (!sIn) return null;
  const sc = computeScale(sIn);
  if (!(sc.units > 0)) return null;
  return { id: fid('rv'), kind: USE_LABEL[sIn.use], type: `${sIn.unitM2}㎡`, exclusiveM2: sIn.unitM2, supplyM2: supplyOf(sIn.unitM2, sIn.efficiency), count: sc.units, priceMode: priceModeFor(to), price: 0, src: 'need' };
}

/** 처음 여는 유형의 매출 표 */
export function rowsFor(d: FeasibilityData, to: ProductType): RevenueRow[] {
  if (to === 'church') return [{ id: fid('rv'), kind: '교회', type: '건축', exclusiveM2: 0, supplyM2: 0, count: 1, priceMode: 'unit', price: 0, src: 'need' }];
  const retail = d.rows.filter(rowIsRetail).map((r) => ({ ...structuredClone(r), id: fid('rv'), priceMode: 'pyeong' as const, src: r.src === 'input' ? r.src : 'need' as const, price: r.src === 'input' ? r.price : 0 }));
  if (to === 'shop') {
    if (retail.length) return retail;
    // 근생 면적이 없으면 규모 검토의 지상 층마다 한 줄 (층별 분양가를 넣게)
    const sIn = d.site?.scale;
    const floors = sIn ? computeScale(sIn).floors.filter((f) => f.level > 0 && f.counted).slice(0, 15) : [];
    if (floors.length) return floors.map((f) => ({ id: fid('rv'), kind: '상가', type: `${f.level}층`, exclusiveM2: r1(f.areaM2 * 0.8), supplyM2: r1(f.areaM2), count: 1, priceMode: 'pyeong' as const, price: 0, src: 'need' as const }));
    return [{ id: fid('rv'), kind: '상가', type: '1층', exclusiveM2: 0, supplyM2: 0, count: 1, priceMode: 'pyeong', price: 0, src: 'need' }];
  }
  let housing: RevenueRow[] = d.rows.filter((r) => !rowIsRetail(r) && Number(r.count) > 0 && !/교회/.test(r.kind)).map((r) => ({
    ...structuredClone(r), id: fid('rv'), kind: cleanKind(r.kind), priceMode: priceModeFor(to), price: 0, src: 'need' as const,
  }));
  if (!housing.length) { const h = housingFromScale(d, to); housing = h ? [h] : []; }
  return [...housing, ...retail];
}

/** 유형에 필요한 표준 지출 항목이 없으면 기본값으로 더한다 (있는 항목·사람이 넣은 값은 그대로) */
export function ensureStdItems(d: FeasibilityData, to: ProductType, s?: FeasibilitySettings | null) {
  const have = new Set(d.groups.flatMap((g) => g.items).map((i) => i.key).filter(Boolean));
  for (const it of stdItemsFor(to)) {
    if (have.has(it.key)) continue;
    const gName = STD_GROUPS.find((g) => g.key === it.group)!.name;
    let g = d.groups.find((x) => x.name === gName);
    if (!g) { g = { id: fid('cg'), name: gName, items: [] }; d.groups.push(g); }
    const def = stdDefault(it, to, s);
    g.items.push({ id: fid('ci'), key: it.key, name: it.name, basis: it.basis, value: def.value, on: def.on, src: 'default', note: it.note, ...(it.extra ?? {}) });
  }
}

/** 사업수지 유형 바꾸기 */
export function switchProduct(d: FeasibilityData, to: ProductType, s?: FeasibilitySettings | null) {
  const from = productOf(d);
  if (from === to) return;
  // 예전 분양 자료(오피스텔·도시형·상가 분양)는 '일반 분양'과 같은 표를 그대로 쓴다
  const saleLike = (p: ProductType) => p === 'sale' || p === 'officetel' || p === 'dosi' || p === 'retail';
  if (saleLike(from) && to === 'sale') { d.product = 'sale'; return; }
  d.revenueBy = { ...(d.revenueBy ?? {}), [from]: { rows: structuredClone(d.rows), revenueOverride: d.revenueOverride } };
  const saved = d.revenueBy[to];
  if (saved?.rows.length) { d.rows = structuredClone(saved.rows); d.revenueOverride = saved.revenueOverride; }
  else { d.rows = rowsFor(d, to); d.revenueOverride = null; }
  d.product = to;
  d.mode = isLhProduct(to) ? 'lh' : 'sale';
  d.vatOn = vatDefault(to);
  if (to === 'lh' && d.lhAuto == null) { d.lhAuto = true; d.lhLandAppraisal = d.lhLandAppraisal ?? null; }
  ensureStdItems(d, to, s);
  if (d.market) applyMarketPrices(d);
}
