import type { SearchDoc, Site } from './types';

/** 소통(공지·채팅방) 데이터. 체험판에서 먼저 보여 주고, 승인 뒤 서버에 붙인다 */

/** group: 부서방·소장방 등 일반 방 / site: 현장방(회의록 칸) / inquiry: 신규 교회건축 문의방 / safety: 안전방 / dm: 1:1 */
export type RoomKind = 'group' | 'site' | 'inquiry' | 'safety' | 'dm';

export const ROOM_KIND_LABEL: Record<RoomKind, string> = {
  group: '일반', site: '현장', inquiry: '문의', safety: '안전', dm: '1:1',
};

export interface ChatRoom {
  id: string;
  kind: RoomKind;
  name: string;
  /** 현장방이면 그 현장 */
  siteId: string | null;
  /** 들어 있는 사람 (관리자가 넣고 뺀다. 1:1은 두 사람) */
  memberIds: string[];
  /** 방 맨 위에 고정한 공지 */
  pinned: string;
  pinnedBy: string | null;
  pinnedAt: string | null;
  /** 이 방 알림을 끈 사람 */
  mutedBy: string[];
  /** 현장방: 정기 회의 요일 (0=일 … 6=토), 없으면 null */
  meetingDow: number | null;
  sort: number;
  createdAt: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  kind: 'image' | 'file';
  /** 체험판은 data URL, 서버는 잠깐 쓰는 서명 주소 */
  url: string;
  /** 서버 저장 위치 */
  path?: string;
  size: number;
  width?: number;
  height?: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  authorId: string;
  text: string;
  attachments: ChatAttachment[];
  replyToId: string | null;
  /** @로 부른 사람 */
  mentions: string[];
  createdAt: string;
  editedAt: string | null;
  /** 보낸 뒤 5분 안에 본인이 지운 메시지 */
  deleted: boolean;
  /** 문의방: 어느 문의 카드의 대화인지 */
  inquiryId: string | null;
  /** 대표님이 지시로 등록한 메시지 */
  directive: { memberIds: string[]; siteId: string | null; by: string; at: string } | null;
  /** 안전 전달 (대표님이 보낸 주의 안내) */
  safety: boolean;
  /** 시스템 안내 (회의록 요청, 지시 등록 알림 등) */
  system: boolean;
  /** 관리자가 가린 메시지 (다시 보이게 할 수 있다) */
  hidden: { by: string; at: string } | null;
  /** 이 메시지에 붙인 파일 중 자료실에 들어간 종류 */
  docCategory: string | null;
  /** 공감: 표시 → 누른 사람들 */
  reactions?: Record<string, string[]>;
}

/** 공감 표시 (카톡 공감처럼) */
export const REACTIONS: { emoji: string; label: string }[] = [
  { emoji: '👍', label: '좋아요' }, { emoji: '✅', label: '확인' }, { emoji: '❤️', label: '감사' }, { emoji: '😊', label: '웃음' }, { emoji: '🙏', label: '부탁' }, { emoji: '😮', label: '놀람' },
];

/** 방 목록 한 줄: 방 + 마지막 메시지 + 안 읽은 수 + 사람별 마지막으로 읽은 때 */
export interface RoomSummary {
  room: ChatRoom;
  last: ChatMessage | null;
  unread: number;
  /** 사람 id → 마지막으로 읽은 때 (메시지 옆 '안 읽은 사람 수'에 쓴다) */
  reads: Record<string, string>;
  /** 내가 목록 맨 위에 고정한 방 */
  starred?: boolean;
}

/** 공지 받는 사람: 전체 · 본사 직원 · 현장 직원 (직원 관리의 소속 기준) */
export type NoticeAudience = 'all' | 'hq' | 'site';
export const AUDIENCE_LABEL: Record<NoticeAudience, string> = { all: '전체', hq: '본사', site: '현장' };
export const inAudience = (a: NoticeAudience | undefined, m: { affiliation?: 'hq' | 'site' }) => !a || a === 'all' || (m.affiliation ?? 'hq') === a;

