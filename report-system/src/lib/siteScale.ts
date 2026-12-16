import { ordinanceLimit } from './ordinance';
import { ruleActive, ruleBasis, ruleParams, rp } from './lawRules';
/**
 * 사업성 검토 2단계: 주소 → 토지 정보 → 개략 규모 검토 (짓다·플렉시티 같은 '사전 규모 검토'의 간단판)
 *  · 계산은 정해진 공식만 (AI 없음). 모든 값에 '어디서 나온 값인지'(출처)를 붙인다
 *  · 모르는 값은 채우지 않고 '확인 필요'로 남긴다. 건축사 검토를 대신하지 않는다
 */

export type Region = 'seoul' | 'gyeonggi' | 'incheon' | 'other';
export const REGION_LABEL: Record<Region, string> = { seoul: '서울', gyeonggi: '경기', incheon: '인천', other: '기타' };
export const regionOf = (address: string): Region => (/^\s*서울/.test(address) ? 'seoul' : /^\s*경기/.test(address) ? 'gyeonggi' : /^\s*인천/.test(address) ? 'incheon' : 'other');

/** 값의 출처 */
export type Source = 'public' | 'ordinance' | 'law' | 'assume' | 'input' | 'calc' | 'check';
export const SOURCE_LABEL: Record<Source, string> = {
  public: '공공데이터', ordinance: '조례', law: '법령', assume: '가정', input: '직접 입력', calc: '계산', check: '확인 필요',
};

/** 토지 정보 (공공데이터 또는 직접 입력) */
export interface LandInfo {
  address: string;
  pnu: string | null;
  /** 지목 (대·전·답 …) */
  jimok: string;
  zoning: string;
  landM2: number;
  /** 개별공시지가 원/㎡ */
  officialPrice: number | null;
  priceYear: string | null;
  roadSide: string | null;
  shape: string | null;
  /** 토지이용계획 (지구단위계획구역, 정비구역 등) */
  plans: string[];
  source: 'public' | 'demo';
  fetchedAt: string;
  /** 실거래가 조회용: 시군구 코드(PNU 앞 5자리)·법정동 이름·주소 앞부분 */
  lawdCd?: string | null;
  dong?: string | null;
  addrPrefix?: string | null;
  /** 위치 (지도) */
  lat?: number | null;
  lng?: number | null;
  /** 연속지적도 경계 [위도, 경도] (참고용 도면) */
  outline?: [number, number][] | null;
  /** 경계에서 계산한 남북 깊이 · 동서 폭(면적 ÷ 깊이) */
  dims?: { widthEW: number; depthNS: number; areaM2: number } | null;
  /** 여러 필지를 함께 검토할 때 필지별 정보 (첫 필지가 대표). 면적은 합계, 공시지가는 면적 가중 평균 */
  parcels?: Parcel[] | null;
  /** 함께 검토하는 다른 필지의 경계 (지도) */
  outlines?: [number, number][][] | null;
}

export interface Parcel { address: string; pnu: string | null; jimok: string; zoning: string; landM2: number; officialPrice: number | null }
const parcelOf = (l: LandInfo): Parcel => ({ address: l.address, pnu: l.pnu, jimok: l.jimok, zoning: l.zoning, landM2: l.landM2, officialPrice: l.officialPrice });

/**
 * 붙어 있는 여러 필지를 한 사업지로 합친다
 *  · 면적 합계 · 공시지가는 면적 가중 평균 · 토지이용계획은 합집합
 *  · 대지 치수(정북 일조용)는 필지 배치를 알 수 없어 비운다 (규모 검토에서 직접 넣음)
 */
