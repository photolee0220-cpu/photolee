import type { DayStatus, Directive, WeekId } from './types';

/**
 * 이슈 기록장: 보고에 나온 문제와 해결 과정을 한 묶음으로 모은다.
 *  · AI가 보고를 읽고 "이슈 후보"를 찾으면, 관리자가 확인한 것만 기록장에 들어간다
 *  · 찐관리자(admin 계정)만 읽고 쓴다. [대표님께 공유]한 것만 대표님이 본다
 *  · 사람별 기록(작성률·지시 처리·담당 이슈·관리자 메모)은 인사평가 참고 자료로 뽑을 수 있다
 */

export type IssueCategory = 'complaint' | 'defect' | 'safety' | 'client' | 'design' | 'material' | 'schedule' | 'cost' | 'etc';
export const ISSUE_CATEGORIES: { id: IssueCategory; label: string }[] = [
  { id: 'complaint', label: '민원' },
  { id: 'defect', label: '하자·품질' },
  { id: 'safety', label: '안전' },
  { id: 'client', label: '발주처·감리' },
  { id: 'design', label: '설계변경' },
  { id: 'material', label: '자재·장비' },
  { id: 'schedule', label: '공정·일정' },
  { id: 'cost', label: '기성·비용' },
  { id: 'etc', label: '기타' },
];
export const categoryLabel = (c: IssueCategory) => ISSUE_CATEGORIES.find((x) => x.id === c)?.label ?? '기타';

export type IssueStatus = 'open' | 'done';

/** 근거가 된 보고 */
export interface IssueSource {
  kind: 'daily' | 'weekly';
  /** 보고 id (일일보고 칸 또는 주간보고 칸) */
  id: string;
  /** 일일은 그날, 주간은 보고일(월) */
  date: string;
  memberId: string | null;
  siteId: string | null;
  departmentId: string | null;
}

export type IssueEventKind = 'open' | 'progress' | 'resolve' | 'note';
export const EVENT_LABEL: Record<IssueEventKind, string> = { open: '발생', progress: '진행', resolve: '해결', note: '메모' };

export interface IssueEvent {
  id: string;
  date: string;
  kind: IssueEventKind;
  /** 한 줄 요약 */
  text: string;
  /** 보고 원문 인용 (관리자 메모는 빈 문자열) */
  quote: string;
  source: IssueSource | null;
}

export interface Issue {
  id: string;
  title: string;
  category: IssueCategory;
  siteId: string | null;
  departmentId: string | null;
  /** 담당 (보고를 쓴 사람에서 자동으로, 관리자가 고칠 수 있다) */
  memberIds: string[];
  status: IssueStatus;
  openedOn: string;
  closedOn: string | null;
  /** 어떻게 해결했나 */
  resolution: string;
  /** 다음에 참고할 점 (사례집) */
  lesson: string;
  /** 대표님께 공유 */
  shared: boolean;
  sharedAt: string | null;
  events: IssueEvent[];
  createdAt: string;
  updatedAt: string;
}

/** AI가 찾은 후보. 새 이슈이거나(targetIssueId 없음) 기존 이슈에 붙일 새 내용 */
export interface IssueCandidate {
  id: string;
  targetIssueId: string | null;
  title: string;
  category: IssueCategory;
  siteId: string | null;
  departmentId: string | null;
  memberIds: string[];
  events: IssueEvent[];
  /** 보고에 해결이 보이면 AI가 적은 해결 방법 */
  resolution: string;
  lesson: string;
  status: 'pending' | 'accepted' | 'dismissed';
  createdAt: string;
}

/** AI 보고 읽기 진행 상태 */
export interface IssueScan {
  id: string;
  from: string;
  to: string;
  status: 'running' | 'done' | 'error';
  /** 나눠 읽는 구간(주) 수 */
  total: number;
  done: number;
  /** 찾은 후보 수 */
  found: number;
  error: string | null;
  startedAt: string;
}

export type NoteKind = 'good' | 'concern' | 'note';
export const NOTE_KIND: { id: NoteKind; label: string }[] = [
  { id: 'good', label: '잘한 점' },
  { id: 'concern', label: '아쉬운 점' },
  { id: 'note', label: '메모' },
];

/** 관리자 메모: 사실 위주로 짧게. 인사평가 참고 자료에 들어간다 */
export interface MemberNote {
  id: string;
  memberId: string;
  date: string;
  kind: NoteKind;
  text: string;
  shared: boolean;
  createdAt: string;
}

/** 사람별 기록에 쓰는 기간 안의 활동 */
export interface Activity {
  /** 일일보고를 쓴 날 (사람·날짜) */
  daily: { memberId: string; date: string }[];
  /** 주간보고를 쓴 주 (사람·보고일) */
  weekly: { memberId: string; weekId: WeekId }[];
  /** 기간에 내려온 개인 지시 */
  directives: Directive[];
  /** 휴가·출장 등 */
  leaves: DayStatus[];
}

export interface IssuesApi {
  /** 기록장 전부 (최근 것부터) */
  list(): Promise<Issue[]>;
  save(i: Issue): Promise<Issue>;
  remove(id: string): Promise<void>;
  /** 확인 대기 중인 후보 */
  candidates(): Promise<IssueCandidate[]>;
  /** 후보를 (고친 내용으로) 기록장에 넣는다. 새 이슈면 만들고, 기존 이슈면 내용을 덧붙인다 */
  accept(c: IssueCandidate): Promise<Issue>;
  dismiss(id: string): Promise<void>;
  /** from~to 보고를 AI가 읽기 시작 (이미 읽은 날은 건너뜀). 결과는 뒤에서 만들어진다 */
  scan(from: string, to: string): Promise<void>;
  /** 진행 상태 (진행 중이면 다음 구간을 읽게 한다) */
  scans(): Promise<IssueScan[]>;
  /** AI가 이미 읽은 마지막 날 (없으면 null) */
  scannedUntil(): Promise<string | null>;
  /** 가장 오래된 보고 날짜 (지난 보고 전체 읽기에 쓴다) */
  firstReportDate(): Promise<string | null>;
  notes(): Promise<MemberNote[]>;
  saveNote(n: MemberNote): Promise<MemberNote>;
  removeNote(id: string): Promise<void>;
  activity(from: string, to: string): Promise<Activity>;
  /** 대표님: 관리자가 공유한 것만 */
  shared(): Promise<{ issues: Issue[]; notes: MemberNote[] }>;
}

/** 같은 현장·같은 종류가 60일 안에 2번 이상이면 "반복" */
export function repeats(all: Issue[], i: Issue): number {
  if (!i.siteId) return 0;
  const t = Date.parse(i.openedOn);
  return all.filter((x) => x.siteId === i.siteId && x.category === i.category && Math.abs(Date.parse(x.openedOn) - t) <= 60 * 86400000).length;
}

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
