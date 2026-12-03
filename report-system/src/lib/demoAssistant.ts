import { ApiError, newId } from './api';
import { writesDaily } from './access';
import type { AssistantAction, AssistantApi } from './assistantTypes';
import type { ChatRoom } from './talkTypes';
import type { DailyReport, DayStatus, Member, Site } from './types';
import { isOwner } from './workmapTypes';

/** 체험판 AI 비서: AI 대신 견본 데이터로 정해진 몇 가지 질문에 답한다 */
export function createDemoAssistant(ctx: {
  me(): Member; members(): Member[]; sites(): Site[]; daily(): DailyReport[]; dayStatus(): DayStatus[]; rooms(): Promise<ChatRoom[]>; today: string;
}): AssistantApi {
  const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 700));
  return {
    async ask(messages) {
      if (!isOwner(ctx.me())) throw new ApiError('AI 비서는 관리자(admin) 계정만 쓸 수 있습니다.');
      const q = messages[messages.length - 1]?.text ?? '';
      const ms = ctx.members().filter((m) => m.active);
      const who = (m: Member) => `${m.name} ${m.title}`.trim();
      const note = '(체험판: 견본 답입니다. 실제 사이트에서는 AI가 시스템 기록을 직접 찾아 답합니다)';

      if (/안\s*쓴|미작성|안 쓴/.test(q)) {
        const date = ctx.today;
        const wrote = new Set(ctx.daily().filter((r) => r.date === date && r.content.trim()).map((r) => r.authorId));
        const off = new Set(ctx.dayStatus().filter((s) => s.startDate <= date && s.endDate >= date).map((s) => s.memberId));
        const expect = ms.filter(writesDaily);
        const not = expect.filter((m) => !wrote.has(m.id) && !off.has(m.id));
        const rows = not.map((m) => `| ${who(m)} | ${m.affiliation === 'site' ? '현장' : '본사'} |`).join('\n');
        return delay({ model: 'demo', actions: [], reply: `**${date} 일일보고: ${expect.length}명 중 ${expect.length - not.length}명 작성**, 안 쓴 사람은 ${not.length}명입니다.\n\n| 이름 | 소속 |\n|---|---|\n${rows || '| 없음 | |'}\n\n휴가·출장 등 근무 상태가 있는 사람은 뺐습니다. 안 쓴 분들께 알림을 보내려면 일일 보고 화면의 미작성 알림을 쓰시면 됩니다.\n\n${note}` });
      }
      if (/방/.test(q) && /(넣|추가|빼)/.test(q)) {
        const rooms = await ctx.rooms();
        const room = rooms.find((r) => r.kind === 'site') ?? rooms[0];
        const target = ms.find((m) => q.includes(m.name)) ?? ms.find((m) => m.isAdmin);
        if (!room || !target) return delay({ model: 'demo', actions: [], reply: `어느 방에 누구를 넣을지 이름으로 알려 주세요.\n\n${note}` });
        const action: AssistantAction = { id: newId('act'), type: 'room_members', roomId: room.id, add: [target.id], remove: [], summary: `'${room.name}' 방에 ${who(target)} 넣기`, reason: '요청하신 인원 추가' };
        return delay({ model: 'demo', actions: [action], reply: `'${room.name}' 방에 **${who(target)}**을(를) 넣는 것을 제안합니다. 아래 [실행]을 누르면 바로 들어갑니다.\n\n${note}` });
      }
      if (/일정|캘린더/.test(q) && /(등록|넣|잡아)/.test(q)) {
        const site = ctx.sites()[0];
        const action: AssistantAction = { id: newId('act'), type: 'calendar_event', title: '시무식', startDate: '2027-01-04', endDate: '2027-01-04', time: '10:00', siteId: null, memo: '전 직원 참석, 업무보고 시스템 안내', summary: "캘린더에 '시무식' 등록 · 2027-01-04 10:00", reason: '' };
        return delay({ model: 'demo', actions: [action], reply: `**시무식** 일정을 1월 4일 10시로 등록하는 것을 제안합니다.${site ? '' : ''} 날짜가 다르면 말씀해 주세요.\n\n${note}` });
      }
      if (/공지|초안|안내문/.test(q)) {
        return delay({ model: 'demo', actions: [], reply: `**[공지] 2027년 시무식 및 업무보고 시스템 전사 도입 안내**\n\n안녕하세요. 2027년 시무식을 아래와 같이 진행합니다.\n\n- 일시: 2027년 1월 4일(월) 오전 10시\n- 장소: 본사 대회의실\n- 내용: 대표이사 신년사, 2027년 업무보고 시스템 전 현장 도입 안내\n\n시무식 이후부터 **모든 현장에서 일일보고를 업무보고 시스템으로** 올립니다. 휴대폰에 앱 설치와 알림 켜기를 미리 해 주시면 당일 안내가 빨라집니다.\n\n${note}` });
      }
      const sites = ctx.sites().filter((s) => !s.archived);
      return delay({ model: 'demo', actions: [], reply: `시스템 기록을 찾아 정리해 드립니다. 예를 들면 이런 일을 할 수 있습니다.\n\n- 일일·주간보고 작성 현황, 안 쓴 사람\n- 현장별·사람별 보고 요약 (진행 중 현장 ${sites.length}곳)\n- 대표님 지시사항 처리 상태\n- 캘린더 일정·휴가자 정리\n- 공지·안내문 초안\n- 채팅방 인원 넣기·빼기, 일정 등록 (제안 → [실행])\n\n${note}` });
    },
  };
}
