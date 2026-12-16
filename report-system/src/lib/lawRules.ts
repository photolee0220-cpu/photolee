/**
 * 법규 기준표: 사업성 계산에 쓰는 법·조례 숫자를 한 곳에 모은다
 *  · 항목마다 근거 조항 · 시행일 · (한시 규정이면) 종료일 · 마지막 확인일 · 원문 링크를 둔다
 *  · 관리자가 [설정 → 법규 기준표]에서 숫자를 고치면 프로그램을 다시 올리지 않아도 바로 반영된다
 *  · 서버가 매주 법제처 국가법령정보 API로 연결된 법령·조례의 개정을 확인하고, 바뀌면 '확인 필요'로 표시한다
 *  · 기본값은 2026-12-09 법제처 원문 대조 기준
 */

export type RuleGroup = '규모' | '주차' | '설비·조경' | '세금·부담금' | 'LH 매입';
export interface RuleParam { key: string; label: string; unit: string; value: number }
export interface LawRule {
  id: string;
  group: RuleGroup;
  title: string;
  /** 사람이 읽는 한 줄 (숫자는 지금 적용 값으로 채움) */
  text(p: Record<string, number>): string;
  /** 근거 조항 */
  basis: string;
  /** 시행일 (YYYY-MM-DD) */
  effective?: string;
  /** 한시 규정 종료일 (이 날까지 허가·신고분) */
  until?: string;
  /** 마지막으로 원문과 대조한 날 */
  checked: string;
  url?: string;
  /** 개정을 지켜보는 법령·조례 (서버 감시 목록의 key) */
  watch: string[];
  params: RuleParam[];
  note?: string;
}

const LAW = (name: string) => `https://www.law.go.kr/법령/${encodeURIComponent(name)}`;
const ORD = (name: string) => `https://www.law.go.kr/자치법규/${encodeURIComponent(name.replace(/\s/g, ''))}`;
const P = (key: string, label: string, unit: string, value: number): RuleParam => ({ key, label, unit, value });

/** 서버가 매주 확인하는 법령·조례 (key는 서버 목록과 같다) */
export const WATCH = {
  buildingAct: 'law:건축법',
  buildingDecree: 'law:건축법 시행령',
  planDecree: 'law:국토의 계획 및 이용에 관한 법률 시행령',
  parkingDecree: 'law:주차장법 시행령',
  housingRule: 'law:주택건설기준 등에 관한 규정',
  farmDecree: 'law:농지법 시행령',
  localTax: 'law:지방세법',
  seoulPlan: 'ordin:서울특별시|서울특별시 도시계획 조례',
  seoulBuild: 'ordin:서울특별시|서울특별시 건축 조례',
  seoulParking: 'ordin:서울특별시|서울특별시 주차장 설치 및 관리 조례',
  incheonPlan: 'ordin:인천광역시|인천광역시 도시계획 조례',
  incheonBuild: 'ordin:인천광역시|인천광역시 건축 조례',
} as const;
/** 경기 시·군 조례는 'ordin:경기도 ○○시|○○시 도시계획 조례' 꼴 (서버가 31개 시·군을 모두 본다) */
export const isGyeonggiPlan = (k: string) => /^ordin:경기도 .+\|.+(도시|군)계획 조례$/.test(k);
export const isGyeonggiBuild = (k: string) => /^ordin:경기도 .+\|.+건축 조례$/.test(k);

