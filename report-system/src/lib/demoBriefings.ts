import { ApiError, newId } from './api';
import { blobToDataUrl } from './image';
import { isLate, nextBusinessDay, type Briefing, type BriefingsApi } from './briefingTypes';
import type { Member } from './types';
import { isOwner } from './workmapTypes';
import { todayIso } from './week';

/** 체험판 대표님 보고 신청 (이 브라우저에만 저장) */
export function createDemoBriefings(ctx: { me(): Member; members(): Member[]; key: string; appendDirective(memberId: string, line: string): void; addEvent(title: string, date: string, time: string): void }): BriefingsApi {
  const K = `${ctx.key}-briefings`;
  const read = (): Briefing[] => {
    try { const v = JSON.parse(localStorage.getItem(K) ?? ''); if (Array.isArray(v)) return v; } catch { /* 처음 */ }
    return seed();
  };
  const write = (v: Briefing[]) => { try { localStorage.setItem(K, JSON.stringify(v)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 60));
  const canManage = (m: Member) => isOwner(m) || m.isCeo;

  /** 견본: 오늘 보고 신청 몇 건 */
  function seed(): Briefing[] {
    const ms = ctx.members().filter((m) => m.active && m.departmentId);
    const today = todayIso();
    const at = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const pick = (i: number) => ms[i % Math.max(1, ms.length)]?.id ?? '';
    const b = (i: number, p: Partial<Briefing>): Briefing => ({
      id: newId('bf'), requesterId: pick(i), date: today, title: '', summary: '', siteId: null, minutes: 20, withIds: [], urgent: false, late: false,
      status: 'requested', time: null, note: '', files: [], createdAt: at(20 + i), updatedAt: at(20 + i), ...p,
    });
    const list = [
      b(0, { title: '가나다교회 설계변경 물량 협의 결과', summary: '감리단과 설계변경 물량 1차 협의 완료\n추가 공사비 약 1.2억 예상, 발주처 승인 필요\n이번 주 금요일까지 회신 요청', minutes: 20 }),
      b(3, { title: '견적 2건 제출 전 검토', summary: '사아자교회 리모델링, 머버서교회 신축 견적\n협력업체 단가 비교 완료\n최종 금액 결정 부탁드립니다', minutes: 30, withIds: [pick(0)] }),
      b(4, { title: '동절기 안전관리 계획', summary: '전 현장 동절기 점검 일정(다음 주 월~수)\n난방기구 사용 기준 변경안', minutes: 10, urgent: true, late: true, createdAt: at(2), updatedAt: at(2) }),
      b(5, { title: '협력업체 기성 지급 일정', summary: '11월 기성 3건 지급 일정 확인\n자금 집행 순서 결정 필요', minutes: 10, date: nextBusinessDay(today) }),
    ];
    write(list);
    return list;
  }

  return {
    async list(from, to) {
      const m = ctx.me();
      const all = read().filter((x) => x.date >= from && x.date <= to);
      return delay(canManage(m) ? all : all.filter((x) => x.requesterId === m.id || x.withIds.includes(m.id)));
    },
    async request(input) {
      const m = ctx.me();
      if (!input.title.trim()) throw new ApiError('보고 제목을 써 주세요.');
      const files = [];
      for (const f of input.files) {
        if (f.size > 2 * 1024 * 1024) throw new ApiError('체험판은 2MB 이하 파일만 올릴 수 있습니다.');
        files.push({ name: f.name, url: await blobToDataUrl(f), size: f.size });
      }
      const now = new Date().toISOString();
      const x: Briefing = {
        id: newId('bf'), requesterId: m.id, date: input.date, title: input.title.trim(), summary: input.summary.trim(), siteId: input.siteId, minutes: input.minutes,
        withIds: input.withIds.filter((id) => id !== m.id), urgent: input.urgent, late: isLate(input.date), status: 'requested', time: null, note: '', files, createdAt: now, updatedAt: now,
      };
      write([...read(), x]);
      return delay(x);
    },
    async cancel(id) {
      const m = ctx.me();
      const list = read();
      const x = list.find((y) => y.id === id);
      if (!x) throw new ApiError('신청을 찾을 수 없습니다.');
      if (x.requesterId !== m.id && !canManage(m)) throw new ApiError('신청한 사람만 취소할 수 있습니다.');
      x.status = 'canceled'; x.updatedAt = new Date().toISOString();
      write(list);
      await delay(null);
    },
    async update(id, patch) {
      const m = ctx.me();
      if (!canManage(m)) throw new ApiError('일정은 admin 계정과 대표님만 바꿀 수 있습니다.');
      const list = read();
      const x = list.find((y) => y.id === id);
      if (!x) throw new ApiError('신청을 찾을 수 없습니다.');
      Object.assign(x, patch, { updatedAt: new Date().toISOString() });
      // 날짜를 옮기면 다시 시간을 정한다
      if (patch.date) { x.time = null; if (x.status === 'scheduled') x.status = 'requested'; }
      write(list);
      return delay(structuredClone(x));
    },
    async confirm(ids) {
      const m = ctx.me();
      if (!isOwner(m)) throw new ApiError('일정 확정은 admin 계정이 합니다.');
      const list = read();
      const name = (id: string) => ctx.members().find((y) => y.id === id)?.name ?? '';
      let n = 0;
      for (const x of list.filter((y) => ids.includes(y.id) && y.time && y.status === 'requested')) {
        x.status = 'scheduled'; x.updatedAt = new Date().toISOString(); n++;
        ctx.addEvent(`대표님 보고 · ${name(x.requesterId)}`, x.date, x.time!);
      }
      write(list);
      return delay(n);
    },
    async addDirective(id, text) {
      const m = ctx.me();
      if (!m.isCeo) throw new ApiError('지시 등록은 대표님만 합니다.');
      const x = read().find((y) => y.id === id);
      if (!x || !text.trim()) return;
      ctx.appendDirective(x.requesterId, `${text.trim()} (보고: ${x.title})`);
      await delay(null);
    },
  };
}
