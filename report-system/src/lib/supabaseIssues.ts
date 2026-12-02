import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './api';
import type { DayStatus, Directive } from './types';
import type { Activity, Issue, IssueCandidate, IssueScan, IssuesApi, MemberNote } from './issueTypes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const toIssue = (r: Row): Issue => ({
  id: r.id, title: r.title, category: r.category, siteId: r.site_id ?? null, departmentId: r.department_id ?? null, memberIds: r.member_ids ?? [],
  status: r.status, openedOn: r.opened_on, closedOn: r.closed_on ?? null, resolution: r.resolution ?? '', lesson: r.lesson ?? '',
  shared: !!r.shared, sharedAt: r.shared_at ?? null, events: r.events ?? [], createdAt: r.created_at, updatedAt: r.updated_at,
});
const toCandidate = (r: Row): IssueCandidate => ({
  id: r.id, targetIssueId: r.target_issue_id ?? null, title: r.title ?? '', category: r.category ?? 'etc', siteId: r.site_id ?? null, departmentId: r.department_id ?? null,
  memberIds: r.member_ids ?? [], events: r.events ?? [], resolution: r.resolution ?? '', lesson: r.lesson ?? '', status: r.status, createdAt: r.created_at,
});
const toScan = (r: Row): IssueScan => ({
  id: r.id, from: r.from_date, to: r.to_date, status: r.status, total: r.total, done: r.done, found: r.found, error: r.error ?? null, startedAt: r.started_at,
});
const toNote = (r: Row): MemberNote => ({ id: r.id, memberId: r.member_id, date: r.date, kind: r.kind, text: r.text, shared: !!r.shared, createdAt: r.created_at });
const toDirective = (r: Row): Directive => ({
  id: r.id, weekId: r.week_id, targetKind: r.target_kind, siteId: r.site_id, memberId: r.member_id, slot: r.slot,
  content: r.content, updatedAt: r.updated_at, status: r.status ?? 'open', statusBy: r.status_by ?? null, statusAt: r.status_at ?? null,
});
const toStatus = (r: Row): DayStatus => ({
  id: r.id, memberId: r.member_id, startDate: r.start_date, endDate: r.end_date, kind: r.kind, memo: r.memo ?? '', createdBy: r.created_by ?? '', createdAt: r.created_at,
});

/** 기록장 행으로 (화면 값 → 표) */
function issueRow(i: Issue) {
  const events = [...i.events].sort((a, b) => a.date.localeCompare(b.date));
  return {
    title: i.title.trim(), category: i.category, site_id: i.siteId, department_id: i.departmentId, member_ids: i.memberIds.filter(isUuid),
    status: i.status, opened_on: events[0]?.date ?? i.openedOn, closed_on: i.status === 'done' ? i.closedOn : null,
    resolution: i.resolution.trim(), lesson: i.lesson.trim(), shared: i.shared, shared_at: i.shared ? (i.sharedAt ?? new Date().toISOString()) : null,
    events, updated_at: new Date().toISOString(),
  };
}

