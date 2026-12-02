import type { Member } from './types';

/**
 * 직원 복지 · 레이어스 창가석 예약 (네이버 예약처럼: 달력 → 도착 시간 → 이용 시간 → 인원)
 *  · 창가석 1테이블: 시간이 겹치는 예약은 받지 않는다. 월~토 (일요일·쉬는 날 제외), 하루 전까지 (횟수 제한 없음)
 *  · 직원이 신청하면 관리자·카페 담당(점장)에게 알림 → 담당이 [확인]하면 신청한 직원에게 '예약 완료' 알림
 *  · 예약 전날 저녁 6시에 예약한 직원에게 다시 알림
 */

export interface CafeSettings {
  /** 예약 받는 첫 시간 (HH:MM) */
  open: string;
  /** 매장 마감 (이용이 이 시각 안에 끝나야 한다) */
  close: string;
  /** 고를 수 있는 이용 시간 (분) */
  durations: number[];
  /** 예약 안 받는 날 (공휴일·매장 사정) */
  closedDates: string[];
  /** 카페 담당 (예약 알림을 받고 확인한다) */
  managerIds: string[];
  seatLabel: string;
  /** 추가 안내 (관리자가 쓴다) */
  notice: string;
  /** 며칠 뒤까지 예약 받나 */
  daysAhead: number;
}

export const DEFAULT_CAFE: CafeSettings = {
  open: '09:00', close: '22:00', durations: [60, 90, 120], closedDates: [], managerIds: [], seatLabel: '창가석', notice: '', daysAhead: 30,
};

/** 도착 시간 간격 (분) */
export const START_STEP = 30;

/** 복리후생비 지급기준 · 사내 카페 '레이어스' 이용 지원 */
export const LAYERS_BENEFITS = {
  staff: [
    { label: '음료', value: '모든 음료 3,000원' },
    { label: '브런치', value: '정상가의 20% 할인', note: '디저트 제외' },
  ],
  companion: [
    { label: '음료·브런치', value: '정상가의 15% 할인', note: '디저트 제외' },
  ],
  when: '월~토 (공휴일 제외)',
  rules: [
    '직원 확인 후 적용됩니다.',
    '혜택을 임의로 확대하거나 다른 사람에게 양도할 수 없습니다.',
  ],
  seat: [
    '임직원 전용 창가석 사전예약 혜택',
    '예약 방법: 사닥다리 업무보고 시스템에서 사전예약 신청',
    '이용 안내: 시간대별 1테이블 한정 운영, 남은 시간대 예약 이용',
  ],
};

/** 공휴일 중 날짜가 바뀌지 않는 날 (설·추석·부처님오신날·대체공휴일은 매년 '쉬는 날'에 넣는다) */
export const FIXED_HOLIDAYS = ['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25'];

export type CafeStatus = 'requested' | 'confirmed' | 'cancelled';

export interface CafeReservation {
  id: string;
  date: string;
  /** 도착 시간 HH:MM */
  start: string;
  /** 이용 시간 (분) */
  minutes: number;
  memberId: string;
  /** 본인 포함 인원 */
  party: number;
  memo: string;
  /** 매장 사정으로 담당이 막은 시간 */
  blocked: boolean;
  status: CafeStatus;
  createdAt: string;
  confirmedAt: string | null;
}

/** 누가 예약했는지 모르는 사람도 볼 수 있는 '찬 시간' */
export interface CafeTaken { date: string; start: string; minutes: number; mine: boolean; id: string | null }

export interface CafeApi {
  settings(): Promise<CafeSettings>;
  /** 담당·관리자 (담당 지정은 관리자만) */
  saveSettings(s: CafeSettings): Promise<CafeSettings>;
  taken(from: string, to: string): Promise<CafeTaken[]>;
  /** 내 예약 (오늘부터) */
  mine(): Promise<CafeReservation[]>;
  /** 담당·관리자: 기간의 예약 명단 */
  list(from: string, to: string): Promise<CafeReservation[]>;
  reserve(input: { date: string; start: string; minutes: number; party: number; memo: string; block?: boolean }): Promise<CafeReservation>;
  /** 담당·관리자: 신청 확인 (예약한 직원에게 '예약 완료' 알림) */
  confirm(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
}

export const isCafeManager = (me: Member | null | undefined, s: CafeSettings | null) => !!me && (me.isAdmin || !!s?.managerIds.includes(me.id));

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const endOf = (start: string, minutes: number) => fromMin(toMin(start) + minutes);
export const durationLabel = (m: number) => (m % 60 ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)}시간 ` : ''}${m % 60}분` : `${m / 60}시간`);

/** 도착 시간 후보 (가장 짧은 이용 시간이 마감 안에 끝나는 데까지) */
export function startTimes(s: Pick<CafeSettings, 'open' | 'close' | 'durations'>): string[] {
  const min = Math.min(...(s.durations.length ? s.durations : [60]));
  const out: string[] = [];
  for (let m = toMin(s.open); m + min <= toMin(s.close); m += START_STEP) out.push(fromMin(m));
  return out;
}

/** start부터 minutes 동안 다른 예약과 겹치나 */
export function overlaps(taken: Pick<CafeTaken, 'start' | 'minutes'>[], start: string, minutes: number): boolean {
  const a = toMin(start);
  const b = a + minutes;
  return taken.some((t) => { const x = toMin(t.start); return x < b && a < x + t.minutes; });
}

/** 예약을 받지 않는 날인지 (일요일·고정 공휴일·쉬는 날) */
export function cafeClosed(date: string, s: Pick<CafeSettings, 'closedDates'>): string | null {
  const d = new Date(`${date}T00:00:00`);
  if (d.getDay() === 0) return '일요일';
  if (FIXED_HOLIDAYS.includes(date.slice(5))) return '공휴일';
  if (s.closedDates.includes(date)) return '쉬는 날';
  return null;
}
