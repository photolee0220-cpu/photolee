import { CalendarCheck, Coffee, Lock, Minus, Plus, Settings2, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Avatar, Badge, Button, Card, cx, Empty, Field, Input, Modal, Segmented, Select, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { cafeClosed, cafeSlots, isCafeManager, slotEnd, type CafeReservation, type CafeSettings, type CafeTaken } from '../lib/cafeTypes';
import { memberOrder } from '../lib/derive';
import { parseIsoDate, shiftDay, todayIso } from '../lib/week';
import { useStore } from '../state/store';

/** 직원 복지: 레이어스 혜택 안내 + 창가석 예약 (하루 전까지, 시간대마다 1테이블). 카페 담당·관리자는 예약 명단과 설정 */

const DOW = '일월화수목금토';
const dayLabel = (iso: string) => { const d = parseIsoDate(iso); return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; };

export function WelfarePage() {
  const { me, snap, toast } = useStore();
  const today = todayIso();
  const [s, setS] = useState<CafeSettings | null>(null);
  const [taken, setTaken] = useState<CafeTaken[]>([]);
  const [mine, setMine] = useState<CafeReservation[]>([]);
  const [all, setAll] = useState<CafeReservation[] | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [pick, setPick] = useState<{ slot: string; taken: CafeTaken | null } | null>(null);
  const [settings, setSettings] = useState(false);
  const manager = isCafeManager(me, s);
  const days = useMemo(() => (s ? Array.from({ length: Math.min(s.daysAhead, 21) + 1 }, (_, i) => shiftDay(today, i)) : []), [s, today]);

  const reload = useCallback(async () => {
    const st = await api.cafe.settings();
    setS(st);
    const to = shiftDay(today, st.daysAhead);
    const [t, m] = await Promise.all([api.cafe.taken(today, to), api.cafe.mine()]);
    setTaken(t); setMine(m);
    if (isCafeManager(me, st)) setAll(await api.cafe.list(today, to));
  }, [today, me]);

  useEffect(() => { reload().catch((e) => toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error')); }, [reload, toast]);
  // 처음 고르는 날: 내일부터 예약 받는 첫날
  useEffect(() => {
    if (!s || date) return;
    setDate(days.find((d) => d > today && !cafeClosed(d, s)) ?? days[1] ?? today);
  }, [s, days, date, today]);

  if (!s || !snap || !date) return <div className="flex justify-center py-20"><Spinner /></div>;
  const who = (id: string) => snap.members.find((m) => m.id === id);
  const slots = cafeSlots(s);
  const closed = cafeClosed(date, s);
  const isToday = date <= today;
  const takenAt = (slot: string) => taken.find((t) => t.date === date && t.slot === slot) ?? null;
  const fullOf = (slot: string) => all?.find((r) => r.date === date && r.slot === slot) ?? null;
  const notice = s.notice.split('\n').map((l) => l.trim()).filter(Boolean);

  const cancel = async (id: string, msg = '예약을 취소했습니다.') => {
    try { await api.cafe.cancel(id); await reload(); toast(msg); setPick(null); } catch (e) { toast(e instanceof Error ? e.message : '취소하지 못했습니다.', 'error'); }
  };

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader title="직원 복지">
        <span className="text-[13px] text-ink-3">사내 카페 레이어스 혜택과 {s.seatLabel} 예약</span>
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card className="min-w-0 p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Coffee size={18} className="text-brand" />
            <h2 className="text-[16px] font-bold">레이어스 {s.seatLabel} 예약</h2>
            <span className="text-[12.5px] text-ink-3">시간마다 1테이블 · 월~토 · 하루 전까지 예약</span>
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-2 scrollbar-thin">
            {days.map((d) => {
              const off = cafeClosed(d, s);
              const cnt = taken.filter((t) => t.date === d).length;
              const sel = d === date;
              return (
                <button key={d} type="button" onClick={() => setDate(d)}
                  className={cx('flex min-w-[58px] shrink-0 flex-col items-center rounded-xl border px-2 py-2 text-[12px] transition-colors',
                    sel ? 'border-brand bg-brand text-on-brand' : off ? 'border-line bg-sunken text-ink-3' : 'border-line bg-surface hover:border-line-strong')}>
                  <span className={cx('font-semibold', !sel && parseIsoDate(d).getDay() === 6 && 'text-brand-ink')}>{DOW[parseIsoDate(d).getDay()]}</span>
                  <span className="text-[16px] font-bold leading-tight">{parseIsoDate(d).getDate()}</span>
                  <span className={cx('mt-0.5 text-[10.5px]', sel ? 'text-on-brand/80' : 'text-ink-3')}>{d === today ? '오늘' : off ? '휴무' : cnt >= slots.length ? '마감' : cnt ? `${cnt}건` : '여유'}</span>
                </button>
              );
            })}
          </div>

          <p className="mb-3 mt-2 text-[14px] font-bold">{dayLabel(date)}</p>
          {closed ? <Empty title={`${closed}이라 예약을 받지 않습니다`} icon={<CalendarCheck size={22} />} /> : (
            <>
              {isToday && !manager && <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">오늘 예약은 받지 않습니다. 예약은 하루 전까지 해 주세요. 오늘 이용은 카페에 직접 문의해 주세요.</p>}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {slots.map((slot) => {
                  const t = takenAt(slot);
                  const full = fullOf(slot);
                  const person = full ? who(full.memberId) : null;
                  const state = t ? (t.mine ? 'mine' : 'taken') : 'free';
                  const disabled = (state === 'free' && isToday && !manager) || (state === 'taken' && !manager);
                  return (
                    <button key={slot} type="button" disabled={disabled} onClick={() => setPick({ slot, taken: t })}
                      className={cx('rounded-xl border px-3 py-2.5 text-left transition-colors',
                        state === 'mine' ? 'border-brand bg-brand-soft' : state === 'taken' ? 'border-line bg-sunken' : 'border-line bg-surface hover:border-brand',
                        disabled && 'cursor-default opacity-60')}>
                      <span className="block text-[14px] font-bold">{slot}<span className="font-normal text-ink-3">–{slotEnd(slot, s.slotMinutes)}</span></span>
                      <span className={cx('mt-0.5 block truncate text-[12px] font-semibold', state === 'mine' ? 'text-brand-ink' : state === 'taken' ? 'text-ink-3' : 'text-ok')}>
                        {state === 'mine' ? '내 예약' : state === 'taken' ? (manager && full ? (full.blocked ? '매장 사용' : `${person?.name ?? '직원'} ${full.party}명`) : '예약됨') : isToday && !manager ? '당일 불가' : '예약 가능'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </Card>

        <div className="min-w-0 space-y-4">
          <Card className="p-4">
            <h2 className="mb-2 text-[15px] font-bold">내 예약</h2>
            {!mine.length ? <p className="text-[13px] text-ink-3">예약이 없습니다. 날짜와 시간을 골라 예약해 보세요.</p> : (
              <ul className="space-y-2">
                {mine.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 rounded-lg bg-sunken/70 px-3 py-2 text-[13.5px]">
                    <span className="min-w-0 flex-1"><b>{dayLabel(r.date)} {r.slot}</b> · {r.party}명{r.memo && <span className="block truncate text-[12px] text-ink-3">{r.memo}</span>}</span>
                    <Button size="sm" tone="ghost" onClick={() => { if (confirm(`${dayLabel(r.date)} ${r.slot} 예약을 취소할까요?`)) void cancel(r.id); }}>취소</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-4">
            <h2 className="mb-2 text-[15px] font-bold">레이어스 임직원 혜택</h2>
            {notice.length ? <ul className="space-y-1.5 text-[13.5px]">{notice.map((l, i) => <li key={i} className="flex gap-2"><span className="text-brand">•</span><span>{l}</span></li>)}</ul>
              : <p className="text-[13px] text-ink-3">{manager ? '아래 [예약 설정]에서 혜택 안내를 적으면 직원들에게 보입니다.' : '혜택 안내를 준비하고 있습니다.'}</p>}
            <p className="mt-3 text-[12px] text-ink-3">카페에서 직원 확인 후 적용됩니다.</p>
          </Card>
        </div>
      </div>

      {manager && all && <ManagerBoard all={all} s={s} who={who} onCancel={(id) => { if (confirm('이 예약을 취소할까요? 예약한 사람에게 알림이 갑니다.')) void cancel(id, '취소하고 예약한 분께 알렸습니다.'); }} onSettings={() => setSettings(true)} />}
      {pick && <PickModal date={date} slot={pick.slot} t={pick.taken} full={fullOf(pick.slot)} s={s} manager={manager} isToday={isToday} who={who}
        onClose={() => setPick(null)} onDone={async (msg) => { setPick(null); await reload(); toast(msg); }} onCancel={(id) => void cancel(id)} />}
      {settings && <SettingsModal s={s} onClose={() => setSettings(false)} onSaved={(n) => { setS(n); setSettings(false); toast('예약 설정을 저장했습니다.'); void reload(); }} />}
    </div>
  );
}

function PickModal({ date, slot, t, full, s, manager, isToday, who, onClose, onDone, onCancel }: {
  date: string; slot: string; t: CafeTaken | null; full: CafeReservation | null; s: CafeSettings; manager: boolean; isToday: boolean;
  who(id: string): { name: string; title: string } | undefined; onClose(): void; onDone(msg: string): void; onCancel(id: string): void;
}) {
  const { toast } = useStore();
  const [party, setParty] = useState(1);
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const when = `${dayLabel(date)} ${slot}–${slotEnd(slot, s.slotMinutes)} · ${s.seatLabel}`;
  const reserve = async (block = false) => {
    setBusy(true);
    try {
      await api.cafe.reserve({ date, slot, party, memo: block ? memo || '매장 사용' : memo, block });
      onDone(block ? '이 시간을 막았습니다.' : api.mode === 'demo' ? '예약했습니다. (실제 사이트에서는 점장님께 알림이 갑니다)' : '예약했습니다. 점장님께 알림이 갔습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '예약하지 못했습니다.', 'error'); setBusy(false); }
  };

  if (t) {
    const p = full ? who(full.memberId) : null;
    return (
      <Modal open onClose={onClose} title={t.mine ? '내 예약' : '예약 내용'} width={420}
        footer={<><Button onClick={onClose}>닫기</Button>{t.id && <Button tone="danger" onClick={() => onCancel(t.id!)}><Trash2 size={15} />예약 취소</Button>}</>}>
        <p className="font-bold">{when}</p>
        {full && (manager || t.mine) && (
          <div className="mt-3 space-y-1 text-[14px]">
            {full.blocked ? <p><Badge tone="warn">매장 사용</Badge> {full.memo}</p> : <>
              <p><Users size={14} className="mr-1 inline" />{p ? `${p.name} ${p.title}` : '직원'} · {full.party}명</p>
              {full.memo && <p className="text-ink-2">메모: {full.memo}</p>}
            </>}
          </div>
        )}
        {t.mine && <p className="mt-3 text-[12.5px] text-ink-3">취소하면 점장님께 알림이 갑니다.</p>}
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="창가석 예약" width={440}
      footer={<>
        {manager && <Button disabled={busy} onClick={() => void reserve(true)} title="매장 사정으로 이 시간 예약을 막습니다"><Lock size={15} />이 시간 막기</Button>}
        <span className="flex-1" />
        <Button onClick={onClose}>닫기</Button>
        <Button tone="primary" disabled={busy || (isToday && !manager)} onClick={() => void reserve()}><CalendarCheck size={15} />예약하기</Button>
      </>}>
      <p className="font-bold">{when}</p>
      <div className="mt-4 space-y-3">
        <Field label="인원 (본인 포함)">
          <div className="flex items-center gap-2">
            <Button size="sm" aria-label="한 명 줄이기" disabled={party <= 1} onClick={() => setParty((n) => n - 1)}><Minus size={14} /></Button>
            <span className="w-10 text-center text-[16px] font-bold">{party}명</span>
            <Button size="sm" aria-label="한 명 늘리기" disabled={party >= 10} onClick={() => setParty((n) => n + 1)}><Plus size={14} /></Button>
          </div>
        </Field>
        <Field label="메모 (선택)" hint="예: 협력업체 미팅, 건축주 상담">
          <Input value={memo} maxLength={100} onChange={(e) => setMemo(e.target.value)} placeholder="점장님께 남길 말" />
        </Field>
        <p className="text-[12.5px] text-ink-3">예약하면 점장님께 알림이 갑니다. 못 가게 되면 [내 예약]에서 취소해 주세요.</p>
      </div>
    </Modal>
  );
}

type Range = 'today' | 'tomorrow' | 'week' | 'all';

function ManagerBoard({ all, s, who, onCancel, onSettings }: {
  all: CafeReservation[]; s: CafeSettings; who(id: string): { id: string; name: string; title: string } | undefined; onCancel(id: string): void; onSettings(): void;
}) {
  const today = todayIso();
  const [range, setRange] = useState<Range>('week');
  const end = range === 'today' ? today : range === 'tomorrow' ? shiftDay(today, 1) : range === 'week' ? shiftDay(today, 6) : '9999-12-31';
  const start = range === 'tomorrow' ? shiftDay(today, 1) : today;
  const rows = all.filter((r) => r.date >= start && r.date <= end);
  return (
    <Card className="mt-4 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[16px] font-bold">예약 명단</h2>
        <Badge tone="note"><Lock size={11} />점장·관리자만</Badge>
        <span className="flex-1" />
        <Segmented<Range> value={range} onChange={setRange} options={[{ id: 'today', label: '오늘' }, { id: 'tomorrow', label: '내일' }, { id: 'week', label: '7일' }, { id: 'all', label: '전체' }]} />
        <Button size="sm" onClick={onSettings}><Settings2 size={14} />예약 설정</Button>
      </div>
      {!s.managerIds.length && <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">아직 카페 담당(점장)이 지정되지 않아 예약 알림을 받을 사람이 없습니다. [예약 설정]에서 지정해 주세요.</p>}
      {!rows.length ? <p className="py-6 text-center text-[13px] text-ink-3">이 기간에 예약이 없습니다.</p> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const p = who(r.memberId);
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[14px]">
                <span className="w-[120px] shrink-0 font-bold">{dayLabel(r.date)} {r.slot}</span>
                {r.blocked ? <span className="flex-1"><Badge tone="warn">매장 사용</Badge> <span className="text-ink-2">{r.memo}</span></span> : (
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {p && <Avatar id={p.id} name={p.name} size={24} />}
                    <span className="min-w-0"><b>{p?.name ?? '직원'}</b> <span className="text-ink-3">{p?.title}</span> · {r.party}명{r.memo && <span className="text-ink-2"> · {r.memo}</span>}</span>
                  </span>
                )}
                <Button size="sm" tone="ghost" onClick={() => onCancel(r.id)}><X size={14} />{r.blocked ? '막기 풀기' : '취소'}</Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function SettingsModal({ s, onClose, onSaved }: { s: CafeSettings; onClose(): void; onSaved(s: CafeSettings): void }) {
  const { me, snap, toast } = useStore();
  const [d, setD] = useState(s);
  const [off, setOff] = useState('');
  const [busy, setBusy] = useState(false);
  const members = (snap?.members ?? []).filter((m) => m.active).sort(memberOrder(snap?.departments ?? []));
  const save = async () => {
    setBusy(true);
    try { onSaved(await api.cafe.saveSettings(d)); } catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="예약 설정" width={560} footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>저장</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="첫 시간"><Input type="time" step={900} value={d.open} onChange={(e) => setD({ ...d, open: e.target.value })} /></Field>
          <Field label="마감"><Input type="time" step={900} value={d.close} onChange={(e) => setD({ ...d, close: e.target.value })} /></Field>
          <Field label="한 칸">
            <Select value={d.slotMinutes} onChange={(e) => setD({ ...d, slotMinutes: Number(e.target.value) })}>
              {[30, 60, 90, 120].map((m) => <option key={m} value={m}>{m < 60 ? `${m}분` : `${m / 60}시간${m % 60 ? ' 30분' : ''}`}</option>)}
            </Select>
          </Field>
          <Field label="며칠 뒤까지"><Input type="number" min={1} max={90} value={d.daysAhead} onChange={(e) => setD({ ...d, daysAhead: Number(e.target.value) || 30 })} /></Field>
        </div>
        <p className="-mt-2 text-[12px] text-ink-3">지금 설정이면 하루 {cafeSlots(d).length}칸: {cafeSlots(d).slice(0, 4).join(', ')}{cafeSlots(d).length > 4 ? ' …' : ''}</p>
        <Field label="쉬는 날 (예약 안 받는 날)" hint="일요일과 1/1·3/1·5/5·6/6·8/15·10/3·10/9·12/25는 자동으로 막힙니다. 설·추석·부처님오신날·대체공휴일은 여기 넣어 주세요.">
          <div className="flex gap-2">
            <Input type="date" value={off} min={todayIso()} onChange={(e) => setOff(e.target.value)} />
            <Button disabled={!off} onClick={() => { setD({ ...d, closedDates: [...new Set([...d.closedDates, off])].sort() }); setOff(''); }}>추가</Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {d.closedDates.filter((x) => x >= todayIso()).map((x) => (
              <span key={x} className="inline-flex items-center gap-1 rounded-full bg-sunken px-2.5 py-1 text-[12.5px]">{dayLabel(x)}
                <button type="button" aria-label="빼기" onClick={() => setD({ ...d, closedDates: d.closedDates.filter((y) => y !== x) })}><X size={12} /></button></span>
            ))}
          </div>
        </Field>
        <Field label="자리 이름"><Input value={d.seatLabel} maxLength={30} onChange={(e) => setD({ ...d, seatLabel: e.target.value })} /></Field>
        <Field label="혜택 안내 (한 줄에 하나)">
          <textarea rows={5} value={d.notice} onChange={(e) => setD({ ...d, notice: e.target.value })}
            className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-[14px] leading-[1.6] focus:border-brand focus:outline-none" />
        </Field>
        <Field label="카페 담당 (예약 알림 받고 명단 보는 사람)" hint={me?.isAdmin ? '점장님 계정을 고르세요. 관리자는 담당이 아니어도 명단을 볼 수 있습니다.' : '담당 지정은 관리자가 합니다.'}>
          <div className="flex flex-wrap items-center gap-1.5">
            {d.managerIds.map((id) => members.find((m) => m.id === id)).filter(Boolean).map((m) => (
              <span key={m!.id} className="inline-flex items-center gap-1 rounded-full bg-sunken py-0.5 pl-0.5 pr-2 text-[13px]"><Avatar id={m!.id} name={m!.name} size={20} />{m!.name} {m!.title}
                {me?.isAdmin && <button type="button" aria-label="담당에서 빼기" onClick={() => setD({ ...d, managerIds: d.managerIds.filter((x) => x !== m!.id) })}><X size={12} /></button>}</span>
            ))}
            {me?.isAdmin && (
              <select value="" onChange={(e) => e.target.value && setD({ ...d, managerIds: [...d.managerIds, e.target.value] })} aria-label="담당 추가"
                className="h-8 rounded-full border border-dashed border-line-strong bg-transparent px-2 text-[12.5px] text-ink-3 hover:border-brand">
                <option value="">+ 담당 지정</option>
                {members.filter((m) => !d.managerIds.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{m.name} {m.title}</option>)}
              </select>
            )}
          </div>
        </Field>
      </div>
    </Modal>
  );
}
