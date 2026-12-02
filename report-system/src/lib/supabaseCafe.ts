import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './api';
import { DEFAULT_CAFE, type CafeApi, type CafeReservation, type CafeSettings } from './cafeTypes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const toRes = (r: Row): CafeReservation => ({
  id: r.id, date: r.date, start: String(r.start_time ?? '').slice(0, 5), minutes: Number(r.minutes ?? 60), memberId: r.member_id, party: Number(r.party ?? 1),
  memo: r.memo ?? '', blocked: !!r.blocked, status: r.status, createdAt: r.created_at, confirmedAt: r.confirmed_at ?? null,
});
const toSettings = (v: Row | null | undefined): CafeSettings => ({
  ...DEFAULT_CAFE, ...(v ?? {}),
  durations: Array.isArray(v?.durations) && v!.durations.length ? v!.durations.map(Number) : DEFAULT_CAFE.durations,
  closedDates: Array.isArray(v?.closedDates) ? v!.closedDates : [], managerIds: Array.isArray(v?.managerIds) ? v!.managerIds : [],
  daysAhead: Number(v?.daysAhead ?? DEFAULT_CAFE.daysAhead) || 30,
});

export function createSupabaseCafe(sb: SupabaseClient, today: () => string): CafeApi {
  const check = <T,>(res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new ApiError(res.error.message);
    return res.data;
  };
  return {
    async settings() {
      const r = check(await sb.from('app_settings').select('value').eq('key', 'cafe').maybeSingle()) as Row | null;
      return toSettings(r?.value);
    },
    async saveSettings(s) { return toSettings(check(await sb.rpc('save_cafe_settings', { p: s })) as Row); },
    async taken(from, to) {
      return ((check(await sb.rpc('cafe_taken', { p_from: from, p_to: to })) as Row[]) ?? [])
        .map((r) => ({ date: r.date, start: String(r.start_time).slice(0, 5), minutes: Number(r.minutes), mine: !!r.mine, id: r.id ?? null }));
    },
    async mine() {
      const uid = (await sb.auth.getUser()).data.user?.id;
      if (!uid) return [];
      return (check(await sb.from('cafe_reservations').select('*').eq('member_id', uid).neq('status', 'cancelled').eq('blocked', false).gte('date', today()).order('date').order('start_time')) as Row[]).map(toRes);
    },
    async list(from, to) {
      return (check(await sb.from('cafe_reservations').select('*').neq('status', 'cancelled').gte('date', from).lte('date', to).order('date').order('start_time')) as Row[]).map(toRes);
    },
    async reserve(input) {
      return toRes(check(await sb.rpc('reserve_cafe', { p_date: input.date, p_start: input.start, p_minutes: input.minutes, p_party: input.party, p_memo: input.memo, p_block: !!input.block })) as Row);
    },
    async confirm(id) { check(await sb.rpc('confirm_cafe', { p_id: id })); },
    async cancel(id) { check(await sb.rpc('cancel_cafe', { p_id: id })); },
  };
}
