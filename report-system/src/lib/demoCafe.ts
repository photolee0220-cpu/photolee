import { ApiError, newId } from './api';
import { DEFAULT_CAFE, cafeClosed, isCafeManager, overlaps, startTimes, toMin, type CafeApi, type CafeReservation, type CafeSettings } from './cafeTypes';
import type { Member } from './types';
import { shiftDay } from './week';

/** 체험판 레이어스 창가석 예약 (이 브라우저에만 저장, 알림은 보내지 않는다) */
export function createDemoCafe(ctx: { me(): Member; members(): Member[]; today: string; key: string }): CafeApi {
  const K = `${ctx.key}-cafe2`;
  type Store = { settings: CafeSettings; list: CafeReservation[] };
  const write = (s: Store) => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const read = (): Store => {
    try { const s = JSON.parse(localStorage.getItem(K) ?? '') as Store; if (s?.settings) return s; } catch { /* 처음 */ }
    const sample = ctx.members().some((m) => m.id === 'm_a');
    const at = (d: number, start: string, minutes: number, memberId: string, party: number, memo: string, confirmed: boolean): CafeReservation => ({
      id: newId('cf'), date: shiftDay(ctx.today, d), start, minutes, memberId, party, memo, blocked: false,
      status: confirmed ? 'confirmed' : 'requested', createdAt: new Date().toISOString(), confirmedAt: confirmed ? new Date().toISOString() : null,
    });
    const s: Store = {
      settings: { ...DEFAULT_CAFE },
      list: sample ? [at(1, '12:00', 90, 'm_a', 3, '협력업체 미팅', true), at(1, '15:00', 60, 'm_b', 2, '', false), at(3, '10:30', 120, 'm_c', 4, '건축주 상담', true)] : [],
    };
    write(s);
    return s;
  };
  const delay = <T,>(v: T, ms = 60) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), ms));
  const manager = () => isCafeManager(ctx.me(), read().settings);
  const active = (r: CafeReservation) => r.status !== 'cancelled';
  const byTime = (a: CafeReservation, b: CafeReservation) => (a.date + a.start).localeCompare(b.date + b.start);

  return {
    async settings() { return delay(read().settings); },
    async saveSettings(next) {
      if (!manager()) throw new ApiError('카페 담당과 관리자만 바꿀 수 있습니다.');
      const s = read();
      if (!/^\d{2}:\d{2}$/.test(next.open) || !/^\d{2}:\d{2}$/.test(next.close) || next.open >= next.close) throw new ApiError('운영 시간을 확인해 주세요.');
      s.settings = { ...next, managerIds: ctx.me().isAdmin ? next.managerIds : s.settings.managerIds, closedDates: [...new Set(next.closedDates)].sort(), durations: [...new Set(next.durations)].sort((a, b) => a - b) };
      write(s);
      return delay(s.settings);
    },
    async taken(from, to) {
      const me = ctx.me();
      return delay(read().list.filter((r) => active(r) && r.date >= from && r.date <= to)
        .map((r) => ({ date: r.date, start: r.start, minutes: r.minutes, mine: r.memberId === me.id, id: r.memberId === me.id || manager() ? r.id : null })));
    },
    async mine() {
      const me = ctx.me();
      return delay(read().list.filter((r) => r.memberId === me.id && active(r) && r.date >= ctx.today && !r.blocked).sort(byTime));
    },
    async list(from, to) {
      if (!manager()) throw new ApiError('예약 명단은 카페 담당과 관리자만 볼 수 있습니다.');
      return delay(read().list.filter((r) => active(r) && r.date >= from && r.date <= to).sort(byTime));
    },
    async reserve(input) {
      const s = read();
      const me = ctx.me();
      const block = !!input.block && manager();
      if (input.date < ctx.today) throw new ApiError('지난 날짜입니다.');
      if (!block && input.date <= ctx.today) throw new ApiError('예약은 하루 전까지 해 주세요. 오늘 이용은 카페에 직접 문의해 주세요.');
      if (input.date > shiftDay(ctx.today, s.settings.daysAhead)) throw new ApiError(`예약은 ${s.settings.daysAhead}일 뒤까지 받습니다.`);
      const closed = cafeClosed(input.date, s.settings);
      if (closed) throw new ApiError(`${closed}은 예약을 받지 않습니다.`);
      if (!startTimes(s.settings).includes(input.start) || !s.settings.durations.includes(input.minutes) || toMin(input.start) + input.minutes > toMin(s.settings.close)) throw new ApiError('예약할 수 없는 시간입니다.');
      if (overlaps(s.list.filter((r) => active(r) && r.date === input.date), input.start, input.minutes)) throw new ApiError('그 시간에 이미 예약이 있습니다. 다른 시간을 골라 주세요.');
      const r: CafeReservation = {
        id: newId('cf'), date: input.date, start: input.start, minutes: input.minutes, memberId: me.id, party: Math.max(1, Math.min(10, Math.round(input.party || 1))),
        memo: input.memo.trim().slice(0, 100), blocked: block, status: block ? 'confirmed' : 'requested', createdAt: new Date().toISOString(), confirmedAt: block ? new Date().toISOString() : null,
      };
      s.list.push(r);
      write(s);
      return delay(r);
    },
    async confirm(id) {
      if (!manager()) throw new ApiError('카페 담당과 관리자만 확인할 수 있습니다.');
      const s = read();
      const r = s.list.find((x) => x.id === id);
      if (!r || r.status !== 'requested') throw new ApiError('확인할 신청이 아닙니다.');
      r.status = 'confirmed'; r.confirmedAt = new Date().toISOString();
      write(s);
      await delay(null);
    },
    async cancel(id) {
      const s = read();
      const r = s.list.find((x) => x.id === id);
      if (!r || r.status === 'cancelled') throw new ApiError('이미 취소된 예약입니다.');
      if (r.memberId !== ctx.me().id && !manager()) throw new ApiError('본인 예약만 취소할 수 있습니다.');
      r.status = 'cancelled';
      write(s);
      await delay(null);
    },
  };
}
