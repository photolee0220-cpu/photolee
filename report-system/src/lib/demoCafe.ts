import { ApiError, newId } from './api';
import { DEFAULT_CAFE, cafeClosed, cafeSlots, isCafeManager, type CafeApi, type CafeReservation, type CafeSettings } from './cafeTypes';
import type { Member } from './types';
import { shiftDay } from './week';

/** 체험판 레이어스 창가석 예약 (이 브라우저에만 저장, 알림은 보내지 않는다) */
export function createDemoCafe(ctx: { me(): Member; members(): Member[]; today: string; key: string }): CafeApi {
  const K = `${ctx.key}-cafe`;
  type Store = { settings: CafeSettings; list: CafeReservation[] };
  const write = (s: Store) => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const read = (): Store => {
    try { const s = JSON.parse(localStorage.getItem(K) ?? '') as Store; if (s?.settings) return s; } catch { /* 처음 */ }
    const sample = ctx.members().some((m) => m.id === 'm_a');
    const at = (d: number, slot: string, memberId: string, party: number, memo: string): CafeReservation =>
      ({ id: newId('cf'), date: shiftDay(ctx.today, d), slot, memberId, party, memo, blocked: false, status: 'booked', createdAt: new Date().toISOString() });
    const s: Store = {
      settings: { ...DEFAULT_CAFE, notice: '임직원 음료 할인\n동행자 할인\n월~토 이용 (공휴일 제외)\n혜택은 본인만 쓸 수 있고 다른 사람에게 넘길 수 없습니다' },
      list: sample ? [at(1, '12:00', 'm_a', 3, '협력업체 미팅'), at(1, '15:00', 'm_b', 2, ''), at(3, '10:00', 'm_c', 4, '건축주 상담')] : [],
    };
    write(s);
    return s;
  };
  const delay = <T,>(v: T, ms = 60) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), ms));
  const manager = () => isCafeManager(ctx.me(), read().settings);

  return {
    async settings() { return delay(read().settings); },
    async saveSettings(next) {
      if (!manager()) throw new ApiError('카페 담당과 관리자만 바꿀 수 있습니다.');
      const s = read();
      if (!/^\d{2}:\d{2}$/.test(next.open) || !/^\d{2}:\d{2}$/.test(next.close) || next.open >= next.close) throw new ApiError('운영 시간을 확인해 주세요.');
      s.settings = { ...next, managerIds: ctx.me().isAdmin ? next.managerIds : s.settings.managerIds, closedDates: [...new Set(next.closedDates)].sort() };
      write(s);
      return delay(s.settings);
    },
    async taken(from, to) {
      const me = ctx.me();
      return delay(read().list.filter((r) => r.status === 'booked' && r.date >= from && r.date <= to)
        .map((r) => ({ date: r.date, slot: r.slot, mine: r.memberId === me.id, id: r.memberId === me.id || manager() ? r.id : null })));
    },
    async mine() {
      const me = ctx.me();
      return delay(read().list.filter((r) => r.memberId === me.id && r.status === 'booked' && r.date >= ctx.today && !r.blocked).sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot)));
    },
    async list(from, to) {
      if (!manager()) throw new ApiError('예약 명단은 카페 담당과 관리자만 볼 수 있습니다.');
      return delay(read().list.filter((r) => r.status === 'booked' && r.date >= from && r.date <= to).sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot)));
    },
    async reserve(input) {
      const s = read();
      const me = ctx.me();
      const block = !!input.block && manager();
      if (!block && input.date <= ctx.today) throw new ApiError('예약은 하루 전까지 해 주세요. 오늘 이용은 카페에 직접 문의해 주세요.');
      if (input.date < ctx.today) throw new ApiError('지난 날짜입니다.');
      if (input.date > shiftDay(ctx.today, s.settings.daysAhead)) throw new ApiError(`예약은 ${s.settings.daysAhead}일 뒤까지 받습니다.`);
      const closed = cafeClosed(input.date, s.settings);
      if (closed) throw new ApiError(`${closed}은 예약을 받지 않습니다.`);
      if (!cafeSlots(s.settings).includes(input.slot)) throw new ApiError('예약할 수 없는 시간입니다.');
      if (s.list.some((r) => r.status === 'booked' && r.date === input.date && r.slot === input.slot)) throw new ApiError('방금 다른 분이 예약했습니다. 다른 시간을 골라 주세요.');
      const party = Math.max(1, Math.min(10, Math.round(input.party || 1)));
      const r: CafeReservation = { id: newId('cf'), date: input.date, slot: input.slot, memberId: me.id, party, memo: input.memo.trim().slice(0, 100), blocked: block, status: 'booked', createdAt: new Date().toISOString() };
      s.list.push(r);
      write(s);
      return delay(r);
    },
    async cancel(id) {
      const s = read();
      const r = s.list.find((x) => x.id === id);
      if (!r || r.status !== 'booked') throw new ApiError('이미 취소된 예약입니다.');
      if (r.memberId !== ctx.me().id && !manager()) throw new ApiError('본인 예약만 취소할 수 있습니다.');
      r.status = 'cancelled';
      write(s);
      await delay(null);
    },
  };
}
