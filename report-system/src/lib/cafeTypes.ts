import type { Member } from './types';

/**
 * 직원 복지 · 레이어스 창가석 예약
 *  · 시간대마다 1테이블, 월~토 (일요일·쉬는 날 제외), 예약은 하루 전까지
 *  · 한 사람이 예약하는 횟수는 제한 없음
 *  · 예약·취소가 생기면 카페 담당(점장)에게 알림. 담당과 관리자는 예약 명단을 본다
 */

export interface CafeSettings {
  /** 예약 받는 첫 시간 (HH:MM) */
  open: string;
  /** 마감 (이 시각에 끝나는 칸까지) */
  close: string;
  /** 한 칸 길이 (분) */
  slotMinutes: number;
  /** 예약 안 받는 날 (공휴일·매장 사정) */
  closedDates: string[];
  /** 카페 담당 (예약 알림을 받고 명단을 본다) */
  managerIds: string[];
  /** 자리 이름 */
  seatLabel: string;
  /** 혜택 안내 (관리자가 쓴다, 줄마다 한 항목) */
  notice: string;
  /** 며칠 뒤까지 예약 받나 */
  daysAhead: number;
}

export const DEFAULT_CAFE: CafeSettings = {
  open: '09:00', close: '22:00', slotMinutes: 60, closedDates: [], managerIds: [], seatLabel: '창가석', notice: '', daysAhead: 30,
};

/** 날짜가 바뀌지 않는 공휴일 (설·추석·부처님오신날·대체공휴일은 매년 '쉬는 날'에 넣는다) */
export const FIXED_HOLIDAYS = ['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25'];

export interface CafeReservation {
  id: string;
  date: string;
  slot: string;
  memberId: string;
  /** 본인 포함 인원 */
  party: number;
  memo: string;
  /** 매장 사정으로 담당이 막은 칸 */
  blocked: boolean;
  status: 'booked' | 'cancelled';
  createdAt: string;
}

/** 누가 예약했는지 모르는 사람도 볼 수 있는 '찬 칸' */
export interface CafeTaken { date: string; slot: string; mine: boolean; id: string | null }

export interface CafeApi {
  settings(): Promise<CafeSettings>;
  /** 담당·관리자 (담당 지정은 관리자만) */
  saveSettings(s: CafeSettings): Promise<CafeSettings>;
  taken(from: string, to: string): Promise<CafeTaken[]>;
  /** 내 예약 (오늘부터) */
  mine(): Promise<CafeReservation[]>;
  /** 담당·관리자: 기간의 예약 명단 */
  list(from: string, to: string): Promise<CafeReservation[]>;
  reserve(input: { date: string; slot: string; party: number; memo: string; block?: boolean }): Promise<CafeReservation>;
  cancel(id: string): Promise<void>;
}

export const isCafeManager = (me: Member | null | undefined, s: CafeSettings | null) => !!me && (me.isAdmin || !!s?.managerIds.includes(me.id));

/** 하루 칸 목록 (09:00, 10:00 …) */
export function cafeSlots(s: Pick<CafeSettings, 'open' | 'close' | 'slotMinutes'>): string[] {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const step = Math.max(15, s.slotMinutes || 60);
  const out: string[] = [];
  for (let m = toMin(s.open); m + step <= toMin(s.close); m += step) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}

export const slotEnd = (slot: string, minutes: number) => {
  const m = Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3, 5)) + minutes;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** 예약을 받지 않는 날인지 (일요일·고정 공휴일·쉬는 날) */
export function cafeClosed(date: string, s: Pick<CafeSettings, 'closedDates'>): string | null {
  const d = new Date(`${date}T00:00:00`);
  if (d.getDay() === 0) return '일요일';
  if (FIXED_HOLIDAYS.includes(date.slice(5))) return '공휴일';
  if (s.closedDates.includes(date)) return '쉬는 날';
  return null;
}