export const LAW_RULES: LawRule[] = [
  {
    id: 'zone_limits', group: '규모', title: '용도지역별 건폐율·용적률',
    text: () => '시·군 도시계획 조례 값 (서울·인천·경기 31개 시·군). 조례에 없으면 국토계획법 시행령 법정 상한',
    basis: '국토계획법 시행령 §84·§85 · 서울 도시계획 조례 §44(건폐율)·§48(용적률) · 각 시·군 도시계획 조례',
    checked: '2026-12-09', url: ORD('서울특별시 도시계획 조례'), watch: [WATCH.planDecree, WATCH.seoulPlan, WATCH.incheonPlan, 'gyeonggi:plan'], params: [],
    note: '지구단위계획·정비구역 안이면 그 계획의 값을 따릅니다 (규모 시트에서 직접 입력)',
  },
  {
    id: 'seoul_far_temp', group: '규모', title: '서울 2·3종일반주거 용적률 한시 완화',
    text: (p) => `제2종일반주거 ${p.far2}% · 제3종일반주거 ${p.far3}% (법정 상한까지)`,
    basis: '서울특별시 도시계획 조례 §51②9 · 부칙(제9644호, 2025.5.19) §2', effective: '2025-05-19', until: '2028-05-18',
    checked: '2026-12-09', url: ORD('서울특별시 도시계획 조례'), watch: [WATCH.seoulPlan],
    params: [P('far2', '제2종일반주거', '%', 250), P('far3', '제3종일반주거', '%', 300)],
    note: '건축허가·신고 및 소규모주택정비사업. 주택은 세대당 전용 85㎡ 이하, 오피스텔은 호당 85㎡ 이하 (서울시 세부 운영기준)',
  },
  {
    id: 'sunlight', group: '규모', title: '정북 일조 높이 제한',
    text: (p) => `높이 ${p.h1}m 이하 ${p.gap1}m · ${p.h1}~${p.h2}m ${p.seoulGap2}m (서울) · ${p.h2}m 초과 높이의 1/2`,
    basis: '건축법 §61① (법률 제21880호, 2026.11.12 시행) · 서울 건축 조례 §35① · 건축법 시행령 부칙 §6 (지역 조례 개정 후 적용)', effective: '2026-11-12',
    checked: '2026-12-09', url: LAW('건축법'), watch: [WATCH.buildingAct, WATCH.buildingDecree, WATCH.seoulBuild, WATCH.incheonBuild, 'gyeonggi:build'],
    params: [P('h1', '1구간 높이', 'm', 10), P('gap1', '1구간 띄움', 'm', 1.5), P('h2', '2구간 높이', 'm', 17), P('seoulGap2', '서울 2구간 띄움', 'm', 5), P('otherGap2', '서울 외 2구간 띄움 (0 = 조례 개정 전, 높이의 1/2)', 'm', 0)],
    note: '인천·수원·고양 등 건축 조례는 2026-12-09 현재 개정 전(10m 초과는 높이의 1/2). 그 지역 조례가 바뀌면 [서울 외 2구간 띄움]에 5를 넣으세요',
  },
  {
    id: 'far_exclude', group: '규모', title: '용적률 산정에서 빼는 면적',
    text: () => '지하층 · 지상층의 주차용(필로티 주차 포함) 면적',
    basis: '건축법 시행령 §119①4', checked: '2026-12-09', url: LAW('건축법 시행령'), watch: [WATCH.buildingDecree], params: [],
  },
  {
    id: 'parking_house', group: '주차', title: '주택 주차 (도시형·아파트·다세대)',
    text: (p) => `도시형: 전용 30㎡ 미만 세대당 ${p.dosiS}대 · 30~60㎡ ${p.dosiM}대 · 60㎡ 초과 ${p.dosiL}대 / 아파트·다세대: 전용 합계 ÷ ${p.aptSeoul}㎡(서울)·${p.aptMetro}㎡(인천·경기 시) (세대당 최소 ${p.aptMin}대, 60㎡ 이하 ${p.aptMin60}대)`,
    basis: '주택건설기준 등에 관한 규정 §27①1·2 (2026.11.7 시행)', checked: '2026-12-09', url: LAW('주택건설기준 등에 관한 규정'), watch: [WATCH.housingRule, WATCH.seoulParking],
    params: [P('dosiS', '도시형 30㎡ 미만', '대', 0.5), P('dosiM', '도시형 30~60㎡', '대', 0.6), P('dosiL', '도시형 60㎡ 초과', '대', 1), P('aptSeoul', '아파트 서울 (㎡당 1대)', '㎡', 75), P('aptMetro', '아파트 인천·경기 시', '㎡', 85), P('aptOther', '아파트 그 밖의 시', '㎡', 95), P('aptMin', '세대당 최소', '대', 1), P('aptMin60', '전용 60㎡ 이하 세대당 최소', '대', 0.7)],
    note: '시·군·구 조례로 강화·완화할 수 있습니다',
  },
  {
    id: 'parking_officetel', group: '주차', title: '오피스텔 주차',
    text: (p) => `전용 합계 ÷ ${p.perM2}㎡ 와 호실당 기준(30㎡ 이하 ${p.s}대 · 60㎡ 이하 ${p.m}대 · 초과 ${p.l}대) 중 큰 값`,
    basis: '서울특별시 주차장 설치 및 관리 조례 별표2 제5호 (주택건설기준 §27① 준용)', checked: '2026-12-09', url: ORD('서울특별시 주차장 설치 및 관리 조례'), watch: [WATCH.seoulParking, WATCH.parkingDecree],
    params: [P('perM2', '전용 합계 ㎡당 1대', '㎡', 75), P('s', '30㎡ 이하 호실당', '대', 0.5), P('m', '60㎡ 이하 호실당', '대', 0.8), P('l', '60㎡ 초과 호실당', '대', 1)],
    note: '서울 외 지역은 그 시·군 주차장 조례 확인 필요',
  },
  {
    id: 'parking_retail', group: '주차', title: '근린생활시설·업무시설 주차',
    text: (p) => `근생: 서울 시설면적 ${p.seoul}㎡당 1대 · 그 밖 ${p.other}㎡당 1대 / 업무: 서울 ${p.office}㎡당 1대`,
    basis: '서울 주차장 조례 별표2 제2-1·3호 · 주차장법 시행령 별표1 제3호', checked: '2026-12-09', url: ORD('서울특별시 주차장 설치 및 관리 조례'), watch: [WATCH.seoulParking, WATCH.parkingDecree],
    params: [P('seoul', '서울 근생', '㎡', 134), P('other', '서울 외 근생 (법정)', '㎡', 200), P('office', '서울 일반업무', '㎡', 100)],
    note: '인천·경기 시·군은 조례로 강화된 곳이 많습니다 (보통 134~150㎡)',
  },
  {
    id: 'elevator', group: '설비·조경', title: '승강기 설치 의무',
    text: (p) => `${p.floors}층 이상이면서 연면적 ${p.gfa.toLocaleString()}㎡ 이상`,
    basis: '건축법 §64①', checked: '2026-12-09', url: LAW('건축법'), watch: [WATCH.buildingAct], params: [P('floors', '층수', '층', 6), P('gfa', '연면적', '㎡', 2000)],
  },
  {
    id: 'landscape', group: '설비·조경', title: '대지 안의 조경',
    text: (p) => `대지 ${p.minLand}㎡ 이상: 연면적 ${p.t2.toLocaleString()}㎡ 이상 대지의 ${p.r3}% · ${p.t1.toLocaleString()}~${p.t2.toLocaleString()}㎡ ${p.r2}% · ${p.t1.toLocaleString()}㎡ 미만 ${p.r1}%`,
    basis: '건축법 §42 · 서울 건축 조례 §24①', checked: '2026-12-09', url: ORD('서울특별시 건축 조례'), watch: [WATCH.buildingAct, WATCH.seoulBuild],
    params: [P('minLand', '적용 대지', '㎡', 200), P('t1', '1구간 연면적', '㎡', 1000), P('t2', '2구간 연면적', '㎡', 2000), P('r1', '1천㎡ 미만', '%', 5), P('r2', '1천~2천㎡', '%', 10), P('r3', '2천㎡ 이상', '%', 15)],
    note: '서울 기준. 다른 시·군은 그 건축 조례 확인',
  },
  {
    id: 'farmland', group: '세금·부담금', title: '농지보전부담금 (지목 전·답·과수원)',
    text: (p) => `개별공시지가의 ${p.rate}% (㎡당 ${p.cap.toLocaleString()}원 상한) × 전용 면적`,
    basis: '농지법 §38 · 농지법 시행령 §53', checked: '2026-12-09', url: LAW('농지법 시행령'), watch: [WATCH.farmDecree], params: [P('rate', '공시지가의', '%', 30), P('cap', '㎡당 상한', '원', 50000)],
  },
  {
    id: 'property_tax', group: '세금·부담금', title: '토지 재산세 (보유 기간)',
    text: (p) => `공시지가 × 면적 × ${p.fair}% = 과세표준 → 5천만원 이하 ${p.r1}% · 1억 이하 ${p.r2}% · 초과 ${p.r3}% (종합합산) + 도시지역분 ${p.urban}% + 지방교육세 재산세의 ${p.edu}% · 매년`,
    basis: '지방세법 §110·§111①1가(종합합산)·§112(도시지역분)·§151(지방교육세) · 시행령 §109(공정시장가액비율)', checked: '2026-12-16', url: LAW('지방세법'), watch: [WATCH.localTax],
    params: [P('fair', '공정시장가액비율', '%', 70), P('r1', '5천만원 이하', '%', 0.2), P('r2', '5천만~1억원', '%', 0.3), P('r3', '1억원 초과', '%', 0.5), P('urban', '도시지역분', '%', 0.14), P('edu', '지방교육세 (재산세의)', '%', 20)],
    note: '나대지(빈 땅)는 종합합산 과세로 봅니다(보수적으로). 공사 중 토지가 별도합산이 되면 세액이 줄어듭니다. 보유 기간은 착공 전 + 공사 기간을 연 단위로 올림',
  },
  {
    id: 'acq_tax', group: '세금·부담금', title: '토지 취득세',
    text: (p) => `토지가의 ${p.rate}% (취득세 4% + 농특세 0.2% + 지방교육세 0.4%)`,
    basis: '지방세법 §11①7 · 농어촌특별세법 · 지방세법 §151', checked: '2026-12-09', url: LAW('지방세법'), watch: [WATCH.localTax], params: [P('rate', '합계 세율', '%', 4.6)],
  },
  {
    id: 'preserve_tax', group: '세금·부담금', title: '보존등기 (신축 원시취득)',
    text: (p) => `공사비의 ${p.rate}% (원시취득 2.8% + 농특세 0.2% + 지방교육세 0.16%)`,
    basis: '지방세법 §11①3', checked: '2026-12-09', url: LAW('지방세법'), watch: [WATCH.localTax], params: [P('rate', '합계 세율', '%', 3.16)],
  },
  {
    id: 'vat', group: '세금·부담금', title: '분양 부가가치세',
    text: () => '오피스텔·상가·전용 85㎡ 초과 주택의 건물분 10%. 토지와 국민주택규모(85㎡) 이하 주택은 면세',
    basis: '부가가치세법 §26①12·14 · 조세특례제한법 §106①4', checked: '2026-12-09', watch: [], params: [],
  },
  {
    id: 'lh_build', group: 'LH 매입', title: 'LH 건물값 산정 (공사비연동형)',
    text: (p) => `건물값 = 공사비 + 설계·감리 + 기타공사비 ${p.etc}% + 간접비 ${p.indirect}% + 건설자금이자 (공사비+간접비 × ${100 - p.lhPay}% × ${p.rate}% × 공사기간 ÷ 2)`,
    basis: 'LH 신축매입약정 공사비연동형 매뉴얼 (2025.8)', checked: '2026-12-09', watch: [],
    params: [P('etc', '기타공사비', '%', 5.4), P('indirect', '건설간접비', '%', 2.4), P('rate', '건설자금이자율', '%', 2.4), P('lhPay', 'LH 지급(기성) 비율', '%', 60)],
    note: '매뉴얼의 이자율은 3.4%이나 회사 기준(LH 이자 보전율) 2.4%를 씁니다. 개략 계산이라 조정률은 반영하지 않습니다. 근생은 LH 매입에서 빠집니다',
  },
];

