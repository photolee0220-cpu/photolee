import { ApiError, newId } from './api';
import { writesDaily, writesWeekly } from './access';
import type { DayStatus, Department, Directive, Member } from './types';
import { isOwner } from './workmapTypes';
import { parseIsoDate, shiftDay } from './week';
import type { Activity, Issue, IssueCandidate, IssueCategory, IssueEvent, IssueEventKind, IssueScan, IssueSource, IssuesApi, MemberNote } from './issueTypes';

/**
 * 체험판 이슈 기록장: AI 대신 정해진 견본을 보여 준다.
 * 견본 사람·현장(seed/sample.json)이 있을 때만 견본 이슈를 넣는다.
 */

interface Ctx {
  me(): Member;
  members(): Member[];
  departments(): Department[];
  directives(): Directive[];
  dayStatus(): DayStatus[];
  today: string;
  key: string;
}

type Ev = [date: string, kind: IssueEventKind, text: string, quote: string, memberId: string, kind2?: 'weekly'];

const last = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];
const deptOf = (members: Member[], id: string) => members.find((m) => m.id === id)?.departmentId ?? null;

function events(members: Member[], siteId: string | null, evs: Ev[]): IssueEvent[] {
  return evs.map(([date, kind, text, quote, memberId, k2], i) => {
    const source: IssueSource | null = quote ? { kind: k2 ?? 'daily', id: `demo_src_${date}_${memberId}_${i}`, date, memberId, siteId, departmentId: deptOf(members, memberId) } : null;
    return { id: newId('iev'), date, kind, text, quote, source };
  });
}

function issue(members: Member[], p: {
  title: string; category: IssueCategory; siteId: string | null; memberIds: string[]; resolution?: string; lesson?: string; shared?: boolean; evs: Ev[];
}): Issue {
  const ev = events(members, p.siteId, p.evs);
  const done = ev.some((e) => e.kind === 'resolve');
  const now = new Date().toISOString();
  return {
    id: newId('iss'), title: p.title, category: p.category, siteId: p.siteId, departmentId: deptOf(members, p.memberIds[0]), memberIds: p.memberIds,
    status: done ? 'done' : 'open', openedOn: ev[0].date, closedOn: done ? ev[ev.length - 1].date : null,
    resolution: p.resolution ?? '', lesson: p.lesson ?? '', shared: !!p.shared, sharedAt: p.shared ? now : null, events: ev, createdAt: now, updatedAt: now,
  };
}

function candidate(members: Member[], p: {
  targetIssueId?: string | null; title: string; category: IssueCategory; siteId: string | null; memberIds: string[]; resolution?: string; lesson?: string; evs: Ev[];
}): IssueCandidate {
  return {
    id: newId('icd'), targetIssueId: p.targetIssueId ?? null, title: p.title, category: p.category, siteId: p.siteId, departmentId: deptOf(members, p.memberIds[0]),
    memberIds: p.memberIds, events: events(members, p.siteId, p.evs), resolution: p.resolution ?? '', lesson: p.lesson ?? '', status: 'pending', createdAt: new Date().toISOString(),
  };
}

