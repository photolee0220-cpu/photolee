import { api } from './client';
import { DEFAULT_PRODUCT, productLabel, type FeasibilityProject, type FeasibilitySettings } from './feasibility';
import { DEFAULT_MONTHS_MARKET, DEFAULT_RADIUS, TRADE_KINDS, type BuildingInfo, type TradesResult } from './market';
import { computeScale, mergeParcels, type LandInfo } from './siteScale';
import { fillData, productScale, type StepKey, type StepState } from './feasibilityAuto';

/** 여러 필지의 건축물대장을 모은다 (필지마다 따로 조회) */
export async function buildingsOf(land: LandInfo): Promise<BuildingInfo[]> {
  const pnus = land.parcels?.length ? land.parcels.map((p) => p.pnu).filter((x): x is string => !!x) : land.pnu ? [land.pnu] : [];
  const lists = await Promise.all(pnus.map((p) => api.feasibility.buildings(p).catch(() => [] as BuildingInfo[])));
  return lists.flat();
}

/** 주소(여러 필지면 여러 개) → 새 사업 (저장까지). onStep으로 진행 상황을 알린다. 첫 주소를 못 찾으면 그대로 오류를 던진다 */
export async function analyzeSite(o: {
  query: string; extra?: string[]; exact: boolean; settings: FeasibilitySettings | null; me: string;
  onStep(k: StepKey, st: StepState, note?: string): void;
}): Promise<FeasibilityProject> {
  const product = DEFAULT_PRODUCT;
  o.onStep('land', 'run');
  const main = await api.feasibility.lookupLand(o.query, o.exact);
  const others: LandInfo[] = [];
  for (const [i, q] of (o.extra ?? []).filter((x) => x.trim()).entries()) {
    // 같은 동이면 번지만 넣어도 된다 (예: 85, 85-1, 산 12)
    const full = /^\s*(산\s*)?\d+(-\d+)?\s*$/.test(q) && main.addrPrefix ? `${main.addrPrefix} ${q.trim()}` : q;
    try { others.push(await api.feasibility.lookupLand(full, false)); }
    catch (e) {
      const c = (e as { candidates?: string[] }).candidates;
      throw new Error(`추가 필지 ${i + 1}번 (${q})을 찾지 못했습니다${c?.length ? ` — 후보: ${c.slice(0, 3).join(', ')}` : ''}. 시·구까지 넣어 주세요.`);
    }
  }
  const land = mergeParcels([main, ...others]);
  o.onStep('land', 'ok', `${land.zoning || '용도지역 확인 필요'} · ${Math.round(land.landM2).toLocaleString()}㎡${land.parcels?.length ? ` (${land.parcels.length}필지 합계)` : ''}`);

  o.onStep('building', 'run');
  let buildings: BuildingInfo[] = [];
  try { buildings = await buildingsOf(land); o.onStep('building', 'ok', buildings.length ? `${buildings.length}동 · 연면적 합계 ${Math.round(buildings.reduce((a, b) => a + b.totalM2, 0)).toLocaleString()}㎡` : '등록된 건물 없음'); }
  catch (e) { o.onStep('building', 'skip', e instanceof Error ? e.message : ''); }

  o.onStep('scale', 'run');
  const scale = productScale(land, product);
  const sc = computeScale(scale);
  o.onStep('scale', sc.floorsAbove ? 'ok' : 'skip', sc.floorsAbove ? `지상 ${sc.floorsAbove}층 · ${sc.units}세대` : '용도지역을 몰라 계산 못 함 — 규모 시트에서 직접 넣어 주세요');

  o.onStep('market', 'run');
  let trades: TradesResult | null = null;
  try {
    if (land.lawdCd && land.dong) {
      trades = await api.feasibility.trades({ lawdCd: land.lawdCd, dong: land.dong, addrPrefix: land.addrPrefix ?? '', kinds: TRADE_KINDS.map((k) => k.id), months: DEFAULT_MONTHS_MARKET, radiusM: DEFAULT_RADIUS, lat: land.lat ?? null, lng: land.lng ?? null });
      o.onStep('market', 'ok', `반경 1km · 최근 1년 ${trades.trades.length}건`);
    } else o.onStep('market', 'skip', '동 정보가 없어 건너뜀');
  } catch (e) { o.onStep('market', 'skip', e instanceof Error ? e.message : ''); }

  o.onStep('proforma', 'run');
  const data = fillData({ product, settings: o.settings, land, scale, buildings, trades, months: DEFAULT_MONTHS_MARKET });
  const short = main.address.replace(/\s*\(예시\)$/, '').split(/\s+/).slice(-2).join(' ') + (others.length ? ` 외 ${land.parcels!.length - 1}필지` : '');
  const saved = await api.feasibility.save({ id: '', name: `${short} ${productLabel(product)}`, status: 'review', memo: '', data, versions: [], createdBy: o.me, createdAt: '', updatedAt: '' });
  o.onStep('proforma', 'ok');
  return saved;
}
