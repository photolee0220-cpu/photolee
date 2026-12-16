import { FunctionRegion, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './api';
import type { FeasibilityApi, FeasibilityProject, FeasibilitySettings } from './feasibility';
import type { LandInfo } from './siteScale';
import type { BuildingInfo, MarketStat, NearbyResult, TradeKind, TradesResult } from './market';
import { DEFAULT_TOPICS, NEWS_PAGE_DAYS, type NewsApi, type NewsTopic } from './news';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const toProject = (r: Row): FeasibilityProject => ({
  id: r.id, name: r.name, status: r.status, memo: r.memo ?? '', data: r.data, versions: r.versions ?? [], createdBy: r.created_by ?? '', createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 사업 자료는 서버가 '볼 수 있는 사람'(관리자·지정한 사람)만 읽고 쓰게 막는다 */
export function createSupabaseFeasibility(sb: SupabaseClient): FeasibilityApi {
  const fn = async (body: Record<string, unknown>, fallback: string): Promise<Row> => {
    // 브이월드·공공데이터포털은 해외 접속을 막는 경우가 있어 서울 지역에서 실행한다
    const { data, error } = await sb.functions.invoke('weekly-summary', { body, region: FunctionRegion.ApNortheast2 });
    if (error) {
      let msg = fallback;
      let candidates: string[] | null = null;
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error; if (Array.isArray(b?.candidates)) candidates = b.candidates; } catch { /* 기본 문구 */ }
      throw Object.assign(new ApiError(msg), candidates ? { candidates } : {});
    }
    if (data?.error) throw new ApiError(data.error);
    return data as Row;
  };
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
      return {
        memberIds: Array.isArray(ids) ? ids : [], good: Number(v.good ?? 7), low: Number(v.low ?? 3), template: Array.isArray(v.template) ? v.template : null,
        rates: v.rates ?? undefined, itemsOn: v.itemsOn ?? undefined, finance: v.finance ?? undefined,
        constructionMarginPct: v.constructionMarginPct == null || v.constructionMarginPct === '' ? null : Number(v.constructionMarginPct),
        newsKeywords: Array.isArray(v.newsKeywords) ? v.newsKeywords : undefined,
        target: v.target == null || v.target === '' ? undefined : Number(v.target),
        lawRules: v.lawRules && typeof v.lawRules === 'object' ? v.lawRules : undefined,
      };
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
    async lookupLand(query, exact) {
      return (await fn({ mode: 'land', query, exact: !!exact }, '토지 정보를 찾지 못했습니다.')).land as LandInfo;
    },
    // 주변 실거래: 서버가 국토부 실거래가(공공데이터포털)를 모아 같은 동만 돌려준다 (한 번 받은 달은 서버에 보관)
    async trades(q) {
      return (await fn({ mode: 'trades', ...q }, '실거래가를 가져오지 못했습니다.')) as TradesResult;
    },
    // 시장 동향: 서버가 매일 조금씩 모아 둔 분기별 통계를 읽는다
    async market(kind: TradeKind) {
      const [st, info] = await Promise.all([
        sb.from('market_stats').select('region_code, kind, quarter, median, count').eq('kind', kind),
        sb.from('app_settings').select('value').eq('key', 'market_status').maybeSingle(),
      ]);
      const rows = check(st) as Row[];
      const v = ((info.data as Row | null)?.value ?? {}) as Row;
      return {
        stats: rows.map((r): MarketStat => ({ regionCode: r.region_code, kind: r.kind, quarter: r.quarter, median: r.median == null ? null : Number(r.median), count: Number(r.count ?? 0) })),
        updatedAt: (v.updatedAt as string) ?? null, progress: v.total ? { done: Number(v.done ?? 0), total: Number(v.total) } : null, source: 'public',
      };
    },
    // 주변 학교·상권: 서버가 카카오 로컬(학교·편의시설)과 소상공인 상가정보(업종별 상가 수)에 물어본다
    async nearby(q) {
      return (await fn({ mode: 'nearby', ...q }, '주변 학교·상권을 가져오지 못했습니다.')) as NearbyResult;
    },
    async buildings(pnu) {
      return ((await fn({ mode: 'buildings', pnu }, '건축물대장을 가져오지 못했습니다.')).buildings ?? []) as BuildingInfo[];
    },
    async news(before?: string) {
      const to = before ? new Date(before) : new Date(Date.now() + 86400_000);
      const from = new Date(to.getTime() - NEWS_PAGE_DAYS * 86400_000).toISOString();
      const [it, st] = await Promise.all([
        sb.from('feasibility_news').select('id, kind, title, url, source, published_at, keyword, topic').gte('published_at', from).lt('published_at', to.toISOString()).order('published_at', { ascending: false }).limit(4000),
        sb.from('app_settings').select('value').eq('key', 'news_status').maybeSingle(),
      ]);
      const rows = check(it) as Row[];
      return {
        items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, url: r.url, source: r.source ?? '', publishedAt: r.published_at, keyword: r.keyword ?? '', topic: r.topic ?? null })),
        updatedAt: ((st.data as Row | null)?.value?.updatedAt as string) ?? null, source: 'public' as const, from,
      };
    },
    // 법령·조례 개정 감시: 서버가 매주 법제처 API로 확인해 기록해 둔 것
    async lawWatch() {
      const { data } = await sb.from('app_settings').select('value').eq('key', 'law_watch').maybeSingle();
      const v = (data as Row | null)?.value as Row | undefined;
      return v ? { checkedAt: v.checkedAt ?? null, items: v.items ?? {}, error: v.error ?? null } : null;
    },
    async mapKey() {
      try { return ((await fn({ mode: 'map-key' }, '')).key as string) || null; } catch { return null; }
    },
  };
}

/** 뉴스 (전 직원): 사업성 뉴스와 같은 표를 읽는다. 항목·키워드는 app_settings 'news_topics' (관리자만 저장) */
export function createSupabaseNews(sb: SupabaseClient, feas: FeasibilityApi): NewsApi {
  return {
    list: (before) => feas.news(before),
    async topics() {
      const { data } = await sb.from('app_settings').select('value').eq('key', 'news_topics').maybeSingle();
      const t = (data as { value?: { topics?: NewsTopic[] } } | null)?.value?.topics;
      return Array.isArray(t) && t.length ? t : DEFAULT_TOPICS;
    },
    async saveTopics(t) {
      const clean = t.map((x) => ({ key: x.key, label: x.label.trim(), keywords: x.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 8) })).filter((x) => x.label).slice(0, 20);
      const { error } = await sb.from('app_settings').upsert({ key: 'news_topics', value: { topics: clean }, updated_at: new Date().toISOString() });
      if (error) throw new ApiError(/permission|policy|row-level/i.test(error.message) ? '뉴스 항목은 관리자만 바꿀 수 있습니다.' : error.message);
    },
  };
}