export function mergeParcels(list: LandInfo[]): LandInfo {
  if (list.length <= 1) return list[0];
  const [main] = list;
  const parcels = list.flatMap((l) => (l.parcels?.length ? l.parcels : [parcelOf(l)]));
  const area = parcels.reduce((a, p) => a + (Number(p.landM2) || 0), 0);
  const priced = parcels.filter((p) => p.officialPrice != null && p.landM2 > 0);
  const pricedArea = priced.reduce((a, p) => a + p.landM2, 0);
  const official = pricedArea > 0 ? Math.round(priced.reduce((a, p) => a + p.officialPrice! * p.landM2, 0) / pricedArea) : null;
  const zones = [...new Set(parcels.map((p) => p.zoning).filter(Boolean))];
  const jimoks = [...new Set(parcels.map((p) => p.jimok).filter(Boolean))];
  const plans = [...new Set(list.flatMap((l) => l.plans))];
  if (zones.length > 1) plans.unshift(`필지별 용도지역이 다름: ${zones.join(' · ')}`);
  if (jimoks.length > 1) plans.unshift(`필지별 지목이 다름: ${jimoks.join(' · ')}`);
  return {
    ...main,
    address: `${main.address} 외 ${parcels.length - 1}필지`,
    landM2: Math.round(area * 100) / 100,
    officialPrice: official,
    plans,
    dims: null,
    parcels,
    outlines: [...(main.outlines ?? []), ...list.slice(1).flatMap((l) => [...(l.outline ? [l.outline] : []), ...(l.outlines ?? [])])],
  };
}

/* ───────────── 용도지역별 건폐율·용적률 ───────────── */

interface Zone { name: string; lawCov: number; lawFar: number; seoulCov: number; seoulFar: number; residential: boolean }
/** 법정 상한: 국토계획법 시행령 §84(건폐율)·§85(용적률) / 서울: 서울특별시 도시계획 조례 §44(건폐율)·§48(용적률) */
export const ZONES: Zone[] = [
  { name: '제1종전용주거지역', lawCov: 50, lawFar: 100, seoulCov: 50, seoulFar: 100, residential: true },
  { name: '제2종전용주거지역', lawCov: 50, lawFar: 150, seoulCov: 40, seoulFar: 120, residential: true },
  { name: '제1종일반주거지역', lawCov: 60, lawFar: 200, seoulCov: 60, seoulFar: 150, residential: true },
  { name: '제2종일반주거지역', lawCov: 60, lawFar: 250, seoulCov: 60, seoulFar: 200, residential: true },
  { name: '제3종일반주거지역', lawCov: 50, lawFar: 300, seoulCov: 50, seoulFar: 250, residential: true },
  { name: '준주거지역', lawCov: 70, lawFar: 500, seoulCov: 60, seoulFar: 400, residential: false },
  { name: '중심상업지역', lawCov: 90, lawFar: 1500, seoulCov: 60, seoulFar: 1000, residential: false },
  { name: '일반상업지역', lawCov: 80, lawFar: 1300, seoulCov: 60, seoulFar: 800, residential: false },
  { name: '근린상업지역', lawCov: 70, lawFar: 900, seoulCov: 60, seoulFar: 600, residential: false },
  { name: '유통상업지역', lawCov: 80, lawFar: 1100, seoulCov: 60, seoulFar: 600, residential: false },
  { name: '준공업지역', lawCov: 70, lawFar: 400, seoulCov: 60, seoulFar: 400, residential: false },
  { name: '일반공업지역', lawCov: 70, lawFar: 350, seoulCov: 60, seoulFar: 200, residential: false },
  { name: '전용공업지역', lawCov: 70, lawFar: 300, seoulCov: 60, seoulFar: 200, residential: false },
  { name: '자연녹지지역', lawCov: 20, lawFar: 100, seoulCov: 20, seoulFar: 50, residential: false },
  { name: '생산녹지지역', lawCov: 20, lawFar: 100, seoulCov: 20, seoulFar: 50, residential: false },
  { name: '보전녹지지역', lawCov: 20, lawFar: 80, seoulCov: 20, seoulFar: 50, residential: false },
  { name: '계획관리지역', lawCov: 40, lawFar: 100, seoulCov: 40, seoulFar: 100, residential: false },
  { name: '생산관리지역', lawCov: 20, lawFar: 80, seoulCov: 20, seoulFar: 80, residential: false },
  { name: '보전관리지역', lawCov: 20, lawFar: 80, seoulCov: 20, seoulFar: 80, residential: false },
];
const norm = (s: string) => s.replace(/\s/g, '');
export const zoneOf = (zoning: string) => ZONES.find((z) => norm(zoning).includes(norm(z.name))) ?? null;