export interface Notice {
  id: string;
  title: string;
  body: string;
  authorId: string;
  createdAt: string;
  updatedAt: string;
  /** 직원이 [확인]을 눌러야 하는 공지 */
  requireAck: boolean;
  pinned: boolean;
  /** 긴급 공지: 알림 쉬는 시간·방 알림 끔과 상관없이 울리고, 확인 전까지 화면을 가린다 */
  urgent?: boolean;
  audience?: NoticeAudience;
  /** 사람 id → 읽은 때 */
  reads: Record<string, string>;
  /** 사람 id → [확인] 누른 때 */
  acks: Record<string, string>;
}

export type InquiryStage = 'new' | 'consult' | 'visit' | 'proposal' | 'won' | 'closed' | 'hold' | 'lost';
export const INQUIRY_STAGES: { id: InquiryStage; label: string; open: boolean }[] = [
  { id: 'new', label: '접수', open: true },
  { id: 'consult', label: '상담', open: true },
  { id: 'visit', label: '현장 답사', open: true },
  { id: 'proposal', label: '견적·제안', open: true },
  { id: 'won', label: '계약', open: false },
  { id: 'closed', label: '상담 완료', open: false },
  { id: 'hold', label: '보류', open: false },
  { id: 'lost', label: '무산', open: false },
];
/** 진행 중인 문의가 이 날수 동안 아무 진행이 없으면 담당자에게 알린다 */
export const INQUIRY_STALE_DAYS = 7;

export interface Inquiry {
  id: string;
  church: string;
  region: string;
  contactName: string;
  phone: string;
  scale: string;
  budget: string;
  timing: string;
  /** 소개, 홈페이지, 전화 등 */
  source: string;
  stage: InquiryStage;
  ownerId: string | null;
  note: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** 단계 변경·대화가 마지막으로 있었던 때 */
  lastActivityAt: string;
  /** 현장으로 넘긴 경우 그 현장 */
  siteId: string | null;
}

/** 현장 자료: 회의록·공사일보·주간/월간 공정표 등 (현장방 [자료] 칸과 자료실) */
/** 전체 자료실 한 칸 */
export type ArchiveSource = 'chat' | 'doc' | 'daily' | 'weekly';
export const ARCHIVE_SOURCES: { id: ArchiveSource; label: string }[] = [
  { id: 'chat', label: '채팅' }, { id: 'doc', label: '현장 서류' }, { id: 'daily', label: '일일보고' }, { id: 'weekly', label: '주간보고' },
];
export interface ArchiveItem {
  id: string;
  kind: 'photo' | 'file';
  name: string;
  url: string;
  size: number;
  /** 올린 때 (ISO) */
  at: string;
  authorId: string;
  source: ArchiveSource;
  siteId: string | null;
  /** 채팅이면 그 방 (방 이름은 들어가 있지 않은 방이어도 보여 준다) */
  roomId: string | null;
  roomName: string | null;
  messageId: string | null;
  /** 현장 서류 종류 (회의록·공사일보 …) */
  category: string | null;
  /** 안전 자료의 세부 목록 (위험성평가 등) */
  subcategory?: string | null;
  /** AI·검색용 본문 글자 (PDF·엑셀에서 읽어 둔 것). 없으면 이름으로만 찾는다 */
  text?: string;
  /** 저장소 경로 (서버 AI가 근거로 돌려주는 값) */
  path?: string;
}

/** 자료실 AI 답: 정리한 답 + 근거 자료 */
export interface LibraryAnswer { answer: string; sourceIds: string[]; model?: string }

export const canSeeArchive = (m: { id: string; isCeo: boolean; isAdmin: boolean }, s: TalkSettings | undefined) =>
  m.isCeo || m.isAdmin || !!s?.archiveViewers?.includes(m.id);

