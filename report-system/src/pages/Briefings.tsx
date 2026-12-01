import { AlertTriangle, CalendarClock, Check, ClipboardCheck, Clock, Copy, FileText, Paperclip, PenLine, Plus, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Avatar, Badge, Button, Card, cx, Empty, Field, Input, Modal, Select, Spinner } from '../components/ui';
import {
  BRIEFING_DEADLINE, BRIEFING_STATUS, defaultBriefingDate, deadlineFor, isLate, nextBusinessDay, type Briefing,
} from '../lib/briefingTypes';
import { api } from '../lib/client';
import { byId, visibleSites } from '../lib/derive';
import type { Member } from '../lib/types';
import { isOwner } from '../lib/workmapTypes';
import { dayLabel, shiftDay, todayIso } from '../lib/week';
import { useStore } from '../state/store';

const statusTone = (s: Briefing['status']) => (s === 'scheduled' ? 'brand' : s === 'done' ? 'ok' : s === 'written' ? 'note' : s === 'canceled' ? 'neutral' : 'warn') as 'brand' | 'ok' | 'note' | 'neutral' | 'warn';
const deadlineText = (date: string) => { const d = deadlineFor(date); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]}) 오후 ${Number(BRIEFING_DEADLINE.slice(0, 2)) - 12}시`; };

function useBriefings(from: string, to: string) {
  const [list, setList] = useState<Briefing[] | null>(null);
  const load = useCallback(() => { api.briefings.list(from, to).then(setList).catch(() => setList([])); }, [from, to]);
  useEffect(load, [load]);
  return { list, reload: load, setList };
}

/** 대표님 보고: 직원은 신청, admin 계정은 시간 정하기, 대표님은 오늘 보고 일정 */
export function BriefingsPage() {
  const { me } = useStore();
  if (isOwner(me)) return <ManageView />;
  if (me.isCeo) return <CeoView />;
  return <RequesterView />;
}

/* ───────────── 직원: 신청 ───────────── */

function RequesterView() {
  const { me } = useStore();
  const today = todayIso();
  const { list, reload } = useBriefings(shiftDay(today, -14), shiftDay(today, 30));
  const [open, setOpen] = useState(false);
  const mine = (list ?? []).filter((x) => x.status !== 'canceled').sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const next = defaultBriefingDate();
  return (
    <div className="mx-auto max-w-[900px]">
      <PageHeader title="대표님 보고" right={<Button tone="primary" onClick={() => setOpen(true)}><Plus size={16} />보고 신청</Button>}>
        <span className="text-[13px] text-ink-3">보고할 내용을 정리해 신청하면, 시간이 정해지는 대로 알려 드립니다.</span>
      </PageHeader>
      <Card className="mb-5 p-4 text-[13.5px] leading-relaxed text-ink-2">
        <p><b className="text-ink">신청 마감: 보고 전 근무일 오후 7시</b> · 다음 보고일 {dayLabel(next)}은 {deadlineText(next)}까지</p>
        <p className="mt-1">월요일에 웬만한 보고를 모아서 하고, 화~금에는 급한 보고만 합니다. <b className="text-ink">현장에 갑자기 일이 생기면 대표님께 바로 전화</b>하세요.</p>
      </Card>
      <h2 className="mb-2.5 text-[15px] font-bold">내 신청</h2>
      {!list ? <Spinner /> : !mine.length ? <Empty title="아직 신청한 보고가 없습니다" icon={<CalendarClock size={22} />} /> : (
        <div className="space-y-3">{mine.map((x) => <BriefingCard key={x.id} x={x} mode="mine" onChanged={reload} />)}</div>
      )}
      {open && <RequestModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); reload(); }} me={me} />}
    </div>
  );
}

function RequestModal({ me, onClose, onDone }: { me: Member; onClose(): void; onDone(): void }) {
  const { snap, toast } = useStore();
  const [date, setDate] = useState(defaultBriefingDate());
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [siteId, setSiteId] = useState('');
  const [minutes, setMinutes] = useState(20);
  const [withIds, setWithIds] = useState<string[]>([]);
  const [urgent, setUrgent] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const people = (snap?.members ?? []).filter((m) => m.active && m.id !== me.id && !m.isCeo);
  const late = isLate(date);
  const submit = async () => {
    setBusy(true);
    try {
      await api.briefings.request({ date, title, summary, siteId: siteId || null, minutes, withIds, urgent, files });
      toast(late ? '신청했습니다. 마감이 지나 "늦은 신청"으로 올라갑니다.' : '신청했습니다. 시간이 정해지면 알려 드립니다.');
      onDone();
    } catch (e) { toast(e instanceof Error ? e.message : '신청하지 못했습니다.', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="대표님 보고 신청" width={560}
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" disabled={busy || !title.trim()} onClick={() => void submit()}>{busy && <Spinner />}신청</Button></>}>
      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="보고할 날"><Input type="date" value={date} min={todayIso()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Group label="필요 시간 (5분 단위)">
            <MinutesInput value={minutes} onChange={setMinutes} />
          </Group>
        </div>
        {late && <p className="flex items-center gap-1.5 rounded-lg bg-warn/10 px-3 py-2 text-[12.5px] font-semibold text-warn"><AlertTriangle size={14} />이 날의 마감({deadlineText(date)})이 지났습니다. "늦은 신청"으로 올라갑니다.</p>}
        <Field label="보고 제목"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 가나다교회 설계변경 물량 협의 결과" autoFocus /></Field>
        <Field label="요약 (대표님이 미리 읽으십니다, 3줄 정도)">
          <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={4} spellCheck lang="ko" placeholder={'무엇을 보고하는지\n결정이 필요한 것\n기한'}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-[14px] leading-[1.6] focus:border-brand focus:outline-none" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="관련 현장 (선택)">
            <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">없음</option>
              {(snap ? visibleSites(snap) : []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Group label="급한 보고">
            <button type="button" onClick={() => setUrgent(!urgent)} className={cx('flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border text-[13.5px] font-semibold', urgent ? 'border-danger bg-danger/10 text-danger' : 'border-line-strong bg-surface text-ink-2')}>
              <AlertTriangle size={15} />{urgent ? '급함으로 표시됨' : '급함 표시'}
            </button>
          </Group>
        </div>
        <Group label="같이 들어올 사람 (선택)">
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {people.map((m) => {
              const on = withIds.includes(m.id);
              return <button key={m.id} type="button" onClick={() => setWithIds(on ? withIds.filter((x) => x !== m.id) : [...withIds, m.id])}
                className={cx('rounded-full border px-2.5 py-0.5 text-[12.5px] font-semibold', on ? 'border-brand bg-brand text-on-brand' : 'border-line-strong text-ink-2')}>{m.name}</button>;
            })}
          </div>
        </Group>
        <Group label="첨부 파일 (선택)">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-[13px] text-ink-2 hover:bg-sunken">
            <Paperclip size={15} />{files.length ? files.map((f) => f.name).join(', ') : '보고 자료를 붙이세요 (PDF·엑셀·사진 등)'}
            <input type="file" multiple hidden onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </label>
        </Group>
      </div>
    </Modal>
  );
}

/** 필요 시간: 5분 단위로 직접 입력 (5분~3시간) */
const snap5 = (n: number) => Math.min(180, Math.max(5, Math.round((Number.isFinite(n) ? n : 20) / 5) * 5));
function MinutesInput({ value, onChange }: { value: number; onChange(n: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const step = (d: number) => onChange(snap5(value + d));
  const btn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface text-[18px] font-bold text-ink-2 hover:bg-sunken disabled:opacity-30';
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label="5분 줄이기" className={btn} disabled={value <= 5} onClick={() => step(-5)}>−</button>
      <div className="relative flex-1">
        <Input type="number" inputMode="numeric" min={5} max={180} step={5} aria-label="필요 시간(분)" value={text}
          onChange={(e) => setText(e.target.value)} onBlur={() => onChange(snap5(Number(text)))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onChange(snap5(Number(text))); } }}
          className="!h-10 pr-9 text-center text-[15px] font-semibold" />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-ink-3">분</span>
      </div>
      <button type="button" aria-label="5분 늘리기" className={btn} disabled={value >= 180} onClick={() => step(5)}>+</button>
    </div>
  );
}

/** 버튼 묶음 제목 (label로 감싸면 버튼 이름이 엉킨다) */
function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return <div role="group" aria-label={label}><p className="mb-1.5 text-[13px] font-semibold text-ink-2">{label}</p>{children}</div>;
}

/* ───────────── 카드 ───────────── */

function BriefingCard({ x, mode, onChanged, children }: { x: Briefing; mode: 'mine' | 'manage' | 'ceo'; onChanged(): void; children?: React.ReactNode }) {
  const { snap, toast, me } = useStore();
  const members = useMemo(() => byId(snap?.members ?? []), [snap]);
  const who = members.get(x.requesterId);
  const dept = snap?.departments.find((d) => d.id === who?.departmentId)?.name;
  const site = snap?.sites.find((s) => s.id === x.siteId)?.name;
  const act = (fn: () => Promise<unknown>, msg?: string) => void fn().then(() => { if (msg) toast(msg); onChanged(); }).catch((e) => toast(e instanceof Error ? e.message : '처리하지 못했습니다.', 'error'));
  return (
    <Card className={cx('p-4', x.status === 'canceled' && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2">
        {mode !== 'mine' && who && <><Avatar id={who.id} name={who.name} size={28} /><span className="text-[14px] font-bold">{who.name} <span className="font-normal text-ink-3">{who.title}{dept ? ` · ${dept}` : ''}</span></span></>}
        {mode === 'mine' && <span className="text-[13px] font-semibold text-ink-2">{dayLabel(x.date)}</span>}
        <Badge tone={statusTone(x.status)}>{BRIEFING_STATUS[x.status]}{x.status === 'scheduled' && x.time ? ` ${x.time}` : ''}</Badge>
        {x.urgent && <Badge tone="danger">급함</Badge>}
        {x.late && <Badge tone="warn">늦은 신청</Badge>}
        <span className="ml-auto flex items-center gap-1 text-[12.5px] text-ink-3"><Clock size={13} />{x.minutes}분</span>
      </div>
      <p className="mt-2 text-[15px] font-bold">{x.title}</p>
      {x.summary && <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-2">{x.summary}</p>}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-3">
        {site && <span>현장: {site}</span>}
        {!!x.withIds.length && <span className="flex items-center gap-1"><Users size={13} />같이: {x.withIds.map((id) => members.get(id)?.name).filter(Boolean).join(', ')}</span>}
        {x.files.map((f) => <a key={f.url} href={f.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold text-brand-ink hover:underline"><FileText size={13} />{f.name}</a>)}
      </div>
      {x.note && mode !== 'manage' && <p className="mt-2 rounded-lg bg-sunken px-3 py-1.5 text-[12.5px] text-ink-2">메모: {x.note}</p>}
      {children}
      {mode === 'mine' && x.status === 'requested' && x.requesterId === me.id && (
        <div className="mt-3 flex justify-end"><Button size="sm" tone="ghost" onClick={() => { if (confirm('이 보고 신청을 취소할까요?')) act(() => api.briefings.cancel(x.id), '취소했습니다.'); }}><X size={14} />신청 취소</Button></div>
      )}
    </Card>
  );
}

function DayNav({ date, setDate }: { date: string; setDate(d: string): void }) {
  const today = todayIso();
  const tomorrow = nextBusinessDay(today);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" tone={date === today ? 'primary' : 'secondary'} onClick={() => setDate(today)}>오늘</Button>
      <Button size="sm" tone={date === tomorrow ? 'primary' : 'secondary'} onClick={() => setDate(tomorrow)}>다음 근무일</Button>
      <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="!h-9 !w-auto" aria-label="날짜" />
    </div>
  );
}

/* ───────────── admin 계정: 시간 정하기 ───────────── */

function ManageView() {
  const { snap, toast } = useStore();
  const [date, setDate] = useState(todayIso());
  const { list, reload, setList } = useBriefings(date, date);
  const members = useMemo(() => byId(snap?.members ?? []), [snap]);
  const live = (list ?? []).filter((x) => x.status !== 'canceled');
  const pending = live.filter((x) => x.status === 'requested').sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.createdAt.localeCompare(b.createdAt));
  const fixed = live.filter((x) => x.status !== 'requested').sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'));
  const ready = pending.filter((x) => x.time);
  const patch = (id: string, p: Partial<Briefing>) => {
    setList((cur) => (cur ?? []).map((y) => (y.id === id ? { ...y, ...p } : y)));
    void api.briefings.update(id, p).then(() => { if (p.date) reload(); }).catch((e) => { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); reload(); });
  };
  const askText = () => {
    const lines = pending.map((x, i) => `${i + 1}) ${members.get(x.requesterId)?.name ?? ''} ${members.get(x.requesterId)?.title ?? ''} - ${x.title} (${x.minutes}분)${x.urgent ? ' [급함]' : ''}`);
    return `대표님, ${dayLabel(date)} 보고 신청 ${pending.length}건입니다. 몇 시에 진행할까요?\n${lines.join('\n')}`;
  };
  return (
    <div className="mx-auto max-w-[1000px]">
      <PageHeader title="대표님 보고 일정" right={<DayNav date={date} setDate={setDate} />}>
        <span className="text-[13px] text-ink-3">신청을 보고 대표님께 여쭌 뒤 시간을 넣고 [확정]하면 신청자에게 알림이 가고 공유 캘린더에 들어갑니다.</span>
      </PageHeader>
      {!list ? <div className="flex justify-center py-16"><Spinner /></div> : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13.5px]">
            <b>{dayLabel(date)}</b><span className="text-ink-3">신청 {live.length}건 · 시간 정할 것 {pending.length}건 · 확정 {fixed.filter((x) => x.status === 'scheduled').length}건</span>
            <span className="ml-auto flex flex-wrap gap-1.5">
              <Button size="sm" disabled={!pending.length} onClick={() => void navigator.clipboard?.writeText(askText()).then(() => toast('대표님께 여쭐 목록을 복사했습니다. 카톡·채팅에 붙여 넣으세요.'))}><Copy size={14} />여쭐 목록 복사</Button>
              <Button size="sm" tone="primary" disabled={!ready.length} onClick={() => void api.briefings.confirm(ready.map((x) => x.id)).then((n) => { toast(`${n}건 확정했습니다. 신청자에게 알림이 갑니다.`); reload(); }).catch((e) => toast(e.message, 'error'))}>
                <Check size={14} />시간 넣은 {ready.length}건 확정·알림
              </Button>
            </span>
          </div>
          {!live.length && <Empty title="이 날 보고 신청이 없습니다" icon={<CalendarClock size={22} />} />}
          {pending.length > 0 && <h2 className="mb-2.5 text-[15px] font-bold">시간 정할 신청 <span className="text-ink-3">{pending.length}</span></h2>}
          <div className="space-y-3">
            {pending.map((x) => (
              <BriefingCard key={x.id} x={x} mode="manage" onChanged={reload}>
                <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                  <Field label="시간"><Input type="time" step={300} value={x.time ?? ''} onChange={(e) => patch(x.id, { time: e.target.value || null })} className="!h-9 !w-32" /></Field>
                  <Field label="메모 (신청자에게 보임)"><Input defaultValue={x.note} onBlur={(e) => e.target.value !== x.note && patch(x.id, { note: e.target.value })} placeholder="예: 견적서 출력해서 들어오세요" className="!h-9" /></Field>
                  <span className="ml-auto flex flex-wrap gap-1.5">
                    <Button size="sm" tone="ghost" onClick={() => patch(x.id, { status: 'written' })}><PenLine size={14} />서면 보고로</Button>
                    <Button size="sm" tone="ghost" onClick={() => patch(x.id, { date: nextBusinessDay(x.date) })}>다음 근무일로</Button>
                  </span>
                </div>
              </BriefingCard>
            ))}
          </div>
          {fixed.length > 0 && <h2 className="mb-2.5 mt-6 text-[15px] font-bold">정해진 일정 <span className="text-ink-3">{fixed.length}</span></h2>}
          <div className="space-y-3">
            {fixed.map((x) => (
              <BriefingCard key={x.id} x={x} mode="manage" onChanged={reload}>
                {x.status === 'scheduled' && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                    <Field label="시간 바꾸기"><Input type="time" step={300} value={x.time ?? ''} onChange={(e) => patch(x.id, { time: e.target.value || null })} className="!h-9 !w-32" /></Field>
                    <Button size="sm" tone="ghost" className="ml-auto" onClick={() => patch(x.id, { status: 'requested' })}>확정 풀기</Button>
                  </div>
                )}
              </BriefingCard>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ───────────── 대표님: 오늘 보고 일정 ───────────── */

function CeoView() {
  const [date, setDate] = useState(todayIso());
  const { list, reload } = useBriefings(date, date);
  const live = (list ?? []).filter((x) => x.status !== 'canceled');
  const fixed = live.filter((x) => x.status === 'scheduled' || x.status === 'done').sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  const waiting = live.filter((x) => x.status === 'requested');
  const written = live.filter((x) => x.status === 'written');
  return (
    <div className="mx-auto max-w-[900px]">
      <PageHeader title="보고 일정" right={<DayNav date={date} setDate={setDate} />}>
        <span className="text-[13px] text-ink-3">직원이 신청한 보고입니다. 요약을 미리 읽고, 끝나면 [완료]나 [지시 등록]을 누르세요.</span>
      </PageHeader>
      {!list ? <Spinner /> : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2.5 text-[15px] font-bold">{dayLabel(date)} 보고 {fixed.length}건</h2>
            {!fixed.length ? <Empty title="정해진 보고가 없습니다" icon={<CalendarClock size={22} />} /> : (
              <div className="space-y-3">{fixed.map((x) => <CeoItem key={x.id} x={x} onChanged={reload} />)}</div>
            )}
          </section>
          {waiting.length > 0 && (
            <section>
              <h2 className="mb-2.5 text-[15px] font-bold text-ink-2">시간 정하는 중 {waiting.length}건 <span className="text-[12.5px] font-normal text-ink-3">(일정 담당이 여쭤볼 예정)</span></h2>
              <div className="space-y-3">{waiting.map((x) => <BriefingCard key={x.id} x={x} mode="ceo" onChanged={reload} />)}</div>
            </section>
          )}
          {written.length > 0 && (
            <section>
              <h2 className="mb-2.5 text-[15px] font-bold text-ink-2">서면 보고로 바꾼 것 {written.length}건</h2>
              <div className="space-y-3">{written.map((x) => <BriefingCard key={x.id} x={x} mode="ceo" onChanged={reload} />)}</div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function CeoItem({ x, onChanged }: { x: Briefing; onChanged(): void }) {
  const { toast } = useStore();
  const [dir, setDir] = useState<string | null>(null);
  const act = (fn: () => Promise<unknown>, msg: string) => void fn().then(() => { toast(msg); onChanged(); }).catch((e) => toast(e instanceof Error ? e.message : '처리하지 못했습니다.', 'error'));
  return (
    <div className="flex gap-3">
      <div className="w-16 shrink-0 pt-4 text-right"><p className="text-[18px] font-extrabold">{x.time}</p><p className="text-[12px] text-ink-3">{x.minutes}분</p></div>
      <div className="min-w-0 flex-1">
        <BriefingCard x={x} mode="ceo" onChanged={onChanged}>
          {x.status === 'scheduled' && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
              <Button size="sm" tone="primary" onClick={() => act(() => api.briefings.update(x.id, { status: 'done' }), '보고 완료로 표시했습니다.')}><Check size={14} />완료</Button>
              <Button size="sm" onClick={() => setDir('')}><ClipboardCheck size={14} />지시 등록</Button>
              <Button size="sm" tone="ghost" onClick={() => act(() => api.briefings.update(x.id, { status: 'written' }), '서면 보고로 바꿨습니다.')}><PenLine size={14} />서면 보고로</Button>
            </div>
          )}
          {dir !== null && (
            <div className="mt-2 flex gap-2">
              <Input autoFocus value={dir} onChange={(e) => setDir(e.target.value)} placeholder="지시 내용 (이번 주 그 사람의 지시사항에 들어갑니다)" className="!h-9" />
              <Button size="sm" tone="primary" disabled={!dir.trim()} onClick={() => act(async () => { await api.briefings.addDirective(x.id, dir); setDir(null); }, '지시사항으로 등록했습니다.')}>등록</Button>
              <Button size="sm" onClick={() => setDir(null)}>취소</Button>
            </div>
          )}
        </BriefingCard>
      </div>
    </div>
  );
}

/** 대표님 대시보드 맨 위: 오늘 보고 일정 한 줄 요약 */
export function TodayBriefings() {
  const { setView } = useStore();
  const today = todayIso();
  const { list } = useBriefings(today, today);
  const fixed = (list ?? []).filter((x) => x.status === 'scheduled').sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  const waiting = (list ?? []).filter((x) => x.status === 'requested').length;
  const { snap } = useStore();
  if (!list || (!fixed.length && !waiting)) return null;
  const name = (id: string) => snap?.members.find((m) => m.id === id)?.name ?? '';
  return (
    <button onClick={() => setView('briefings')} className="mb-4 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-brand/25 bg-brand-soft/60 px-4 py-3 text-left">
      <CalendarClock size={18} className="text-brand-ink" />
      <b className="text-[14px]">오늘 보고 {fixed.length}건</b>
      {fixed.map((x) => <span key={x.id} className="text-[13px] text-ink-2"><b>{x.time}</b> {name(x.requesterId)} · {x.title}</span>)}
      {waiting > 0 && <span className="text-[12.5px] text-ink-3">시간 정하는 중 {waiting}건</span>}
      <span className="ml-auto text-[12.5px] font-semibold text-brand-ink">자세히 ›</span>
    </button>
  );
}
