import { api } from './client';
import { PRODUCTS, type FeasibilityProject, type FeasibilitySettings, type ProductType } from './feasibility';
import { DEFAULT_RADIUS, TRADE_KINDS, type BuildingInfo, type TradesResult } from './market';
import { computeScale } from './siteScale';
import { fillData, productScale, type StepKey, type StepState } from './feasibilityAuto';

/** 주소 → 새 사업 (저장까지). onStep으로 진행 상황을 알린다. 주소를 못 찾으면 그대로 오류를 던진다 */
export async function analyzeSite(o: {
  query: string; exact: boolean; product: ProductType; settings: FeasibilitySettings | null; me: string;
  onStep(k: StepKey, st: StepState, note?: string): void;
}): Promise<FeasibilityProject> {
  o.onStep('land', 'run');
  const land = await api.feasibility.lookupLand(o.query, o.exact);
  o.onStep('land', 'ok', `${land.zoning || '용도지역 확인 필요'} · ${Math.round(land.landM2).toLocaleString()}㎡`);

  o.onStep('building', 'run');
  let buildings: BuildingInfo[] = [];
  try { buildings = land.pnu ? await api.feasibility.buildings(land.pnu) : []; o.onStep('building', 'ok', buildings.length ? `${buildings.length}동` : '등록된 건물 없음'); }
  catch (e) { o.onStep('building', 'skip', e instanceof Error ? e.message : ''); }

  o.onStep('scale', 'run');
  const scale = productScale(land, o.product);
  const sc = computeScale(scale);
  o.onStep('scale', sc.floorsAbove ? 'ok' : 'skip', sc.floorsAbove ? `지상 ${sc.floorsAbove}층 · ${sc.units}세대` : '용도지역을 몰라 계산 못 함 — 규모 시트에서 직접 넣어 주세요');

  o.onStep('market', 'run');
  let trades: TradesResult | null = null;
  try {
    if (land.lawdCd && land.dong) {
      trades = await api.feasibility.trades({ lawdCd: land.lawdCd, dong: land.dong, addrPrefix: land.addrPrefix ?? '', kinds: TRADE_KINDS.map((k) => k.id), months: 24, radiusM: DEFAULT_RADIUS, lat: land.lat ?? null, lng: land.lng ?? null });
      o.onStep('market', 'ok', `반경 1km · 최근 2년 ${trades.trades.length}건`);
    } else o.onStep('market', 'skip', '동 정보가 없어 건너뜀');
  } catch (e) { o.onStep('market', 'skip', e instanceof Error ? e.message : ''); }

  o.onStep('proforma', 'run');
  const data = fillData({ product: o.product, settings: o.settings, land, scale, buildings, trades });
  const label = PRODUCTS.find((x) => x.id === o.product)?.label ?? '';
  const short = land.address.replace(/\s*\(예시\)$/, '').split(/\s+/).slice(-2).join(' ');
  const saved = await api.feasibility.save({ id: '', name: `${short} ${label}`, status: 'review', memo: '', data, versions: [], createdBy: o.me, createdAt: '', updatedAt: '' });
  o.onStep('proforma', 'ok');
  return saved;
}