/** 지역 기준 한도와 근거: 시·군 조례(시군구 코드로 찾음) → 없으면 법정 상한 + 확인 필요 */
export interface ZoneLimit { cov: number; far: number; source: Source; rule: string; note?: string; city?: string; temp?: { baseFar: number; until: string; rule: string } }
export function zoneLimit(zoning: string, region: Region, lawdCd?: string | null, tempFar = true): ZoneLimit | null {
  const z = zoneOf(zoning);
  if (!z) return null;
  const ord = ordinanceLimit(lawdCd, z.name);
  const base: ZoneLimit = ord ? { cov: ord.cov, far: ord.far, source: 'ordinance', rule: ord.rule, note: ord.note, city: ord.city }
    : region === 'seoul' ? { cov: z.seoulCov, far: z.seoulFar, source: 'ordinance', rule: '서울특별시 도시계획 조례 제44조(건폐율)·제48조(용적률)', city: '서울특별시' }
      : { cov: z.lawCov, far: z.lawFar, source: 'check', rule: '국토계획법 시행령 제84조·제85조 법정 상한 — 이 지역 조례 값을 찾지 못함 (확인 필요)' };
  // 서울 2·3종일반주거 한시 완화 (2028-05-18까지 허가·신고분)
  const seoul = region === 'seoul' || base.city === '서울특별시';
  const key = z.name === '제2종일반주거지역' ? 'far2' : z.name === '제3종일반주거지역' ? 'far3' : null;
  if (tempFar && seoul && key && ruleActive('seoul_far_temp')) {
    const far = rp('seoul_far_temp', key);
    if (far > base.far) return { ...base, far, temp: { baseFar: base.far, until: '2028-05-18', rule: ruleBasis('seoul_far_temp') } };
  }
  return base;
}

/* ───────────── 규모 검토 입력 ───────────── */

export type BuildingUse = 'dosi' | 'officetel' | 'apartment' | 'multi' | 'retail';
export const USE_LABEL: Record<BuildingUse, string> = { dosi: '도시형생활주택', officetel: '오피스텔', apartment: '아파트', multi: '다세대·연립', retail: '근린생활시설' };
/** 주거(세대) 용도인지 */
export const isHousing = (u: BuildingUse) => u !== 'retail';
export type FirstFloor = 'piloti' | 'retail' | 'residential';
export const FIRST_FLOOR_LABEL: Record<FirstFloor, string> = { piloti: '필로티 주차', retail: '근린생활시설', residential: '주거' };