/** 견본 기록장: 해결된 사례 4건 + 진행 중 3건. 날짜는 견본 '오늘'(10/23) 기준 */
function sampleIssues(ms: Member[]): Issue[] {
  return [
    issue(ms, {
      title: '야간 소음 민원 (인근 주민)', category: 'complaint', siteId: 's_1', memberIds: ['m_s1', 'm_a'], shared: true,
      resolution: '작업 시간을 07~18시로 조정하고, 주민 대표를 직접 찾아가 사과한 뒤 공사 일정 안내문을 30세대에 돌림. 이후 추가 민원 없음.',
      lesson: '착공 전에 주민 안내문(작업 시간·연락처)을 먼저 돌리면 민원 대부분을 막을 수 있음. 타설처럼 늦게 끝나는 날은 전날 미리 알림.',
      evs: [
        ['2026-09-08', 'open', '인근 주민이 저녁 작업 소음으로 구청에 민원 제기', '[특이사항] 19시 이후 작업 소음으로 구청 민원 접수됨', 'm_s1'],
        ['2026-09-09', 'progress', '구청 담당자와 통화, 작업 시간 조정 약속', '구청 환경과 통화, 작업 시간 조정하겠다고 회신', 'm_a'],
        ['2026-09-11', 'progress', '주민 대표 방문·안내문 배포', '주민 대표 방문 사과, 공사 일정 안내문 30세대 배포', 'm_s1'],
        ['2026-09-15', 'resolve', '작업 시간 07~18시로 조정 후 추가 민원 없음', '작업 시간 07~18시 준수, 추가 민원 없음', 'm_s1'],
      ],
    }),
    issue(ms, {
      title: '외벽 단열재 사양 변경 승인', category: 'design', siteId: 's_2', memberIds: ['m_a', 'm_s3'],
      resolution: '설계 제품 단종으로 동등 이상 제품 3종 비교표를 만들어 감리·발주처에 제출, 2주 만에 승인. 실정보고로 단가 차이 반영.',
      lesson: '자재 단종은 발주 2주 전에 확인. 동등 이상 비교표(성능·단가·인증)를 미리 만들어 두면 승인이 빠름.',
      evs: [
        ['2026-09-22', 'open', '설계 단열재 단종 통보, 대체품 필요', '단열재 납품업체에서 설계 제품 단종 통보', 'm_s3'],
        ['2026-09-25', 'progress', '동등 이상 제품 비교표 작성·감리 제출', '대체 단열재 3종 비교표 작성, 감리단 제출', 'm_a'],
        ['2026-10-10', 'resolve', '발주처 승인, 실정보고 제출', '발주처 대체품 승인 완료, 실정보고 제출', 'm_a', 'weekly'],
      ],
    }),
    issue(ms, {
      title: '예배당 색상안 결정 지연', category: 'client', siteId: 's_3', memberIds: ['m_b', 'm_t1'], shared: true,
      resolution: '당회 일정에 맞춰 3D 이미지 2안을 미리 보내고 장로님들과 현장 미팅을 따로 잡아 B안으로 확정.',
      lesson: '교회 의사결정은 당회 일정에 묶임. 결정이 필요한 시안은 당회 1주 전에 보내야 함.',
      evs: [
        ['2026-10-05', 'open', '발주처 의견이 갈려 색상 결정이 2주째 미뤄짐', '예배당 색상안 발주처 내부 의견 엇갈려 결정 보류', 'm_b'],
        ['2026-10-15', 'progress', '3D 이미지 2안 작업해 당회 전에 전달', '색상 A·B안 3D 이미지 작업, 당회 전 전달', 'm_t1'],
        ['2026-10-23', 'resolve', '발주처 미팅에서 B안으로 확정', '발주처 미팅: 예배당 색상 B안으로 확정', 'm_b'],
      ],
    }),
    issue(ms, {
      title: '타워크레인 정기검사 지적', category: 'safety', siteId: 's_1', memberIds: ['m_e', 'm_s1'],
      resolution: '지적된 와이어로프 2본 교체 후 재검사 통과. 장비 업체와 월 1회 자체 점검표를 받기로 함.',
      lesson: '정기검사 2주 전에 장비 업체 자체 점검을 먼저 받으면 지적을 줄일 수 있음.',
      evs: [
        ['2026-09-30', 'open', '정기검사에서 와이어로프 마모 지적', '타워크레인 정기검사 와이어로프 마모 지적 2건', 'm_e'],
        ['2026-10-06', 'resolve', '로프 교체 후 재검사 통과', '와이어로프 교체 완료, 재검사 합격', 'm_s1'],
      ],
    }),
    issue(ms, {
      title: '공사차량 주차 민원', category: 'complaint', siteId: 's_1', memberIds: ['m_s1'],
      evs: [
        ['2026-10-14', 'open', '레미콘 차량 대기로 골목 주차 민원', '레미콘 차량 골목 대기로 주민 주차 민원', 'm_s1'],
        ['2026-10-16', 'progress', '차량 대기 장소를 현장 안쪽으로 옮김', '레미콘 대기 위치 현장 내부로 변경, 신호수 1명 배치', 'm_s1'],
      ],
    }),
    issue(ms, {
      title: '우천으로 외부 작업 지연', category: 'schedule', siteId: 's_1', memberIds: ['m_s1'],
      evs: [
        ['2026-10-20', 'open', '비 예보가 이어져 외부 작업 일정이 밀림', '이번 주 비 예보 3일, 외부 작업 순연', 'm_s1'],
        ['2026-10-23', 'progress', '오후 비로 외부 작업 15시 종료', '오후 비 예보 → 외부 작업 15시 종료', 'm_s1'],
      ],
    }),
    issue(ms, {
      title: '추가공사 내역 산출 지연', category: 'cost', siteId: 's_2', memberIds: ['m_d'],
      evs: [
        ['2026-10-12', 'open', '발주처가 추가공사 내역을 10/20까지 요청', '라마바 추가공사 내역 10/20까지 제출 요청 받음', 'm_d', 'weekly'],
        ['2026-10-23', 'progress', '내역 산출 70%, 협력업체 견적 대기', '라마바 공공주택 추가공사 내역 산출 (70%)', 'm_d'],
      ],
    }),
  ];
}

