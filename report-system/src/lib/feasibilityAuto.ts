import { blankData, fid, priceModeFor, supplyOf, toPy, type FeasibilityData, type FeasibilitySettings, type ProductType, type RevenueRow } from './feasibility';
import { TRADE_KINDS, applyMarketPrices, summarize, type BuildingInfo, type MarketSnapshot, type TradesResult } from './market';
import { USE_LABEL, computeScale, defaultScale, type BuildingUse, type FirstFloor, type LandInfo, type ScaleInput } from './siteScale';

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
  lh_appr: { use: 'dosi', firstFloor: 'piloti', unitM2: 30, efficiency: 65 },
  shop: { use: 'retail', firstFloor: 'retail', unitM2: 50, efficiency: 80 },
  church: { use: 'retail', firstFloor: 'retail', unitM2: 50, efficiency: 80 },
  sale: { use: 'dosi', firstFloor: 'piloti', unitM2: 27, efficiency: 65 },
  officetel: { use: 'officetel', firstFloor: 'retail', unitM2: 27, efficiency: 55 },
  dosi: { use: 'dosi', firstFloor: 'piloti', unitM2: 27, efficiency: 65 },
  retail: { use: 'retail', firstFloor: 'retail', unitM2: 50, efficiency: 80 },
};
export const productScale = (land: LandInfo | null, product: ProductType): ScaleInput => ({ ...defaultScale(land ?? undefined), ...PRODUCT_SCALE[product] });

const r1 = (v: number) => Math.round(v * 10) / 10;

/** 토지 정보·규모·시세로 수지표 자료를 만든다 (데모·실제 같이 씀) */
export function fillData(o: {
  product: ProductType; settings: FeasibilitySettings | null; land: LandInfo | null; scale: ScaleInput;
  buildings: BuildingInfo[]; trades: TradesResult | null; months?: number;
}): FeasibilityData {
  const d = blankData(null, o.product, o.settings);
  const sc = computeScale(o.scale);
  const s = o.scale;
  if (o.land) d.address = o.land.address;
  d.zoning = s.zoning; d.landM2 = s.landM2; d.donationM2 = s.lossM2;
  d.coverage = r1(sc.appliedCov); d.far = r1(sc.appliedFar); d.buildingM2 = r1(sc.buildingM2);
  d.aboveM2 = r1(sc.aboveM2); d.belowM2 = r1(sc.belowM2);
  d.scale = `지하${s.basements} / 지상${sc.floorsAbove}`; d.parking = sc.parkingNeed;
  d.retailM2 = r1(sc.retailM2);
  d.site = { land: o.land, scale: s };

  // 시세 요약
  const kinds = o.trades ? TRADE_KINDS.map((k) => summarize(o.trades!.trades, k.id, k.id === 'land' ? s.zoning : undefined)) : [];
  if (o.trades) d.market = { at: o.trades.fetchedAt, months: o.months ?? 12, dong: o.land?.dong ?? '', kinds, source: o.trades.source, radiusM: o.trades.radiusM ?? 0, dongs: o.trades.dongs } satisfies MarketSnapshot;

  // 매출 표: 규모 검토의 세대수·면적만 채운다. 분양가·감정가는 사람이 넣는다 (주변 실거래는 참고값으로 화면에 보여 줌)
  const supply = supplyOf(s.unitM2, s.efficiency);
  const rows: RevenueRow[] = [];
  if (sc.units > 0) rows.push({ id: fid('rv'), kind: USE_LABEL[s.use], type: `${s.unitM2}㎡`, exclusiveM2: s.unitM2, supplyM2: supply, count: sc.units, priceMode: priceModeFor(o.product), price: 0, src: o.product === 'lh' ? 'scale' : 'need' });
  if (sc.retailM2 > 0) rows.push({ id: fid('rv'), kind: '근린생활시설', type: '상가', exclusiveM2: r1(sc.retailM2 * 0.8), supplyM2: r1(sc.retailM2), count: 1, priceMode: 'pyeong', price: 0, src: 'need' });
  if (rows.length) d.rows = rows;
  // 분양가: 주변 시세 신축 평균으로 자동 (담당자가 고치면 그 값을 쓴다)
  if (d.market) applyMarketPrices(d);


  // 지출: 토지 매입가는 사람이 넣는다 (공시지가·주변 토지 거래는 참고값으로 화면에 보여 줌)
  const landItem = d.groups.flatMap((g) => g.items).find((i) => i.isLand);
  if (landItem) { landItem.value = 0; landItem.src = 'need'; d.landSrc = 'need'; }
  // 지목이 대지가 아니면 전용 부담금 (법정 공식이 있는 것만 계산)
  const jimok = o.land?.jimok ?? '';
  const landGroup = d.groups.find((g) => g.items.some((i) => i.isLand));
  if (landGroup && /^(전|답|과수원)$/.test(jimok) && o.land?.officialPrice && s.landM2 > 0) {
    const perM2 = Math.min(o.land.officialPrice * 0.3, 50_000);
    landGroup.items.push({ id: fid('ci'), key: 'farmland', name: '농지보전부담금', basis: 'amount', value: Math.round(perM2 * s.landM2 / 1000), src: 'scale', on: true,
      note: `농지법: 개별공시지가 ${o.land.officialPrice.toLocaleString()}원 × 30% (㎡당 5만원 상한) = ㎡당 ${Math.round(perM2).toLocaleString()}원 × ${s.landM2}㎡. 감면 대상인지 확인` });
  } else if (landGroup && jimok === '임야') {
    landGroup.items.push({ id: fid('ci'), key: 'forest', name: '대체산림자원조성비', basis: 'amount', value: 0, src: 'need', on: true,
      note: '산지관리법: (산림청 고시 ㎡당 단가 + 개별공시지가의 1%) × 전용 면적. 올해 고시 단가를 확인해 넣어 주세요' });
  } else if (landGroup && jimok && !/^대$/.test(jimok)) {
    landGroup.items.push({ id: fid('ci'), key: 'conversion', name: `${jimok} → 대지 전환 비용`, basis: 'amount', value: 0, src: 'need', on: true, note: `지목이 '${jimok}'입니다. 개발행위·전용 부담금이 있는지 확인해 넣어 주세요` });
  }
  const total = o.buildings.reduce((a, b) => a + b.totalM2, 0);
  const demolish = d.groups.flatMap((g) => g.items).find((i) => i.key === 'demolish');
  if (demolish && total > 0) { demolish.qty = r1(toPy(total)); demolish.src = 'scale'; demolish.note = `건축물대장 연면적 ${r1(total)}㎡ × 평당 단가`; }
  return d;
}