export interface ScaleInput {
  region: Region;
  /** 시군구 코드 (조례 찾기) */
  lawdCd?: string | null;
  zoning: string;
  landM2: number;
  /** 도로 후퇴·기부채납으로 빠지는 면적 */
  lossM2: number;
  /** 적용할 건폐율·용적률 (비우면 지역 기준 한도) */
  coverage: number | null;
  far: number | null;
  use: BuildingUse;
  firstFloor: FirstFloor;
  /** 1층 층고 · 기준층 층고 (m) */
  firstHeight: number;
  floorHeight: number;
  /** 세대 평균 전용면적 (㎡) · 전용률 (%) */
  unitM2: number;
  efficiency: number;
  /** 지상 층수 직접 선택 (비우면 지을 수 있는 최대) · 층수 제한(지구단위계획 등) · 높이 제한(m) */
  floorsWanted?: number | null;
  floorLimit?: number | null;
  heightLimit?: number | null;
  /** 지하 층수 · 지하 한 층 면적 비율(대지 대비 %) */
  basements: number;
  basementRatio: number;
  /** 주차를 법정 기준으로 자동 계산 (false면 아래 두 값을 직접 씀). 없으면 자동 */
  parkingAuto?: boolean;
  /** (직접 입력일 때) 세대당 주차 대수 · 근생 몇 ㎡당 1대 */
  parkingPerUnit: number;
  retailPerCar: number;
  /** 서울 2·3종일반주거 한시 용적률 완화 적용 (없으면 적용) */
  tempFar?: boolean;
  /** 정북 일조 사선 (전용·일반주거지역) — 대지 치수(m)가 있어야 반영 */
  sunlight: boolean;
  depthNS: number;
  widthEW: number;
  /** 남쪽(도로 쪽) 이격 · 동서 이격 합계 (m) */
  southGap: number;
  sideGap: number;
}

/** 토지 정보의 용도지역 (칸이 비어 있으면 토지이용계획 목록에서 찾는다) */
export function zoningOfLand(land?: Partial<LandInfo> | null): string {
  if (land?.zoning && zoneOf(land.zoning)) return zoneOf(land.zoning)!.name;
  for (const p of land?.plans ?? []) { const z = zoneOf(p); if (z) return z.name; }
  return land?.zoning ?? '';
}

export function defaultScale(land?: Partial<LandInfo>): ScaleInput {
  const zoning = zoningOfLand(land);
  const z = zoneOf(zoning);
  return {
    region: regionOf(land?.address ?? ''), lawdCd: land?.lawdCd ?? null, zoning, landM2: land?.landM2 ?? 0, lossM2: 0, coverage: null, far: null,
    use: 'dosi', firstFloor: 'piloti', firstHeight: 4.0, floorHeight: 3.0, unitM2: 27, efficiency: 65,
    basements: 1, basementRatio: 70, parkingPerUnit: 0.6, retailPerCar: 134,
    sunlight: !!z?.residential, depthNS: land?.dims?.depthNS ?? 0, widthEW: land?.dims?.widthEW ?? 0, southGap: 1, sideGap: 1,
  };
}

/* ───────────── 계산 ───────────── */

export interface FloorRow {
  label: string;
  level: number;
  use: string;
  /** 바닥면적 ㎡ */
  areaM2: number;
  /** 용적률 산정에 들어가는지 */
  counted: boolean;
  units: number;
  /** 전용면적 합계 (㎡, 전용률 가정) */
  exclM2: number;
  /** 층고 (m) */
  height: number;
  /** 이 층 윗면 높이 (m) */
  top: number;
  /** 정북 이격 거리 (m, 일조 사선 반영 시) */
  northGap: number | null;
}
export interface Check { item: string; value: string; rule: string; source: Source; status: 'ok' | 'warn' | 'note' }
export interface ScaleResult {
  limit: ZoneLimit | null;
  appliedCov: number; appliedFar: number;
  netLandM2: number;
  maxFootprintM2: number;
  /** 실제 쓴 건축면적 (가장 넓은 층) */
  buildingM2: number;
  farGfaM2: number;
  aboveM2: number;
  belowM2: number;
  totalM2: number;
  floorsAbove: number;
  height: number;
  units: number;
  retailM2: number;
  parkingNeed: number;
  parkingSupply: number;
  floors: FloorRow[];
  checks: Check[];
  usedSunlight: boolean;
  /** 계산을 멈춘 이유 */
  stop: string;
  /** 주차 산정 근거 한 줄 */
  parkingRule: string;
  /** 승강기 의무 · 조경 면적(㎡) */
  elevator: boolean;
  landscapeM2: number;
  /** 한 줄 결론 */
  headline: string;
  /** 층수를 직접 고르지 않았을 때 지을 수 있는 최대 지상 층수 */
  maxFloorsAbove: number;
}