export interface SiteDoc {
  id: string;
  siteId: string;
  /** 회의록, 공사일보, 주간공정표 … (관리자가 종류를 더할 수 있다) */
  category: string;
  /** 자료의 날짜 (회의한 날, 일보 날짜 등) YYYY-MM-DD */
  docDate: string;
  title: string;
  note: string;
  fileName: string;
  fileType: 'pdf' | 'image' | 'file';
  /** 체험판은 data URL 또는 견본 파일 주소 */
  url: string;
  size: number;
  /** PDF에서 뽑은 글자 (AI 검색용). 사진·스캔본은 실제 버전에서 AI가 읽어 채운다 */
  text: string;
  uploadedBy: string;
  createdAt: string;
  /** 채팅에 붙여 올렸으면 그 메시지 */
  /** 안전 자료의 세부 목록 (위험성평가 등) */
  subcategory?: string | null;
  messageId: string | null;
}

export const DEFAULT_DOC_CATEGORIES = ['현장사진', '회의록', '공사일보', '주간공정표', '월간공정표', '도면', '안전', '기타'];
/** 자동 분류가 쓰는 종류 (관리자 설정에 없어도 자료실 칸에 나온다) */
export const AUTO_DOC_CATEGORIES = ['현장사진', '회의록', '공사일보', '주간공정표', '월간공정표', '도면', '안전', '기타'];
/** 안전 자료: 한 분류 안에 세부 목록 (직접 입력한 세부 목록도 쓸 수 있다) */
export const SAFETY = '안전';
export const SAFETY_SUBS = ['위험성평가', 'TBM·안전점검', '안전교육', '작업허가', 'MSDS·보호구', '안전관리비', '사고·아차사고', '기타 안전'];
/** 안전 세부 목록 자동 추정 (서버 guess_doc_sub와 같은 규칙) */
export function guessSafetySub(name: string): string {
  if (/위험성 ?평가/i.test(name)) return '위험성평가';
  if (/(tbm|툴박스|점검)/i.test(name)) return 'TBM·안전점검';
  if (/교육/.test(name)) return '안전교육';
  if (/(작업허가|허가서)/.test(name)) return '작업허가';
  if (/(msds|물질안전|보호구)/i.test(name)) return 'MSDS·보호구';
  if (/(안전관리비|산안비)/.test(name)) return '안전관리비';
  if (/(사고|아차)/.test(name)) return '사고·아차사고';
  return '기타 안전';
}
/** 화면 표시용: '안전 › 위험성평가' */
export const docLabel = (category: string | null | undefined, sub?: string | null) => (category === SAFETY && sub ? `${category} › ${sub}` : category ?? '');
/** 현장방에 올린 파일의 자동 분류 (서버 guess_doc_category와 같은 규칙) */
export function guessDocCategory(name: string, image: boolean): string {
  if (image) return '현장사진';
  if (/(안전|위험성 ?평가|tbm|툴박스|작업허가|msds|물질안전|보호구|아차|산안비)/i.test(name)) return SAFETY;
  if (/(회의록|회의|minutes)/i.test(name)) return '회의록';
  if (/(일보|작업일지|daily)/i.test(name)) return '공사일보';
  if (/월간/.test(name) && /공정/.test(name)) return '월간공정표';
  if (/공정/.test(name)) return '주간공정표';
  if (/(도면|\.dwg$|\.dxf$)/i.test(name)) return '도면';
  return '기타';
}
export const MINUTES = '회의록';

/** 대표님께 보이는 '안전 전달 제안' (보고·일정에서 위험 작업을 찾아 문장을 만들어 둔다) */
export interface SafetyTip {
  id: string;
  date: string;
  siteId: string;
  /** 무엇을 보고 제안했는지 (보고·일정 원문 한 줄) */
  sources: string[];
  /** 보낼 문장 초안 */
  text: string;
  /** 기본으로 보낼 방 */
  roomIds: string[];
  status: 'new' | 'sent' | 'dismissed';
}

