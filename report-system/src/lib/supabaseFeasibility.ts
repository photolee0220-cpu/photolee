import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './api';
import type { FeasibilityApi, FeasibilityProject, FeasibilitySettings } from './feasibility';
import type { LandInfo } from './siteScale';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const toProject = (r: Row): FeasibilityProject => ({
  id: r.id, name: r.name, status: r.status, memo: r.memo ?? '', data: r.data, versions: r.versions ?? [], createdBy: r.created_by ?? '', createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 사업 자료는 서버가 '볼 수 있는 사람'(대표님·관리자·지정한 사람)만 읽고 쓰게 막는다 */
export function createSupabaseFeasibility(sb: SupabaseClient): FeasibilityApi {
  const check = <T,>(res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new ApiError(/permission|policy|row-level/i.test(res.error.message) ? '사업성 검토는 지정된 사람만 쓸 수 있습니다.' : res.error.message);
    return res.data;
  };
  return {
    async settings() {
      const [a, c] = await Promise.all([
        sb.from('app_settings').select('value').eq('key', 'feasibility_access').maybeSingle(),
        sb.from('feasibility_config').select('value').eq('id', 1).maybeSingle(),
      ]);
      const ids = (a.data as Row | null)?.value?.memberIds;
      const v = ((c.data as Row | null)?.value ?? {}) as Row;
      return { memberIds: Array.isArray(ids) ? ids : [], good: Number(v.good ?? 7), low: Number(v.low ?? 3), template: Array.isArray(v.template) ? v.template : null };
    },
    async saveSettings(s: FeasibilitySettings) {
      check(await sb.rpc('save_feasibility_settings', { p: s }));
      return this.settings();
    },
    async list() {
      return (check(await sb.from('feasibility_projects').select('*').order('updated_at', { ascending: false })) as Row[]).map(toProject);
    },
    async save(p) {
      if (!p.name.trim()) throw new ApiError('사업명을 입력해 주세요.');
      const row = { name: p.name.trim(), status: p.status, memo: p.memo, data: p.data, versions: p.versions, updated_at: new Date().toISOString() };
      const r = isUuid(p.id)
        ? check(await sb.from('feasibility_projects').update(row).eq('id', p.id).select().single())
        : check(await sb.from('feasibility_projects').insert(row).select().single());
      return toProject(r as Row);
    },
    async remove(id) { check(await sb.from('feasibility_projects').delete().eq('id', id)); },
    // 토지 정보: 서버가 공공데이터(브이월드)에 물어본다 (키는 서버 비밀값)
    async lookupLand(query) {
      const { data, error } = await sb.functions.invoke('weekly-summary', { body: { mode: 'land', query } });
      if (error) {
        let msg = '토지 정보를 찾지 못했습니다.';
        try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error; } catch { /* 기본 문구 */ }
        throw new ApiError(msg);
      }
      if (data?.error) throw new ApiError(data.error);
      return data.land as LandInfo;
    },
  };
}