const MIN_FLOOR_M2 = 30;
const CAR_M2 = 30; // 자주식 1대 + 통로 개략
const CORE_M2 = 25; // 계단·승강기 개략
const RETAIL_EFF = 0.8; // 근생 전용률 가정

/** 정북 일조: 이 높이에서 정북 인접대지 경계로부터 띄울 거리 (서울은 2026.11.12 개정 조례, 다른 곳은 조례 개정 전 기준) */
export function northGapAt(h: number, region: Region = 'seoul'): number {
  const p = ruleParams('sunlight');
  const gap2 = region === 'seoul' ? p.seoulGap2 : p.otherGap2;
  if (h <= p.h1) return p.gap1;
  if (gap2 > 0 && h <= p.h2) return gap2;
  return h / 2;
}
export const sunlightText = (region: Region) => {
  const p = ruleParams('sunlight');
  const gap2 = region === 'seoul' ? p.seoulGap2 : p.otherGap2;
  return gap2 > 0 ? `높이 ${p.h1}m 이하 ${p.gap1}m · ${p.h1}~${p.h2}m ${gap2}m · ${p.h2}m 초과 높이의 1/2` : `높이 ${p.h1}m 이하 ${p.gap1}m · 넘으면 높이의 1/2 (이 지역 조례 개정 전)`;
};

/** 법정 주차 대수 (주거 세대 + 근생·업무) */
export function legalParking(s: Pick<ScaleInput, 'use' | 'unitM2' | 'region'>, units: number, retailM2: number): { need: number; rule: string } {
  const u = Number(s.unitM2) || 0;
  let res = 0, rule = '';
  if (units > 0) {
    if (s.use === 'dosi') {
      const p = ruleParams('parking_house');
      const per = u < 30 ? p.dosiS : u <= 60 ? p.dosiM : p.dosiL;
      res = units * per; rule = `도시형 전용 ${u}㎡ → 세대당 ${per}대 (주택건설기준 §27①2)`;
    } else if (s.use === 'officetel') {
      const p = ruleParams('parking_officetel');
      const per = u <= 30 ? p.s : u <= 60 ? p.m : p.l;
      res = Math.max(units * u / p.perM2, units * per); rule = `오피스텔 전용 합계 ÷ ${p.perM2}㎡와 호실당 ${per}대 중 큰 값 (서울 주차장 조례 별표2)`;
    } else {
      const p = ruleParams('parking_house');
      const div = s.region === 'seoul' ? p.aptSeoul : s.region === 'other' ? p.aptOther : p.aptMetro;
      const min = u <= 60 ? p.aptMin60 : p.aptMin;
      res = Math.max(units * u / div, units * min); rule = `전용 합계 ÷ ${div}㎡, 세대당 최소 ${min}대 (주택건설기준 §27①1)`;
    }
  }
  const pr = ruleParams('parking_retail');
  const per = s.region === 'seoul' ? pr.seoul : pr.other;
  const ret = retailM2 > 0 ? retailM2 / per : 0;
  if (retailM2 > 0) rule = [rule, `근생 ${per}㎡당 1대 (${s.region === 'seoul' ? '서울 주차장 조례' : '주차장법 시행령 별표1 — 조례 확인'})`].filter(Boolean).join(' + ');
  return { need: Math.ceil(res + ret - 1e-9), rule };
}