/** 견본 확인 대기: AI가 10/22~10/23 보고에서 찾은 것 (실제 견본 일일보고 문장) */
function sampleCandidates(ms: Member[], issues: Issue[]): IssueCandidate[] {
  const parking = issues.find((i) => i.title.startsWith('공사차량'));
  return [
    candidate(ms, {
      title: '레미콘 수급 불안 (3층 슬래브 타설)', category: 'material', siteId: 's_1', memberIds: ['m_a', 'm_s1'],
      evs: [
        ['2026-10-22', 'open', '3층 기둥 타설에 레미콘 18대 입고, 다음 타설 물량 확인 필요', '3층 기둥 콘크리트 타설 완료 - 레미콘 18대 입고', 'm_s1'],
        ['2026-10-23', 'progress', '10/27 슬래브 타설 앞두고 레미콘 수급 확인이 필요하다고 보고', '3층 슬래브 타설 일정 협의 (10/27 예정) - 레미콘 수급 확인 필요', 'm_a'],
      ],
    }),
    candidate(ms, {
      title: '비계 난간 보완 지시', category: 'safety', siteId: 's_1', memberIds: ['m_e'],
      evs: [['2026-10-23', 'open', '정기 안전점검에서 비계 난간 보완 지시', '정기 안전점검: 비계 난간 보완 지시', 'm_e']],
    }),
    candidate(ms, {
      title: '감리 지적사항 2건 조치', category: 'client', siteId: 's_2', memberIds: ['m_a', 'm_s3'],
      evs: [
        ['2026-10-22', 'progress', '감리 검측 대응', '감리 검측 대응', 'm_s3'],
        ['2026-10-23', 'open', '감리단 회의에서 지적사항 2건, 조치 계획 제출', '감리단 회의 참석, 지적사항 2건 조치 계획 제출', 'm_a'],
      ],
    }),
    ...(parking ? [candidate(ms, {
      targetIssueId: parking.id, title: parking.title, category: parking.category, siteId: parking.siteId, memberIds: parking.memberIds,
      resolution: '레미콘 대기 위치를 현장 안으로 옮기고 신호수를 배치한 뒤 추가 민원 없음.',
      evs: [['2026-10-22', 'resolve', '대기 위치 변경 후 추가 민원 없음', '레미콘 18대 입고 (현장 내 대기), 주차 민원 없음', 'm_s1']],
    })] : []),
  ];
}

function sampleNotes(): MemberNote[] {
  const n = (memberId: string, date: string, kind: MemberNote['kind'], text: string, shared = false): MemberNote => ({ id: newId('mn'), memberId, date, kind, text, shared, createdAt: new Date().toISOString() });
  return [
    n('m_s1', '2026-09-11', 'good', '야간 소음 민원에 주민 대표를 직접 찾아가 하루 만에 진정시킴', true),
    n('m_a', '2026-10-10', 'good', '단열재 단종 건, 비교표를 먼저 만들어 2주 만에 승인 받음'),
    n('m_d', '2026-10-20', 'concern', '추가공사 내역 제출이 발주처 요청일(10/20)을 넘김. 협력업체 견적 회신 지연이 원인'),
    n('m_b', '2026-10-23', 'good', '색상 결정 지연 건, 당회 일정에 맞춰 시안을 미리 보내 3주 만에 확정'),
  ];
}

/** 0~99 사이 고정된 값 (같은 입력이면 같은 값) */
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h) % 100; };
/** 견본 사람마다 빠뜨리는 비율 (%) */
const MISS: Record<string, number> = { m_a: 3, m_b: 6, m_c: 11, m_d: 18, m_e: 4, m_f: 8, m_s1: 2, m_s2: 13, m_s3: 5, m_t1: 7, m_t2: 15 };

