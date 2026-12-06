import { blankData, fid, toPy, type FeasibilityData, type FeasibilitySettings, type ProductType, type RevenueRow } from './feasibility';
import { TRADE_KINDS, summarize, type BuildingInfo, type MarketSnapshot, type TradesResult } from './market';
import { computeScale, defaultScale, type BuildingUse, type FirstFloor, type LandInfo, type ScaleInput } from './siteScale';

/**
 * 짓다처럼: 주소 + 상품만 고르면 → 토지 정보 → 규모 → 주변 시세 → 수지표를 한 번에 채운다
 *  · 채운 값마다 출처(규모 검토·주변 시세·추정)를 남겨, 담당자가 실제 값으로 고치게 한다
 *  · 중간에 하나가 안 돼도(시세 없음 등) 나머지는 채우고 '확인 필요'로 남긴다
 */

export type StepKey = 'land' | 'building' | 'scale' | 'market' | 'proforma';
export const STEPS: { key: StepKey; label: string }[] = [
  { key: 'land', label: '토지 정보 (용도지역·면적·공시지가)' },
  { key: 'building', label: '지금 있는 건물 (건축물대장)' },
  { key: 'scale', label: '지을 수 있는 규모 (건폐율·용적률)' },
  { key: 'market', label: '주변 실거래 시세' },
  { key: 'proforma', label: '사업수지표 채우기' },
];
export type StepState = 'wait' | 'run' | 'ok' | 'skip';

/** 상품별 규모 검토 가정 */
const PRODUCT_SCALE: Record<ProductType, { use: BuildingUse; firstFloor: FirstFloor; unitM2: number; efficiency: number }> = {
  lh: { use: 'dosi', firstFloor: 'piloti', unitM2: 30, efficiency: 65 },
  officetel: { use: 'officetel', firstFloor: 'retail', unitM2: 27, efficiency: 55 },
  dosi: { use: 'dosi', firstFloor: 'piloti', unitM2: 27, efficiency: 65 },
  retail: { use: 'retail', firstFloor: 'retail', unitM2: 50, efficiency: 80 },
};
export const productScale = (land: LandInfo | null, product: ProductType): ScaleInput => ({ ...defaultScale(land ?? undefined), ...PRODUCT_SCALE[product] });

const r1 = (v: number) => Math.round(v * 10) / 10;

/** 토지 정보·규모·시세로 수지표 자료를 만든다 (데모·실제 같이 씀) */
export function fillData(o: {
  product: ProductType; settings: FeasibilitySettings | null; land: LandInfo | null; scale: ScaleInput;
  buildings: BuildingInfo[]; trades: TradesResult | null;
}): FeasibilityData {
  const d = blankData(null, o.product, o.settings);
  const sc = computeScale(o.scale);
  const s = o.scale;
  if (o.land) d.address = o.land.address;
  d.zoning = s.zoning; d.landM2 = s.landM2; d.donationM2 = s.lossM2;
  d.coverage = r1(sc.appliedCov); d.far = r1(sc.appliedFar); d.buildingM2 = r1(sc.buildingM2);
  d.aboveM2 = r1(sc.aboveM2); d.belowM2 = r1(sc.belowM2);
  d.scale = `지하${s.basements} / 지상${sc.floorsAbove}`; d.parking = sc.parkingNeed;
  d.site = { land: o.land, scale: s };

  // 시세 요약
  const kinds = o.trades ? TRADE_KINDS.map((k) => summarize(o.trades!.trades, k.id)) : [];
  const med = (k: string) => kinds.find((x) => x.kind === k)?.median ?? null;
  if (o.trades) d.market = { at: o.trades.fetchedAt, months: 24, dong: o.land?.dong ?? '', kinds, source: o.trades.source } satisfies MarketSnapshot;

  // 매출 표: 규모 검토의 세대수·면적 → 단가는 주변 시세 (전용평당 만원 → 공급평당 천원)
  const supply = s.efficiency > 0 ? r1(s.unitM2 / (s.efficiency / 100)) : s.unitM2;
  const rows: RevenueRow[] = [];
  const resKind = o.product === 'officetel' ? 'officetel' : 'rowhouse';
  const resLabel = o.product === 'officetel' ? '오피스텔' : o.product === 'lh' ? '도시형생활주택 (LH 매입)' : '도시형생활주택';
  if (sc.units > 0) {
    const m = med(resKind);
    const perSupplyPy = m != null ? Math.round(m * 10 * (s.unitM2 / supply)) : 0;
    rows.push({ id: fid('rv'), kind: resLabel, type: `${s.unitM2}㎡`, exclusiveM2: s.unitM2, supplyM2: supply, count: sc.units, priceMode: 'pyeong', price: o.product === 'lh' ? 0 : perSupplyPy, src: m != null && o.product !== 'lh' ? 'market' : 'default' });
  }
  if (sc.retailM2 > 0) {
    const m = med('commercial');
    rows.push({ id: fid('rv'), kind: '근린생활시설', type: '상가', exclusiveM2: r1(sc.retailM2 * 0.8), supplyM2: r1(sc.retailM2), count: 1, priceMode: 'pyeong', price: m != null ? Math.round(m * 10) : 0, src: m != null ? 'market' : 'default' });
  }
  if (rows.length) d.rows = rows;
  // LH: 매출 = 예상 감정가. 주변 연립·다세대 시세의 90%로 추정 (감정평가는 보통 시세보다 낮게 나온다고 보고)
  if (o.product === 'lh') {
    const m = med('rowhouse') ?? med('officetel');
    const exclPy = rows.reduce((a, r) => a + toPy(r.exclusiveM2) * r.count, 0);
    if (m != null && exclPy > 0) { d.revenueOverride = Math.round(m * 10 * exclPy * 0.9); d.overrideSrc = 'est'; }
  }

  // 지출: 토지비 (주변 토지 시세 → 없으면 공시지가 × 1.3), 철거 면적 (건축물대장)
  const landItem = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  const landMed = med('land');
  if (landItem) {
    if (landMed != null && s.landM2 > 0) { landItem.value = Math.round(landMed * 10 * toPy(s.landM2)); landItem.src = 'market'; d.landSrc = 'market'; }
    else if (o.land?.officialPrice && s.landM2 > 0) { landItem.value = Math.round(o.land.officialPrice * s.landM2 / 1000 * 1.3); landItem.src = 'est'; d.landSrc = 'est'; landItem.note = '공시지가 × 1.3으로 추정한 값입니다. 실제 매입 예정가로 고쳐 주세요'; }
  }
  const total = o.buildings.reduce((a, b) => a + b.totalM2, 0);
  const demolish = d.groups.flatMap((g) => g.items).find((i) => i.key === 'demolish');
  if (demolish && total > 0) { demolish.qty = r1(toPy(total)); demolish.src = 'scale'; demolish.note = `건축물대장 연면적 ${r1(total)}㎡ × 평당 단가`; }
  return d;
}

