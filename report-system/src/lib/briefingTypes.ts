import { shiftDay, todayIso } from './week';

/**
 * 대표님 보고 신청: 직원이 전날 오후 7시까지 신청 → admin 계정이 당일 아침 대표님께 여쭤 시간을 넣고 확정 → 신청자에게 알림.
 * 대표님은 대시보드에서 오늘 보고 일정을 보고, 보고가 끝나면 완료·지시 등록·서면 보고로 돌리기.
 */
export type BriefingStatus = 'requested' | 'scheduled' | 'done' | 'written' | 'canceled';
export const BRIEFING_STATUS: Record<BriefingStatus, string> = {
  requested: '시간 정하는 중', scheduled: '시간 확정', done: '보고 완료', written: '서면 보고로', canceled: '취소',
};
export const BRIEFING_MINUTES = [10, 20, 30] as const;
export const BRIEFING_DEADLINE = '19:00';

export interface BriefingFile { name: string; url: string; size: number; path?: string }

export interface Briefing {
  id: string;
  requesterId: string;
  /** 보고할 날 YYYY-MM-DD */
  date: string;
  title: string;
  summary: string;
  siteId: string | null;
  minutes: number;
  /** 같이 들어올 사람 */
  withIds: string[];
  urgent: boolean;
  /** 마감(보고 전 근무일 오후 7시)이 지나 신청함 */
  late: boolean;
  status: BriefingStatus;
  /** 확정 시간 'HH:MM' */
  time: string | null;
  /** 일정 담당자·대표님 메모 (신청자도 본다) */
  note: string;
  files: BriefingFile[];
  createdAt: string;
  updatedAt: string;
}

export interface BriefingInput {
  date: string; title: string; summary: string; siteId: string | null; minutes: number; withIds: string[]; urgent: boolean; files: File[];
}

export interface BriefingsApi {
  /** 내가 볼 수 있는 신청 (직원: 내 것과 같이 들어가는 것, admin 계정·대표님: 전부). from~to 날짜 */
  list(from: string, to: string): Promise<Briefing[]>;
  request(input: BriefingInput): Promise<Briefing>;
  /** 신청자: 시간 확정 전이면 고치기·취소 */
  cancel(id: string): Promise<void>;
  /** admin 계정·대표님: 시간 넣기(확정은 따로), 상태 바꾸기, 메모, 다른 날로 */
  update(id: string, patch: Partial<Pick<Briefing, 'time' | 'status' | 'note' | 'date'>>): Promise<Briefing>;
  /** admin 계정: 시간이 들어간 신청을 확정하고 신청자·같이 들어올 사람에게 알림 (+ 공유 캘린더) */
  confirm(ids: string[]): Promise<number>;
  /** 대표님: 보고 받고 그 자리에서 지시 등록 (이번 주 그 사람 지시사항에 한 줄) */
  addDirective(id: string, text: string): Promise<void>;
}

const isWeekend = (iso: string) => { const d = new Date(`${iso}T00:00:00`).getDay(); return d === 0 || d === 6; };
export const nextBusinessDay = (iso: string) => { let d = shiftDay(iso, 1); while (isWeekend(d)) d = shiftDay(d, 1); return d; };
export const prevBusinessDay = (iso: string) => { let d = shiftDay(iso, -1); while (isWeekend(d)) d = shiftDay(d, -1); return d; };

/** 그 날 보고의 신청 마감: 직전 근무일 오후 7시 (월요일 보고는 금요일 오후 7시) */
export function deadlineFor(date: string): Date {
  return new Date(`${prevBusinessDay(date)}T${BRIEFING_DEADLINE}:00`);
}

/** 지금 시각 (체험판은 '오늘' 날짜를 고정해 쓰므로 날짜는 시스템의 오늘 + 지금 시각) */
export function nowLocal(): Date {
  const n = new Date();
  return new Date(`${todayIso()}T${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}:00`);
}

/** 새 신청의 기본 날짜: 지금 마감 전이면 다음 근무일, 지났으면 그다음 근무일 */
export function defaultBriefingDate(now = nowLocal()): string {
  const first = nextBusinessDay(todayIso());
  return now < deadlineFor(first) ? first : nextBusinessDay(first);
}

export const isLate = (date: string, at = nowLocal()) => at >= deadlineFor(date);