export interface TalkSettings {
  /** 알림 쉬는 시간: 이 시간에는 채팅 알림을 보내지 않는다 (공지·@부르기는 예외) */
  quiet: { enabled: boolean; from: string; to: string };
  /** 보낸 뒤 본인이 지울 수 있는 시간(분). 관리자는 언제든 가리거나 지운다 */
  deleteMinutes: number;
  /** 전체 공지는 대표님이 쓴다. 켜면 관리자도 쓸 수 있다 */
  adminCanNotice: boolean;
  /** 자료 종류 */
  docCategories: string[];
  /** 전체 자료실(모든 방·보고의 사진과 파일)을 볼 수 있는 사람. 대표님·관리자는 늘 볼 수 있다 */
  archiveViewers: string[];
}

export const DEFAULT_TALK_SETTINGS: TalkSettings = {
  quiet: { enabled: true, from: '22:00', to: '07:00' }, deleteMinutes: 5, adminCanNotice: false, docCategories: [...DEFAULT_DOC_CATEGORIES], archiveViewers: [],
};

/** 처음부터 있는 특별한 방 (관리자는 인원만 넣고 뺀다) */
export const BUILTIN_ROOMS = { inquiry: 'room_inquiry', safety: 'room_safety' } as const;
export const isBuiltinRoom = (r: ChatRoom) => r.kind === 'inquiry' || r.kind === 'safety';

export interface TalkSnapshot {
  rooms: RoomSummary[];
  notices: Notice[];
  inquiries: Inquiry[];
  /** 내가 볼 수 있는 현장 자료 (대표·관리자·임원은 전부, 직원은 들어가 있는 현장방의 것) */
  docs: SiteDoc[];
  settings: TalkSettings;
}

export interface SendMessageInput {
  roomId: string;
  text: string;
  files?: File[];
  replyToId?: string | null;
  inquiryId?: string | null;
  /** 현장방에서 붙인 파일을 자료실에도 넣을 때 그 종류 */
  docCategory?: string | null;
}

export interface NoticeInput {
  id?: string;
  title: string;
  body: string;
  requireAck: boolean;
  pinned: boolean;
  urgent?: boolean;
  /** 새로 쓸 때만 쓰인다 (올린 뒤에는 바꿀 수 없다) */
  audience?: NoticeAudience;
}

