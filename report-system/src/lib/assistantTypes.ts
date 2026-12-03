/**
 * 관리자 AI 비서 (찐관리자 admin 계정만)
 *  · 보고·지시·일정·채팅방 등을 읽고 정리·조회·초안을 만든다
 *  · 시스템을 바꾸는 일은 '제안'으로만 온다 → 관리자가 [실행]을 눌러야 바뀐다 (실행은 관리자 본인 권한으로)
 *  · 대화는 이 기기에만 남는다 (서버에 저장하지 않음)
 */

interface ActionBase { id: string; summary: string; reason: string }
export type AssistantAction =
  | (ActionBase & { type: 'room_members'; roomId: string; add: string[]; remove: string[] })
  | (ActionBase & { type: 'create_room'; name: string; siteId: string | null; memberIds: string[] })
  | (ActionBase & { type: 'calendar_event'; title: string; startDate: string; endDate: string; time: string; siteId: string | null; memo: string });

export interface AssistantMessage {
  role: 'user' | 'assistant';
  text: string;
  actions?: AssistantAction[];
  /** 실행했거나 건너뛴 제안 */
  done?: Record<string, 'done' | 'skipped'>;
  note?: string;
  at: string;
}

export interface AssistantReply { reply: string; actions: AssistantAction[]; model: string; note?: string }

export interface AssistantApi {
  /** 지금까지의 대화(글만)를 보내 답을 받는다 */
  ask(messages: { role: 'user' | 'assistant'; text: string }[]): Promise<AssistantReply>;
}

export const ASSISTANT_SUGGESTIONS = [
  '오늘 일일보고 안 쓴 사람 알려줘',
  '이번 주 대표님 지시사항 중 아직 안 끝난 것 정리해줘',
  '지난주 현장별 주요 내용을 표로 정리해줘',
  '다음 주 캘린더 일정과 휴가자 정리해줘',
  '시무식 안내 공지 초안 써줘',
];