/* ───────────── 지금 적용 값 (기본값 + 관리자가 고친 값) ───────────── */

export interface RuleOverride { params?: Record<string, number>; checked?: string; note?: string }
let overrides: Record<string, RuleOverride> = {};

/** 설정을 불러오면 한 번 부른다 */
export function setLawOverrides(o: Record<string, RuleOverride> | null | undefined) { overrides = o ?? {}; }

export const ruleOf = (id: string) => LAW_RULES.find((r) => r.id === id)!;
export function ruleParams(id: string): Record<string, number> {
  const r = ruleOf(id);
  const o = overrides[id]?.params ?? {};
  return Object.fromEntries(r.params.map((p) => [p.key, Number.isFinite(Number(o[p.key])) ? Number(o[p.key]) : p.value]));
}
export const rp = (id: string, key: string) => ruleParams(id)[key];
export const ruleChecked = (id: string) => overrides[id]?.checked ?? ruleOf(id).checked;
export const ruleText = (id: string) => ruleOf(id).text(ruleParams(id));
/** 근거 조항 한 줄 (보고서·법규 검토용) */
export const ruleBasis = (id: string) => ruleOf(id).basis;

/** 한시 규정이 이 날짜에 살아 있는지 */
export const ruleActive = (id: string, today = new Date().toISOString().slice(0, 10)) => { const r = ruleOf(id); return (!r.effective || r.effective <= today) && (!r.until || today <= r.until); };