export function computeScale(s: ScaleInput): ScaleResult {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  const limit = zoneLimit(s.zoning, s.region, s.lawdCd, s.tempFar !== false);
  const cov = s.coverage ?? limit?.cov ?? 0;
  const far = s.far ?? limit?.far ?? 0;
  const net = Math.max(0, n(s.landM2) - n(s.lossM2));
  const maxFoot = net * cov / 100;
  const maxFar = net * far / 100;
  const z = zoneOf(s.zoning);
  const usedSunlight = s.sunlight && !!z?.residential && n(s.depthNS) > 0 && n(s.widthEW) > 0;
  const width = Math.max(0, n(s.widthEW) - n(s.sideGap));

  const footAt = (top: number): { area: number; gap: number | null } => {
    if (!usedSunlight) return { area: maxFoot, gap: null };
    const gap = northGapAt(top, s.region);
    const depth = Math.max(0, n(s.depthNS) - n(s.southGap) - gap);
    return { area: Math.min(maxFoot, width * depth), gap };
  };

  const floors: FloorRow[] = [];
  let farUsed = 0;
  let top = 0;
  let stop = '용적률 한도까지 채움';
  const lim = n(s.floorLimit) || 40;
  const want = n(s.floorsWanted) || 40;
  const maxLv = Math.min(40, lim, want);
  const hLim = n(s.heightLimit);
  for (let lv = 1; lv <= maxLv; lv++) {
    const h = lv === 1 ? n(s.firstHeight) || 3 : n(s.floorHeight) || 3;
    const t = top + h;
    if (hLim > 0 && t > hLim + 1e-9) { stop = `높이 제한 ${hLim}m에서 멈춤`; break; }
    const { area: foot, gap } = footAt(t);
    if (foot < MIN_FLOOR_M2) { stop = usedSunlight ? `${lv}층부터 일조 사선으로 바닥이 ${MIN_FLOOR_M2}㎡ 미만` : '건축 가능 면적이 너무 작음'; break; }
    if (lv === 1 && s.firstFloor === 'piloti') {
      floors.push({ label: '1F', level: 1, use: '필로티 주차 · 로비', areaM2: Math.min(foot, CORE_M2 + 10), counted: false, units: 0, exclM2: 0, height: h, top: t, northGap: gap });
      top = t;
      continue;
    }
    const remain = maxFar - farUsed;
    if (remain < MIN_FLOOR_M2) break;
    const area = Math.min(foot, remain);
    const retail = s.use === 'retail' || (lv === 1 && s.firstFloor === 'retail');
    const units = retail ? 0 : Math.floor((area * n(s.efficiency) / 100) / (n(s.unitM2) || 1));
    const excl = retail ? area * RETAIL_EFF : area * n(s.efficiency) / 100;
    floors.push({ label: `${lv}F`, level: lv, use: retail ? '근린생활시설' : USE_LABEL[s.use], areaM2: area, counted: true, units, exclM2: excl, height: h, top: t, northGap: gap });
    farUsed += area;
    top = t;
    if (lv === maxLv) stop = maxLv === want && want < 40 ? `지상 ${want}층으로 직접 고름` : maxLv === lim && lim < 40 ? `층수 제한 ${lim}층에서 멈춤` : '40층에서 멈춤';
  }
  const below = n(s.basements) * net * n(s.basementRatio) / 100;
  for (let b = 1; b <= n(s.basements); b++) floors.unshift({ label: `B${b}`, level: -b, use: '주차·기계실', areaM2: net * n(s.basementRatio) / 100, counted: false, units: 0, exclM2: 0, height: 3.5, top: 0, northGap: null });

  const above = floors.filter((f) => f.level > 0);
  const units = above.reduce((a, f) => a + f.units, 0);
  const retailM2 = above.filter((f) => f.use === '근린생활시설').reduce((a, f) => a + f.areaM2, 0);
  const auto = s.parkingAuto !== false;
  const lp = legalParking(s, units, retailM2);
  const parkingNeed = auto ? lp.need : Math.ceil(units * n(s.parkingPerUnit) + (s.retailPerCar > 0 ? retailM2 / s.retailPerCar : 0));
  const parkingRule = auto ? lp.rule : `세대당 ${s.parkingPerUnit}대${retailM2 ? ` + 근생 ${s.retailPerCar}㎡당 1대` : ''} (직접 입력)`;
  const pilotiFoot = s.firstFloor === 'piloti' ? footAt(n(s.firstHeight) || 3).area : 0;
  const parkingSupply = Math.floor(Math.max(0, pilotiFoot - CORE_M2) / CAR_M2) + Math.floor(Math.max(0, below - n(s.basements) * CORE_M2) / CAR_M2);
  const buildingM2 = Math.max(0, ...above.map((f) => (f.level === 1 && s.firstFloor === 'piloti' ? pilotiFoot : f.areaM2)));
  const aboveM2 = above.reduce((a, f) => a + f.areaM2, 0);
  const height = above.length ? above[above.length - 1].top : 0;
  const appliedCov = net ? (buildingM2 / net) * 100 : 0;
  const appliedFar = net ? (farUsed / net) * 100 : 0;

  const checks: Check[] = [];
  checks.push(limit
    ? { item: '건폐율', value: `한도 ${limit.cov}% · 적용 ${appliedCov.toFixed(1)}%`, rule: limit.rule, source: s.coverage != null ? 'input' : limit.source, status: appliedCov <= cov + 0.01 ? 'ok' : 'warn' }
    : { item: '건폐율', value: s.coverage != null ? `${s.coverage}% (직접 입력)` : '용도지역을 알 수 없음', rule: '용도지역 확인 필요', source: s.coverage != null ? 'input' : 'check', status: 'warn' });
  checks.push(limit
    ? { item: '용적률', value: `한도 ${limit.far}% · 적용 ${appliedFar.toFixed(1)}%`, rule: limit.rule, source: s.far != null ? 'input' : limit.source, status: appliedFar <= far + 0.01 ? 'ok' : 'warn' }
    : { item: '용적률', value: s.far != null ? `${s.far}% (직접 입력)` : '용도지역을 알 수 없음', rule: '용도지역 확인 필요', source: s.far != null ? 'input' : 'check', status: 'warn' });
  if (limit?.temp && s.far == null) checks.push({ item: '용적률 한시 완화', value: `조례 ${limit.temp.baseFar}% → ${limit.far}% (${limit.temp.until}까지 허가·신고분)`, rule: `${limit.temp.rule} — 주택 세대당·오피스텔 호당 전용 85㎡ 이하 조건`, source: 'ordinance', status: 'note' });
  if (limit?.note && s.coverage == null && s.far == null) checks.push({ item: '조례 단서', value: limit.note, rule: '해당하면 [검토 조건]의 건폐율·용적률 칸에 그 값을 넣으세요', source: 'ordinance', status: 'note' });
  if (appliedFar < far - 1) checks.push({ item: '용적률 미달', value: `${(far - appliedFar).toFixed(1)}%p 덜 씀`, rule: stop, source: 'calc', status: 'note' });
  if (z?.residential) {
    checks.push(usedSunlight
      ? { item: '정북 일조 사선', value: `반영 (${sunlightText(s.region)})`, rule: s.region === 'seoul' ? '건축법 §61① · 서울 건축 조례 §35① (2026.11.12 시행)' : '건축법 §61① · 이 지역 건축 조례 (개정 전 기준) — 조례 확인', source: 'law', status: 'ok' }
      : { item: '정북 일조 사선', value: s.sunlight ? '대지 치수(남북·동서)를 넣으면 반영' : '끔', rule: '건축법 §61 ① — 주거지역은 적용 대상', source: 'check', status: 'warn' });
  }
  checks.push({ item: '용적률 산정 제외', value: s.firstFloor === 'piloti' ? '1층 필로티 주차 · 지하층' : '지하층', rule: '건축법 시행령 §119 ① (지하층·필로티 주차 부분)', source: 'law', status: 'ok' });
  checks.push({ item: '주차', value: `법정 ${parkingNeed}대 · 개략 배치 ${parkingSupply}대${parkingSupply < parkingNeed ? ' — 부족 (지하 주차 추가 검토)' : ''}`, rule: parkingRule, source: auto ? 'law' : 'input', status: parkingSupply >= parkingNeed ? 'ok' : 'warn' });
  const totalM2 = aboveM2 + below;
  const ep = ruleParams('elevator');
  const elevator = above.length >= ep.floors && totalM2 >= ep.gfa;
  checks.push({ item: '승강기', value: elevator ? `설치 의무 (${above.length}층 · 연면적 ${Math.round(totalM2).toLocaleString()}㎡)` : `의무 아님 (${ep.floors}층 이상 · ${ep.gfa.toLocaleString()}㎡ 이상일 때)`, rule: '건축법 §64①', source: 'law', status: elevator ? 'note' : 'ok' });
  const lsp = ruleParams('landscape');
  const lsRate = net < lsp.minLand ? 0 : totalM2 >= lsp.t2 ? lsp.r3 : totalM2 >= lsp.t1 ? lsp.r2 : lsp.r1;
  const landscapeM2 = net * lsRate / 100;
  checks.push({ item: '조경', value: lsRate ? `대지의 ${lsRate}% 이상 · 약 ${Math.round(landscapeM2).toLocaleString()}㎡` : `대지 ${lsp.minLand}㎡ 미만 — 의무 없음`, rule: s.region === 'seoul' ? '건축법 §42 · 서울 건축 조례 §24①' : '건축법 §42 · 서울 기준으로 계산 (이 지역 건축 조례 확인)', source: s.region === 'seoul' ? 'ordinance' : 'check', status: s.region === 'seoul' ? 'ok' : 'note' });
  checks.push({ item: '세대수', value: `${units}세대 (평균 전용 ${s.unitM2}㎡ · 전용률 ${s.efficiency}%)`, rule: '전용률·평면은 설계 단계에서 확정', source: 'assume', status: 'note' });
  checks.push({ item: '높이', value: `${height.toFixed(1)}m (1층 ${s.firstHeight}m · 기준층 ${s.floorHeight}m)${hLim ? ` · 제한 ${hLim}m` : ''}`, rule: hLim ? '높이 제한 (직접 입력 — 지구단위계획·고도지구·가로구역 등)' : '최고높이·고도지구·가로구역 높이 제한은 토지이용계획에서 확인', source: hLim ? 'input' : 'check', status: hLim && height > hLim ? 'warn' : 'note' });
  if (n(s.floorLimit) > 0) checks.push({ item: '층수 제한', value: `지상 ${n(s.floorLimit)}층 이하 · 계획 ${above.length}층`, rule: '직접 입력 (지구단위계획·조례 등)', source: 'input', status: above.length <= n(s.floorLimit) ? 'ok' : 'warn' });
  const maxFloorsAbove = n(s.floorsWanted) > 0 ? computeScale({ ...s, floorsWanted: null }).floorsAbove : above.length;

  const headline = above.length ? `${n(s.floorsWanted) > 0 ? `지상 ${above.length}층 (최대 ${maxFloorsAbove}층)` : `최대 지상 ${above.length}층`} · 연면적 ${Math.round(totalM2).toLocaleString()}㎡ (${Math.round(totalM2 / 3.305785).toLocaleString()}평) · 예상 ${units ? `${units}세대` : USE_LABEL[s.use]}` : '용도지역·대지면적을 넣으면 계산합니다';
  return {
    limit, appliedCov, appliedFar, netLandM2: net, maxFootprintM2: maxFoot, buildingM2, farGfaM2: farUsed, aboveM2, belowM2: below,
    totalM2, floorsAbove: above.length, height, units, retailM2, parkingNeed, parkingSupply, floors, checks, usedSunlight, stop,
    parkingRule, elevator, landscapeM2, headline, maxFloorsAbove,
  };
}
