import type { NewsApi } from './news';
import type {
  AiSummary, AppSettings, Attachment, Comment, Department, Directive, Entry, Grant, Member, NewAttachmentInput, NewMemberInput, NewPhotoInput, Photo, SaveDirectiveInput, SaveEntryInput, Site, Snapshot, StageDef, StorageUsage, WeekId, BackupInfo, DirectiveStatus, EntryVersion, SiteSummary, SiteField, PendingFeedback, MediaItem,
  CalendarEvent, DashboardPrefs, DataExportLog, SiteExportData, DailyComment, DailyPhoto, DailyReport, DailySnapshot, SaveDailyInput, DayStatus, SearchDoc, RecordHit, AskAnswer, MemoData, YouTubeVideo,
} from './types';
import type { TalkApi } from './talkTypes';
import type { WorkmapApi } from './workmapTypes';
import type { BriefingsApi } from './briefingTypes';
import type { IssuesApi } from './issueTypes';
import type { CafeApi } from './cafeTypes';
import type { AssistantApi } from './assistantTypes';
import type { FeasibilityApi } from './feasibility';

export interface WeekSummary {
  weekId: WeekId;
  entryCount: number;
  writers: number;
}

export interface SiteHistoryItem {
  weekId: WeekId;
  directive: Directive | null;
  entries: Entry[];
  photos: Photo[];
}

/** 찾을 낱말 하나. 현장·사람 이름과 맞으면 그 현장·사람의 보고도 맞는 것으로 본다 */
export interface SearchTerm { word: string; siteIds: string[]; memberIds: string[] }

export interface Api {
  mode: 'demo' | 'supabase';
  getSession(): Promise<Member | null>;
  signIn(username: string, password: string): Promise<Member>;
  signOut(): Promise<void>;
  changePassword(newPassword: string): Promise<void>;
  /** 업무보고 작성 안내 [확인] 기록 */
  ackNotice(): Promise<void>;
  /** 내 대시보드 화면 설정 저장 (본인만, null이면 기본으로) */
  saveDashboard(p: DashboardPrefs | null): Promise<void>;

  loadWeek(weekId: WeekId): Promise<Snapshot>;
  listWeeks(): Promise<WeekSummary[]>;
  siteHistory(siteId: string): Promise<SiteHistoryItem[]>;
  saveEntry(input: SaveEntryInput): Promise<Entry>;
  saveDirective(input: SaveDirectiveInput): Promise<Directive>;
  addComment(entryId: string, content: string): Promise<Comment>;
  /** 내가 쓴 피드백 고치기 (상대가 확인하기 전까지만) */
  editComment(id: string, content: string): Promise<Comment>;
  acknowledgeComment(id: string): Promise<void>;
  deleteComment(id: string): Promise<void>;
  uploadPhoto(input: NewPhotoInput): Promise<Photo>;
  deletePhoto(id: string): Promise<void>;
  uploadAttachment(input: NewAttachmentInput): Promise<Attachment>;
  deleteAttachment(id: string): Promise<void>;
  /** 파일 내려받기 (서버는 잠깐 쓰는 서명 주소로 받는다) */
  downloadAttachment(a: Attachment): Promise<void>;
  /** 대표 전용 AI 주간 요약 */
  getAiSummary(weekId: WeekId): Promise<AiSummary | null>;
  generateAiSummary(weekId: WeekId, prompt: string, sourceUpdatedAt: string): Promise<AiSummary>;
  getSettings(): Promise<AppSettings>;
  /** 지시사항 처리 상태 (담당자·대표·관리자) */
  setDirectiveStatus(id: string, status: DirectiveStatus): Promise<Directive>;
  /** 지난 주차까지 모든 지시사항 (볼 수 있는 것만), 최신 주차부터 */
  directiveHistory(): Promise<Directive[]>;
  /** 내가 쓴(또는 함께 고친) 현장 보고의 주차·현장. 지시사항 탭에서 '내 현장 지시'만 고를 때 쓴다 */
  mySiteReports(): Promise<{ siteId: string; weekId: string }[]>;
  /** 확인 전인 대표·본부장 피드백 (지난 주차 포함) */
  pendingFeedback(): Promise<PendingFeedback[]>;
  /** 보고 칸의 예전 내용, 최신순 */
  entryHistory(entryId: string): Promise<EntryVersion[]>;
  /** 대표·관리자: 현장 기간 요약 */
  getSiteSummary(siteId: string): Promise<SiteSummary | null>;
  generateSiteSummary(siteId: string, months: number, prompt: string): Promise<SiteSummary>;
  push: {
    /** 이 브라우저에서 알림을 쓸 수 있는지 (체험판은 불가) */
    available: boolean;
    publicKey(): Promise<string>;
    save(sub: PushSubscriptionJSON): Promise<void>;
    remove(endpoint: string): Promise<void>;
    test(): Promise<number>;
  };
  /** 일일 업무보고 (볼 수 있는 사람의 것만) */
  daily: {
    load(date: string): Promise<DailySnapshot>;
    /** 내 칸 저장. 당일에만 (관리자는 언제나). 내용을 비우고 현장 칸이면 칸이 지워진다 */
    save(input: SaveDailyInput): Promise<DailyReport | null>;
    uploadPhoto(input: { date: string; siteId: string | null; blob: Blob; width: number; height: number }): Promise<DailyPhoto>;
    deletePhoto(id: string): Promise<void>;
    addComment(date: string, memberId: string, content: string): Promise<DailyComment>;
    editComment(id: string, content: string): Promise<DailyComment>;
    acknowledge(id: string): Promise<void>;
    deleteComment(id: string): Promise<void>;
    /** 내 일일보고에 달린 확인 전 피드백 (지난 날짜 포함) */
    pending(): Promise<DailyComment[]>;
    /** from~to에 걸친 근무 상태 중 볼 수 있는 것 */
    statuses(from: string, to: string): Promise<DayStatus[]>;
    /** 본인·부서장·관리자 */
    saveStatus(s: DayStatus): Promise<DayStatus>;
    removeStatus(id: string): Promise<void>;
  };
  /** 대표 전용: 보고 검색과 AI 답변 */
  ask: {
    /** from(포함) 이후의 주간·일일보고와 지시 (부서원 보고는 제외) */
    corpus(from: string): Promise<SearchDoc[]>;
    answer(prompt: string): Promise<AskAnswer>;
    /** 대표님·관리자: 일일보고·주간보고·지시·피드백 글에서 낱말로 찾기. 낱말이 여러 개면 모두 들어간 것만 (현장·사람 이름도 된다) */
    search(terms: SearchTerm[]): Promise<RecordHit[]>;
  };
  /** 나만 보는 메모 (본인만 읽고 쓴다) */
  memo: {
    load(): Promise<MemoData>;
    save(m: MemoData): Promise<MemoData>;
  };
  /** 업무 분석 (찐관리자 admin 계정만) */
  workmap: WorkmapApi;
  /** 이슈 기록장·사람별 기록 (찐관리자 admin 계정만, 공유한 것은 대표님도) */
  issues: IssuesApi;
  /** 직원 복지: 레이어스 창가석 예약 */
  cafe: CafeApi;
  /** 관리자 AI 비서 (찐관리자 admin 계정만) */
  assistant: AssistantApi;
  /** 사업성 검토 (대표님·관리자·지정한 사람만) */
  feasibility: FeasibilityApi;
  /** 뉴스 (전 직원) */
  news: NewsApi;
  /** 대표님 보고 신청 */
  briefings: BriefingsApi;
  /** 사닥다리 유튜브 최근 영상 */
  youtube: {
    videos(channelUrl: string): Promise<YouTubeVideo[]>;
  };
  /** 공유 캘린더 */
  calendar: {
    /** from~to(포함)에 걸치는 일정 중 볼 수 있는 것 */
    list(from: string, to: string): Promise<CalendarEvent[]>;
    save(e: CalendarEvent): Promise<CalendarEvent>;
    remove(id: string): Promise<void>;
  };
  /** 다른 사람이 바꾼 내용이 생기면 호출된다 */
  subscribe(onChange: () => void): () => void;
  /** 소통: 공지·채팅방·문의·회의록 (체험판 먼저) */
  talk: TalkApi;