/* ───────────── 개정 감시 (서버가 매주 기록) ───────────── */

export interface WatchItem { key: string; name: string; org?: string; promulgated: string; effective: string; no: string; kind: string; changedAt?: string | null }
export interface LawWatchState { checkedAt: string | null; items: Record<string, WatchItem>; error?: string | null }

/** 이 항목이 마지막 확인 뒤에 개정됐는지 (개정 감지된 법령·조례 목록) */
export function ruleAlerts(id: string, watch: LawWatchState | null): WatchItem[] {
  if (!watch) return [];
  const r = ruleOf(id);
  const checked = ruleChecked(id);
  const keys = Object.keys(watch.items).filter((k) => r.watch.includes(k) || (r.watch.includes('gyeonggi:plan') && isGyeonggiPlan(k)) || (r.watch.includes('gyeonggi:build') && isGyeonggiBuild(k)));
  return keys.map((k) => watch.items[k]).filter((w) => !!w.changedAt && w.changedAt.slice(0, 10) > checked);
}

/** 오래 확인하지 않은 항목 (기본 180일) */
export const ruleStale = (id: string, days = 180, today = new Date()) => (today.getTime() - new Date(ruleChecked(id)).getTime()) / 86400_000 > days;

/** YYYYMMDD → YYYY-MM-DD */
export const ymd = (s: string | null | undefined) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s ?? '');