export function createSupabaseIssues(sb: SupabaseClient, today: () => string): IssuesApi {
  const check = <T,>(res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new ApiError(/permission|policy|row-level/i.test(res.error.message) ? '이슈 기록장은 관리자(admin) 계정만 쓸 수 있습니다.' : res.error.message);
    return res.data;
  };
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await sb.functions.invoke('weekly-summary', { body });
    if (error) {
      let msg = 'AI 서버에 연결하지 못했습니다.';
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error; } catch { /* 기본 문구 */ }
      throw new ApiError(msg);
    }
    if (data?.error) throw new ApiError(data.error);
    return data;
  };
  /** 한 번에 한 구간만 읽게 한다 (화면이 여러 번 물어봐도) */
  let stepping: Promise<unknown> | null = null;
  const page = async (q: () => any) => {
    const out: Row[] = [];
    for (let i = 0; i < 30; i++) {
      const rows = check(await q().range(i * 1000, i * 1000 + 999)) as Row[];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  };
  const validate = (i: Pick<Issue, 'title' | 'status' | 'resolution'>) => {
    if (!i.title.trim()) throw new ApiError('이슈 제목을 입력해 주세요.');
    if (i.status === 'done' && !i.resolution.trim()) throw new ApiError('해결로 닫으려면 어떻게 해결했는지 적어 주세요.');
  };

  return {
    async list() {
      return (check(await sb.from('issues').select('*').order('updated_at', { ascending: false })) as Row[]).map(toIssue);
    },
    async save(i) {
      validate(i);
      const row = issueRow({ ...i, closedOn: i.status === 'done' ? (i.closedOn ?? today()) : null });
      const r = isUuid(i.id)
        ? check(await sb.from('issues').update(row).eq('id', i.id).select().single())
        : check(await sb.from('issues').insert(row).select().single());
      return toIssue(r as Row);
    },
    async remove(id) { check(await sb.from('issues').delete().eq('id', id)); },
    async candidates() {
      return (check(await sb.from('issue_candidates').select('*').eq('status', 'pending').order('created_at')) as Row[]).map(toCandidate);
    },
    async accept(c) {
      const resolved = c.events.filter((e) => e.kind === 'resolve');
      let saved: Issue;
      if (c.targetIssueId) {
        const cur = check(await sb.from('issues').select('*').eq('id', c.targetIssueId).maybeSingle()) as Row | null;
        if (!cur) throw new ApiError('붙일 이슈가 지워졌습니다. 이 후보는 [무시]해 주세요.');
        const base = toIssue(cur);
        const have = new Set(base.events.map((e) => e.source?.id).filter(Boolean));
        const next: Issue = {
          ...base, events: [...base.events, ...c.events.filter((e) => !e.source || !have.has(e.source.id))], memberIds: [...new Set([...base.memberIds, ...c.memberIds])],
          ...(resolved.length ? { status: 'done', closedOn: resolved[resolved.length - 1].date, resolution: c.resolution || base.resolution, lesson: c.lesson || base.lesson } : {}),
        };
        validate(next);
        saved = toIssue(check(await sb.from('issues').update(issueRow(next)).eq('id', base.id).select().single()) as Row);
      } else {
        const next: Issue = {
          id: '', title: c.title, category: c.category, siteId: c.siteId, departmentId: c.departmentId, memberIds: c.memberIds,
          status: resolved.length ? 'done' : 'open', openedOn: c.events[0]?.date ?? today(), closedOn: resolved.length ? resolved[resolved.length - 1].date : null,
          resolution: c.resolution, lesson: c.lesson, shared: false, sharedAt: null, events: c.events, createdAt: '', updatedAt: '',
        };
        validate(next);
        saved = toIssue(check(await sb.from('issues').insert(issueRow(next)).select().single()) as Row);
      }
      check(await sb.from('issue_candidates').update({ status: 'accepted' }).eq('id', c.id));
      return saved;
    },
    async dismiss(id) { check(await sb.from('issue_candidates').update({ status: 'dismissed' }).eq('id', id)); },
    async scan(from, to) {
      const r = await call({ mode: 'issues-scan', from, to });
      if (r?.running) throw new ApiError('이미 보고를 읽고 있습니다. 끝난 뒤에 다시 해 주세요.');
      if (r?.nothing) throw new ApiError('그 기간은 이미 다 읽었습니다. (오늘 보고는 내일 밤에 읽습니다)');
    },
    async scans() {
      const read = async () => (check(await sb.from('issue_scans').select('*').order('started_at', { ascending: false }).limit(20)) as Row[]).map(toScan);
      const cur = await read();
      if (cur.some((s) => s.status === 'running') && !stepping) {
        // 다음 7일을 읽게 하고, 끝나면 상태를 다시 읽는다 (오래 걸려도 화면은 기다리지 않는다)
        stepping = call({ mode: 'issues-step' }).catch(() => undefined).finally(() => { stepping = null; });
      }
      return cur;
    },
    async scannedUntil() {
      const r = check(await sb.from('issue_scan_days').select('date').order('date', { ascending: false }).limit(1).maybeSingle()) as Row | null;
      return r?.date ?? null;
    },
    async firstReportDate() {
      const [a, b] = await Promise.all([
        sb.from('daily_reports').select('date').neq('content', '').order('date').limit(1).maybeSingle(),
        sb.from('entries').select('week_id').neq('content', '').order('week_id').limit(1).maybeSingle(),
      ]);
      const xs = [(a.data as Row | null)?.date, (b.data as Row | null)?.week_id].filter(Boolean) as string[];
      return xs.length ? xs.sort()[0] : null;
    },
    async notes() {
      return (check(await sb.from('member_notes').select('*').order('date', { ascending: false })) as Row[]).map(toNote);
    },
    async saveNote(n) {
      if (!n.text.trim()) throw new ApiError('내용을 입력해 주세요.');
      const row = { member_id: n.memberId, date: n.date, kind: n.kind, text: n.text.trim(), shared: n.shared, updated_at: new Date().toISOString() };
      const r = isUuid(n.id)
        ? check(await sb.from('member_notes').update(row).eq('id', n.id).select().single())
        : check(await sb.from('member_notes').insert(row).select().single());
      return toNote(r as Row);
    },
    async removeNote(id) { check(await sb.from('member_notes').delete().eq('id', id)); },
    async activity(from, to) {
      const [daily, entries, directives, leaves] = await Promise.all([
        page(() => sb.from('daily_reports').select('author_id, date').gte('date', from).lte('date', to).neq('content', '').order('date')),
        page(() => sb.from('entries').select('kind, author_id, writers, week_id').gte('week_id', from).lte('week_id', to).neq('content', '').order('week_id')),
        page(() => sb.from('directives').select('*').eq('target_kind', 'member').gte('week_id', from).lte('week_id', to).neq('content', '').order('week_id')),
        page(() => sb.from('day_status').select('*').lte('start_date', to).gte('end_date', from).order('start_date')),
      ]);
      const weekly = new Map<string, { memberId: string; weekId: string }>();
      entries.forEach((e) => {
        const who = e.kind === 'dept' ? [e.author_id] : (e.writers ?? []);
        who.filter(Boolean).forEach((m: string) => weekly.set(`${m}|${e.week_id}`, { memberId: m, weekId: e.week_id }));
      });
      const days = new Map<string, { memberId: string; date: string }>();
      daily.forEach((r) => days.set(`${r.author_id}|${r.date}`, { memberId: r.author_id, date: r.date }));
      const out: Activity = { daily: [...days.values()], weekly: [...weekly.values()], directives: directives.map(toDirective), leaves: leaves.map(toStatus) };
      return out;
    },
    async shared() {
      const [i, n] = await Promise.all([
        sb.from('issues').select('*').eq('shared', true).order('updated_at', { ascending: false }),
        sb.from('member_notes').select('*').eq('shared', true).order('date', { ascending: false }),
      ]);
      return { issues: ((check(i) as Row[]) ?? []).map(toIssue), notes: ((check(n) as Row[]) ?? []).map(toNote) };
    },
  };
}