  admin: {
    saveSite(site: Site): Promise<Site>;
    /** 현장과 그 현장의 모든 주차 기록(보고·지시·피드백·사진·첨부)을 영구 삭제 */
    deleteSite(id: string): Promise<void>;
    saveSiteField(f: SiteField): Promise<SiteField>;
    /** 항목을 지우면 현장마다 넣은 값도 화면에서 사라진다 */
    deleteSiteField(id: string): Promise<void>;
    /** 기간의 사진·첨부파일 목록과 내려받기 주소 (fromWeek 이상, beforeWeek 미만) */
    listMedia(fromWeek: WeekId | null, beforeWeek: WeekId): Promise<MediaItem[]>;
    /** 현장 자료 내려받기: 한 현장·기간(YYYY-MM-DD, 포함)의 일일보고 사진·주간보고 사진·첨부와 그날 보고 내용 */
    siteExport(siteId: string, from: string | null, to: string | null): Promise<SiteExportData>;
    /** 내려받기 기록 남기기·최근 기록 */
    logExport(x: { siteId: string; from: string | null; to: string | null; kinds: string[]; files: number; bytes: number }): Promise<void>;
    listExports(): Promise<DataExportLog[]>;
    saveStage(stage: StageDef): Promise<StageDef>;
    /** 현장이 남아 있는 단계는 지울 수 없다 */
    deleteStage(id: string): Promise<void>;
    saveDepartment(d: Department): Promise<Department>;
    deleteDepartment(id: string): Promise<void>;
    setGrants(viewerDepartmentId: string, targetIds: string[]): Promise<Grant[]>;
    createMember(input: NewMemberInput): Promise<Member>;
    updateMember(m: Member): Promise<Member>;
    /** 같은 부서 안 사람 순서 (앞에서부터 1, 2, 3 …) */
    setMemberOrder(ids: string[]): Promise<void>;
    /** 로그인 아이디 변경 (비밀번호는 그대로) */
    changeUsername(memberId: string, username: string): Promise<Member>;
    resetPassword(memberId: string, password: string): Promise<void>;
    saveSettings(s: AppSettings): Promise<AppSettings>;
    storageUsage(): Promise<StorageUsage>;
    /** 이 주차보다 오래된 사진·첨부파일을 지운다 (보고 글은 남김) */
    cleanupMedia(beforeWeekId: WeekId): Promise<{ photos: number; files: number; bytes: number }>;
    listBackups(): Promise<BackupInfo[]>;
    createBackup(): Promise<void>;
    downloadBackup(b: BackupInfo): Promise<void>;
    /** 알림을 켜 둔 사람 */
    pushMembers(): Promise<string[]>;
  };

  /** 데모 전용: 계정 전환 */
  demo?: {
    accounts(): Member[];
    signInAs(memberId: string): Promise<Member>;
    reset(): void;
  };
}

export const newId = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export class ApiError extends Error {}