export interface TalkApi {
  /** 내가 들어 있는 방, 공지, (문의방 인원이면) 문의 카드, (현장방 인원이면) 회의록 */
  load(): Promise<TalkSnapshot>;
  /** 소통 데이터가 바뀌면 호출된다 (실시간) */
  subscribe(onChange: () => void): () => void;
  messages(roomId: string): Promise<ChatMessage[]>;
  send(input: SendMessageInput): Promise<ChatMessage>;
  /** 본인 메시지 고치기 (고친 기록은 남는다) */
  editMessage(id: string, text: string): Promise<ChatMessage>;
  /** 본인은 보낸 뒤 정해진 시간 안에만, 관리자는 언제든 */
  deleteMessage(id: string): Promise<void>;
  /** 관리자: 가리기 / 다시 보이기 */
  hideMessage(id: string, hidden: boolean): Promise<void>;
  /** 내가 들어 있는 모든 방의 대화에서 찾기 (최신순) */
  searchMessages(q: string): Promise<ChatMessage[]>;
  /** 방에 안내 한 줄 남기기 (일정 등록 알림 등) */
  note(roomId: string, text: string, replyToId?: string | null): Promise<void>;
  /** 방을 내 목록 맨 위에 고정 */
  setStarred(roomId: string, starred: boolean): Promise<void>;
  /** 공감 누르기/풀기 */
  react(messageId: string, emoji: string): Promise<void>;
  markRead(roomId: string): Promise<void>;
  setMuted(roomId: string, muted: boolean): Promise<void>;
  /** 방 공지 고정 (방 인원 누구나, 비우면 내림) */
  pin(roomId: string, text: string): Promise<void>;
  /** 1:1 대화방 열기 (없으면 만든다). 두 사람만 볼 수 있다 */
  openDm(memberId: string): Promise<ChatRoom>;
  /** 대표님: 채팅 메시지를 지시사항으로 등록 (이번 주 지시에 한 줄 덧붙인다) */
  toDirective(input: { messageId: string; text: string; memberIds: string[]; siteId: string | null }): Promise<void>;
  notices: {
    save(n: NoticeInput): Promise<Notice>;
    remove(id: string): Promise<void>;
    read(id: string): Promise<void>;
    ack(id: string): Promise<void>;
    /** 확인 안 한 사람에게 다시 알림. 보낸 사람 수 */
    remind(id: string): Promise<number>;
    /** 알림을 한 대도 켜지 않은 직원 id (공지 쓰는 사람만) */
    pushOff(): Promise<string[]>;
    /** 유튜브 새 영상을 전 직원에게 공지로 알린다 (관리자·대표님) */
    announceVideo(title: string, videoId: string): Promise<void>;
  };
  inquiries: {
    save(i: Inquiry): Promise<Inquiry>;
    remove(id: string): Promise<void>;
    /** 계약 진행: '영업' 단계 현장으로 넘긴다 */
    toSite(id: string): Promise<Site>;
  };
  docs: {
    upload(input: { siteId: string; category: string; sub?: string | null; docDate: string; title: string; note: string; file: File }): Promise<SiteDoc>;
    remove(id: string): Promise<void>;
    /** 현장방에 회의록 요청 안내를 남기고 방 인원에게 알린다 */
    requestMinutes(siteId: string): Promise<void>;
    /** 대표님 AI 검색용: from 이후 자료 중 글자가 있는 것 */
    corpus(from: string): Promise<SearchDoc[]>;
    /** 메시지에 붙은 파일의 자료 (분류 옮기기용) */
    forMessage(messageId: string): Promise<SiteDoc[]>;
    /** 분류 옮기기·제목 고치기 (올린 사람·그 현장방 인원·관리자·대표). 안전이면 세부 목록도 */
    update(docId: string, x: { category: string; sub?: string | null; title?: string }): Promise<SiteDoc>;
    /** 현장 자료 내려받기 (관리자만): 현장 채팅방 파일 메시지와 현장 자료 (기간 YYYY-MM-DD, 포함) */
    exportSite(siteId: string, from: string | null, to: string | null): Promise<{ messages: ChatMessage[]; docs: SiteDoc[] }>;
    /** 제목·메모·파일 이름·본문(PDF 글자)에 검색어가 들어간 자료 id (볼 수 있는 것만) */
    search(q: string): Promise<string[]>;
  };
  safety: {
    /** 어제·오늘 보고와 앞으로 3일 일정에서 찾은 제안 (대표님만). refresh면 새로 찾는다 */
    suggestions(date: string, refresh?: boolean): Promise<SafetyTip[]>;
    send(tip: SafetyTip, text: string, roomIds: string[]): Promise<void>;
    dismiss(tip: SafetyTip): Promise<void>;
  };
  /** 전체 자료실: 1:1을 뺀 모든 방의 사진·파일 + 보고 사진·첨부 (대표님·관리자·권한 받은 사람) */
  archive: {
    list(): Promise<ArchiveItem[]>;
    /** 파일 본문 전체에서 낱말 찾기: 자료 id → 찾은 곳 앞뒤 글 (목록의 본문은 앞부분만 있어서 따로 찾는다) */
    search(word: string): Promise<Record<string, string>>;
  };
  /** 자료실 AI: 질문하면 관련 자료를 골라 정리, 자료 한 건 요약 (요약은 저장해 두고 다시 쓴다) */
  library: {
    ask(question: string): Promise<LibraryAnswer>;
    summarize(item: ArchiveItem): Promise<string>;
  };
  admin: {
    /** 1:1을 뺀 모든 방 (관리자) */
    rooms(): Promise<ChatRoom[]>;
    saveRoom(r: ChatRoom): Promise<ChatRoom>;
    deleteRoom(id: string): Promise<void>;
    saveSettings(s: TalkSettings): Promise<TalkSettings>;
  };
}