export function createDemoIssues(ctx: Ctx): IssuesApi {
  const K = `${ctx.key}-issues`;
  type Store = { issues: Issue[]; candidates: IssueCandidate[]; scans: IssueScan[]; notes: MemberNote[]; scannedUntil: string | null; extraFound?: boolean };
  const read = (): Store => {
    try { const s = JSON.parse(localStorage.getItem(K) ?? '') as Store; if (s && Array.isArray(s.issues)) return s; } catch { /* 처음 */ }
    const ms = ctx.members();
    if (!ms.some((m) => m.id === 'm_s1')) return { issues: [], candidates: [], scans: [], notes: [], scannedUntil: null };
    const issues = sampleIssues(ms);
    const s: Store = {
      issues, candidates: sampleCandidates(ms, issues), notes: sampleNotes(), scannedUntil: ctx.today,
      scans: [{ id: 'scan_demo', from: '2026-09-01', to: ctx.today, status: 'done', total: 8, done: 8, found: 11, error: null, startedAt: new Date(Date.now() - 3600000).toISOString() }],
    };
    write(s);
    return s;
  };
  const write = (s: Store) => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { throw new ApiError('체험판 저장 공간이 가득 찼습니다.'); } };
  const guard = () => { if (!isOwner(ctx.me())) throw new ApiError('이슈 기록장은 관리자(admin) 계정만 볼 수 있습니다.'); };
  const delay = <T,>(v: T, ms = 60) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), ms));
  const byRecent = (a: Issue, b: Issue) => (last(b.events)?.date ?? b.openedOn).localeCompare(last(a.events)?.date ?? a.openedOn);
  const stamp = (i: Issue): Issue => {
    const evs = [...i.events].sort((a, b) => a.date.localeCompare(b.date));
    return { ...i, events: evs, openedOn: evs[0]?.date ?? i.openedOn, updatedAt: new Date().toISOString(), sharedAt: i.shared ? (i.sharedAt ?? new Date().toISOString()) : null };
  };

  return {
    async list() { guard(); return delay(read().issues.sort(byRecent)); },
    async save(i) {
      guard();
      if (!i.title.trim()) throw new ApiError('이슈 제목을 입력해 주세요.');
      if (i.status === 'done' && !i.resolution.trim()) throw new ApiError('해결로 닫으려면 어떻게 해결했는지 적어 주세요.');
      const s = read();
      const next = stamp({ ...i, id: i.id || newId('iss'), createdAt: i.createdAt || new Date().toISOString(), closedOn: i.status === 'done' ? (i.closedOn ?? ctx.today) : null });
      s.issues = [...s.issues.filter((x) => x.id !== next.id), next];
      write(s);
      return delay(next);
    },
    async remove(id) { guard(); const s = read(); s.issues = s.issues.filter((x) => x.id !== id); write(s); await delay(null); },
    async candidates() { guard(); return delay(read().candidates.filter((c) => c.status === 'pending')); },
    async accept(c) {
      guard();
      const s = read();
      const now = new Date().toISOString();
      const done = c.events.some((e) => e.kind === 'resolve');
      let saved: Issue;
      const target = c.targetIssueId ? s.issues.find((x) => x.id === c.targetIssueId) : null;
      if (target) {
        const have = new Set(target.events.map((e) => e.source?.id).filter(Boolean));
        saved = stamp({
          ...target, events: [...target.events, ...c.events.filter((e) => !e.source || !have.has(e.source.id))],
          memberIds: [...new Set([...target.memberIds, ...c.memberIds])],
          ...(done ? { status: 'done' as const, closedOn: last(c.events.filter((e) => e.kind === 'resolve'))!.date, resolution: c.resolution || target.resolution, lesson: c.lesson || target.lesson } : {}),
        });
        s.issues = s.issues.map((x) => (x.id === saved.id ? saved : x));
      } else {
        if (!c.title.trim()) throw new ApiError('이슈 제목을 입력해 주세요.');
        saved = stamp({
          id: newId('iss'), title: c.title.trim(), category: c.category, siteId: c.siteId, departmentId: c.departmentId, memberIds: c.memberIds,
          status: done ? 'done' : 'open', openedOn: c.events[0]?.date ?? ctx.today, closedOn: done ? last(c.events.filter((e) => e.kind === 'resolve'))!.date : null,
          resolution: c.resolution, lesson: c.lesson, shared: false, sharedAt: null, events: c.events, createdAt: now, updatedAt: now,
        });
        s.issues.push(saved);
      }
      s.candidates = s.candidates.map((x) => (x.id === c.id ? { ...x, status: 'accepted' } : x));
      write(s);
      return delay(saved);
    },
    async dismiss(id) { guard(); const s = read(); s.candidates = s.candidates.map((x) => (x.id === id ? { ...x, status: 'dismissed' } : x)); write(s); await delay(null); },
    async scan(from, to) {
      guard();
      const s = read();
      if (s.scans.some((x) => x.status === 'running')) throw new ApiError('이미 보고를 읽고 있습니다. 끝난 뒤에 다시 해 주세요.');
      const weeks = Math.max(1, Math.ceil((Date.parse(to) - Date.parse(from) + 86400000) / (7 * 86400000)));
      s.scans.unshift({ id: newId('scan'), from, to, status: 'running', total: weeks, done: 0, found: 0, error: null, startedAt: new Date().toISOString() });
      write(s);
      await delay(null);
    },
    async scans() {
      guard();
      const s = read();
      // 체험판: 1.5초마다 한 구간씩 읽은 것으로
      let changed = false;
      s.scans = s.scans.map((x) => {
        if (x.status !== 'running') return x;
        const done = Math.min(x.total, Math.floor((Date.now() - Date.parse(x.startedAt)) / 1500));
        if (done === x.done) return x;
        changed = true;
        if (done < x.total) return { ...x, done };
        // 끝: 견본 후보 하나를 더 보여 준다 (처음 한 번만)
        let found = 0;
        if (!s.extraFound && ctx.members().some((m) => m.id === 'm_s1')) {
          s.candidates.push(candidate(ctx.members(), {
            title: '철근 반입 지연 우려', category: 'material', siteId: 's_1', memberIds: ['m_s2'],
            evs: [['2026-10-23', 'open', '철근 12톤 반입, 슬래브 배근 물량은 추가 확인 필요', '자재 반입 확인 (철근 12톤)', 'm_s2']],
          }));
          s.extraFound = true;
          found = 1;
        }
        s.scannedUntil = x.to > (s.scannedUntil ?? '') ? x.to : s.scannedUntil;
        return { ...x, done: x.total, status: 'done' as const, found };
      });
      if (changed) write(s);
      return delay(s.scans);
    },
    async scannedUntil() { guard(); return delay(read().scannedUntil); },
    async firstReportDate() { guard(); return delay('2026-09-01'); },
    async notes() { guard(); return delay(read().notes.sort((a, b) => b.date.localeCompare(a.date))); },
    async saveNote(n) {
      guard();
      if (!n.text.trim()) throw new ApiError('내용을 입력해 주세요.');
      const s = read();
      const next = { ...n, id: n.id || newId('mn'), text: n.text.trim(), createdAt: n.createdAt || new Date().toISOString() };
      s.notes = [...s.notes.filter((x) => x.id !== next.id), next];
      write(s);
      return delay(next);
    },
    async removeNote(id) { guard(); const s = read(); s.notes = s.notes.filter((x) => x.id !== id); write(s); await delay(null); },
    async activity(from, to) {
      guard();
      const end = to < ctx.today ? to : ctx.today;
      const ms = ctx.members().filter((m) => m.active);
      const depts = ctx.departments();
      const out: Activity = { daily: [], weekly: [], directives: [], leaves: ctx.dayStatus().filter((x) => x.endDate >= from && x.startDate <= end) };
      for (let d = from; d <= end; d = shiftDay(d, 1)) {
        const dow = parseIsoDate(d).getDay();
        if (dow === 0 || dow === 6) continue;
        ms.filter(writesDaily).forEach((m) => { if (hash(`${m.id}|${d}`) >= (MISS[m.id] ?? 8)) out.daily.push({ memberId: m.id, date: d }); });
        if (dow === 1) {
          ms.filter((m) => writesWeekly(m, depts)).forEach((m) => { if (hash(`w|${m.id}|${d}`) >= (MISS[m.id] ?? 8) * 1.3) out.weekly.push({ memberId: m.id, weekId: d }); });
          // 견본 지시: 2주에 한 번꼴, 대부분 3~6일 안에 완료
          ms.filter(writesDaily).forEach((m) => {
            const h = hash(`dv|${m.id}|${d}`);
            if (h > 45) return;
            const status = d >= shiftDay(end, -6) ? (h % 3 === 0 ? 'open' : 'doing') : h % 11 === 0 ? 'doing' : 'done';
            const took = 2 + (h % 5) + (MISS[m.id] ?? 8) / 4;
            out.directives.push({ id: `demo_dv_${m.id}_${d}`, weekId: d, targetKind: 'member', siteId: null, memberId: m.id, slot: null, content: '견본 지시', updatedAt: d, status, statusBy: m.id, statusAt: status === 'done' ? `${shiftDay(d, Math.round(took))}T09:00:00.000Z` : null });
          });
        }
      }
      out.directives.push(...ctx.directives().filter((x) => x.targetKind === 'member' && x.weekId >= from && x.weekId <= end));
      return delay(out);
    },
    async shared() {
      const m = ctx.me();
      if (!m.isCeo && !isOwner(m)) throw new ApiError('대표님만 볼 수 있습니다.');
      const s = read();
      return delay({ issues: s.issues.filter((i) => i.shared).sort(byRecent), notes: s.notes.filter((n) => n.shared) });
    },
  };
}
