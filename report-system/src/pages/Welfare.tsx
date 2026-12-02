import { CalendarCheck, Check, ChevronLeft, ChevronRight, Clock, Gift, Lock, Minus, Plus, Settings2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Avatar, Badge, Button, Card, cx, Field, Input, Modal, Segmented, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import {
  LAYERS_BENEFITS, START_STEP, cafeClosed, durationLabel, endOf, isCafeManager, overlaps, startTimes, toMin,
  type CafeReservation, type CafeSettings, type CafeTaken,
} from '../lib/cafeTypes';
import { memberOrder } from '../lib/derive';
import { parseIsoDate, shiftDay, todayIso } from '../lib/week';
import { useStore } from '../state/store';

/** 직원 복지: 분류별 탭 (지금은 레이어스 카페). 카페는 혜택 안내 + 창가석 예약 (네이버 예약처럼 달력 → 시간 → 이용 시간 → 인원) */

type Category = 'cafe';
const DOW = '일월화수목금토';
const dayLabel = (iso: string) => { const d = parseIsoDate(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일(${DOW[d.getDay()]})`; };
const shortDay = (iso: string) => { const d = parseIsoDate(iso); return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; };

export function WelfarePage() {
  const [cat, setCat] = useState<Category>('cafe');
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader title="직원 복지" right={<Segmented<Category> value={cat} onChange={setCat} options={[{ id: 'cafe', label: '레이어스 카페' }]} />}>
        <span className="text-[13px] text-ink-3">사닥다리 임직원 복리후생</span>
      </PageHeader>
      {cat === 'cafe' && <CafeSection />}
    </div>
  );
}

function CafeSection() {
  const { me, snap, toast } = useStore();
  const today = todayIso();
  const [s, setS] = useState<CafeSettings | null>(null);
  const [taken, setTaken] = useState<CafeTaken[]>([]);
  const [mine, setMine] = useState<CafeReservation[]>([]);
  const [all, setAll] = useState<CafeReservation[] | null>(null);
  const [settings, setSettings] = useState(false);
  const manager = isCafeManager(me, s);

  const reload = useCallback(async () => {
    const st = await api.cafe.settings();
    setS(st);
    const to = shiftDay(today, st.daysAhead);
    const [t, m] = await Promise.all([api.cafe.taken(today, to), api.cafe.mine()]);
    setTaken(t); setMine(m);
    if (isCafeManager(me, st)) setAll(await api.cafe.list(today, to));
  }, [today, me]);
  useEffect(() => { reload().catch((e) => toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error')); }, [reload, toast]);

  if (!s || !snap) return <div className="flex justify-center py-20"><Spinner /></div>;
  const who = (id: string) => snap.members.find((m) => m.id === id);
  const cancel = async (r: CafeReservation, byCafe = false) => {
    const msg = byCafe ? `${shortDay(r.date)} ${r.start} 예약을 취소할까요? 예약한 분께 알림이 갑니다.` : `${shortDay(r.date)} ${r.start} 예약을 취소할까요?`;
    if (!confirm(msg)) return;
    try { await api.cafe.cancel(r.id); await reload(); toast('예약을 취소했습니다.'); } catch (e) { toast(e instanceof Error ? e.message : '취소하지 못했습니다.', 'error'); }
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Booking s={s} taken={taken} manager={manager} onBooked={reload} />
        <div className="min-w-0 space-y-4">
          <Card className="p-4">
            <h2 className="mb-2 text-[15px] font-bold">내 예약</h2>
            {!mine.length ? <p className="text-[13px] text-ink-3">예약이 없습니다.</p> : (
              <ul className="space-y-2">
                {mine.map((r) => (
                  <li key={r.id} className="rounded-xl bg-sunken/70 px-3 py-2.5 text-[13.5px]">
                    <div className="flex items-center gap-2">
                      {r.status === 'confirmed' ? <Badge tone="ok">예약 확정</Badge> : <Badge tone="warn">확인 대기</Badge>}
                      <span className="flex-1" />
                      <button type="button" onClick={() => void cancel(r)} className="text-[12.5px] font-semibold text-ink-3 hover:text-danger">취소</button>
                    </div>
                    <p className="mt-1.5 font-bold">{shortDay(r.date)} {r.start}~{endOf(r.start, r.minutes)}</p>
                    <p className="text-ink-2">{s.seatLabel} · {r.party}명{r.memo && ` · ${r.memo}`}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Benefits notice={s.notice} />
        </div>
      </div>
      {manager && all && <ManagerBoard all={all} s={s} who={who} onChanged={reload} onCancel={(r) => void cancel(r, true)} onSettings={() => setSettings(true)} />}
      {settings && <SettingsModal s={s} onClose={() => setSettings(false)} onSaved={(n) => { setS(n); setSettings(false); toast('예약 설정을 저장했습니다.'); void reload(); }} />}
    </>
  );
}

/* ───────────── 예약하기 (달력 → 도착 시간 → 이용 시간 → 인원) ───────────── */

function Booking({ s, taken, manager, onBooked }: { s: CafeSettings; taken: CafeTaken[]; manager: boolean; onBooked(): Promise<void> }) {
  const { toast } = useStore();
  const today = todayIso();
  const last = shiftDay(today, s.daysAhead);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [date, setDate] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [party, setParty] = useState(2);
  const [memo, setMemo] = useState('');
  const [block, setBlock] = useState(false);
  const [step, setStep] = useState<'pick' | 'confirm' | 'done'>('pick');
  const [busy, setBusy] = useState(false);

  const dayTaken = useMemo(() => taken.filter((t) => t.date === date), [taken, date]);
  const durFits = (t: string, d: number) => toMin(t) + d <= toMin(s.close) && !overlaps(dayTaken, t, d);
  const startOk = (t: string) => s.durations.some((d) => durFits(t, d)) && (!date || date !== today || toMin(t) > nowMin());
  const selectable = (d: string) => d >= (manager ? today : shiftDay(today, 1)) && d <= last && !cafeClosed(d, s);

  const pickDate = (d: string) => { setDate(d); setStart(null); setMinutes(null); setBlock(d === today); };
  const pickStart = (t: string) => { setStart(t); setMinutes(s.durations.find((d) => durFits(t, d)) ?? null); };
  const times = startTimes(s);
  const groups: [string, string[]][] = [['오전', times.filter((t) => toMin(t) < 12 * 60)], ['오후', times.filter((t) => toMin(t) >= 12 * 60)]];

  const submit = async () => {
    if (!date || !start || !minutes) return;
    setBusy(true);
    try {
      await api.cafe.reserve({ date, start, minutes, party, memo, block });
      await onBooked();
      setStep('done');
    } catch (e) { toast(e instanceof Error ? e.message : '예약하지 못했습니다.', 'error'); setStep('pick'); }
    setBusy(false);
  };
  const reset = () => { setStep('pick'); setDate(null); setStart(null); setMinutes(null); setMemo(''); setParty(2); setBlock(false); };
  const ready = !!(date && start && minutes);

  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="border-b border-line px-4 py-3.5 sm:px-5">
        <h2 className="flex items-center gap-2 text-[16px] font-bold"><CalendarCheck size={18} className="text-brand" />{s.seatLabel} 예약</h2>
        <p className="mt-0.5 text-[12.5px] text-ink-3">임직원 전용 · 시간대별 1테이블 · 월~토 · 하루 전까지 예약</p>
      </div>
      <div className="space-y-6 px-4 py-4 sm:px-5">
        <section>
          <StepTitle n={1} title="날짜" value={date ? dayLabel(date) : undefined} />
          <MonthCalendar month={month} onMonth={setMonth} today={today} last={last} selected={date} selectable={selectable}
            reason={(d) => cafeClosed(d, s)} dots={(d) => { const xs = taken.filter((t) => t.date === d); return { mine: xs.some((t) => t.mine), any: xs.length > 0 }; }} onPick={pickDate} />
        </section>

        {date && (
          <section>
            <StepTitle n={2} title="도착 시간" value={start ?? undefined} />
            {date === today && <p className="mb-2 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn">오늘은 매장 사용으로 막는 것만 됩니다 (직원 예약은 하루 전까지).</p>}
            {groups.filter(([, list]) => list.length).map(([label, list]) => (
              <div key={label} className="mb-2">
                <p className="mb-1.5 text-[12px] font-semibold text-ink-3">{label}</p>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {list.map((t) => {
                    const ok = startOk(t);
                    return (
                      <button key={t} type="button" disabled={!ok} onClick={() => pickStart(t)}
                        className={cx('h-10 rounded-lg border text-[14px] font-semibold transition-colors',
                          start === t ? 'border-brand bg-brand text-on-brand' : ok ? 'border-line bg-surface hover:border-brand' : 'border-line bg-sunken text-ink-3 line-through decoration-1')}>
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <p className="text-[12px] text-ink-3">{START_STEP}분 단위 · 줄 그은 시간은 이미 예약이 있습니다</p>
          </section>
        )}

        {date && start && (
          <section>
            <StepTitle n={3} title="이용 시간" value={minutes ? `${start}~${endOf(start, minutes)}` : undefined} />
            <div className="flex flex-wrap gap-1.5">
              {s.durations.map((d) => {
                const ok = durFits(start, d);
                return (
                  <button key={d} type="button" disabled={!ok} onClick={() => setMinutes(d)}
                    className={cx('h-10 rounded-lg border px-4 text-[14px] font-semibold',
                      minutes === d ? 'border-brand bg-brand text-on-brand' : ok ? 'border-line bg-surface hover:border-brand' : 'border-line bg-sunken text-ink-3 line-through decoration-1')}>
                    {durationLabel(d)}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[12px] text-ink-3">다음 예약이나 마감과 겹치는 시간은 고를 수 없습니다</p>
          </section>
        )}

        {date && start && minutes && (
          <section>
            <StepTitle n={4} title="인원" value={`${party}명`} />
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Button size="sm" aria-label="한 명 줄이기" disabled={party <= 1} onClick={() => setParty((n) => n - 1)}><Minus size={14} /></Button>
                <span className="w-12 text-center text-[17px] font-bold">{party}명</span>
                <Button size="sm" aria-label="한 명 늘리기" disabled={party >= 10} onClick={() => setParty((n) => n + 1)}><Plus size={14} /></Button>
              </div>
              <span className="text-[12.5px] text-ink-3">본인 포함{party > 1 ? ` · 동행 ${party - 1}명은 동행자 할인` : ''}</span>
            </div>
            <Input value={memo} maxLength={100} onChange={(e) => setMemo(e.target.value)} placeholder="요청 사항 (선택) · 예: 협력업체 미팅" className="mt-3" />
          </section>
        )}
      </div>
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-surface px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1 text-[13.5px]">
          {ready ? <><b>{dayLabel(date!)} {start}~{endOf(start!, minutes!)}</b><span className="text-ink-2"> · {party}명</span></>
            : <span className="text-ink-3">{!date ? '날짜를 골라 주세요' : !start ? '도착 시간을 골라 주세요' : '이용 시간을 골라 주세요'}</span>}
        </div>
        <Button tone="primary" disabled={!ready} onClick={() => setStep('confirm')}>예약 신청</Button>
      </div>

      {step === 'confirm' && ready && (
        <Modal open onClose={() => setStep('pick')} title="예약 내용 확인" width={440}
          footer={<><Button onClick={() => setStep('pick')}>고치기</Button><Button tone="primary" disabled={busy} onClick={() => void submit()}>{busy ? <Spinner /> : <Check size={15} />}{block ? '이 시간 막기' : '신청하기'}</Button></>}>
          <dl className="grid grid-cols-[72px_1fr] gap-y-2 text-[14px]">
            <dt className="text-ink-3">장소</dt><dd className="font-semibold">레이어스 {s.seatLabel}</dd>
            <dt className="text-ink-3">날짜</dt><dd className="font-semibold">{dayLabel(date!)}</dd>
            <dt className="text-ink-3">시간</dt><dd className="font-semibold">{start}~{endOf(start!, minutes!)} ({durationLabel(minutes!)})</dd>
            <dt className="text-ink-3">인원</dt><dd className="font-semibold">{party}명</dd>
            {memo && <><dt className="text-ink-3">요청</dt><dd>{memo}</dd></>}
          </dl>
          {manager && (
            <div className="mt-4 rounded-xl border border-line px-3 py-2.5">
              <Toggle checked={block} onChange={(v) => setBlock(v || date === today)} label={<span className="text-[13.5px]"><b>매장 사용으로 막기</b> <span className="text-ink-3">직원 예약이 아니라 이 시간을 비워 둡니다</span></span>} />
            </div>
          )}
          {!block && <p className="mt-4 rounded-lg bg-sunken px-3 py-2.5 text-[13px] text-ink-2">신청하면 점장님께 알림이 갑니다. 점장님이 확인하면 <b>예약 완료 알림</b>을 보내 드립니다. 전날 저녁 6시에도 한 번 더 알려 드립니다.</p>}
        </Modal>
      )}
      {step === 'done' && (
        <Modal open onClose={reset} title={block ? '시간을 막았습니다' : '예약을 신청했습니다'} width={420} footer={<Button tone="primary" onClick={reset}>확인</Button>}>
          <div className="flex flex-col items-center py-2 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-ok-soft text-ok"><Check size={26} /></span>
            <p className="mt-3 font-bold">{dayLabel(date!)} {start}~{endOf(start!, minutes!)} · {party}명</p>
            {!block && <p className="mt-1.5 text-[13.5px] text-ink-2">{api.mode === 'demo' ? '(체험판은 알림을 보내지 않습니다) ' : ''}점장님이 확인하면 예약 완료 알림이 옵니다.</p>}
            {!block && party > 1 && <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-ink-2">동행 {party - 1}명은 음료·브런치 정상가의 15% 할인 (디저트 제외)</p>}
          </div>
        </Modal>
      )}
    </Card>
  );
}

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

function StepTitle({ n, title, value }: { n: number; title: string; value?: string }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span className={cx('flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-bold', value ? 'bg-brand text-on-brand' : 'bg-sunken text-ink-2')}>{value ? <Check size={13} /> : n}</span>
      <h3 className="text-[15px] font-bold">{title}</h3>
      {value && <span className="text-[13.5px] font-semibold text-brand-ink">{value}</span>}
    </div>
  );
}

function MonthCalendar({ month, onMonth, today, last, selected, selectable, reason, dots, onPick }: {
  month: string; onMonth(m: string): void; today: string; last: string; selected: string | null;
  selectable(d: string): boolean; reason(d: string): string | null; dots(d: string): { mine: boolean; any: boolean }; onPick(d: string): void;
}) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [...Array<null>(first.getDay()).fill(null), ...Array.from({ length: daysIn }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const shift = (k: number) => { const d = new Date(y, m - 1 + k, 1); onMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  return (
    <div className="mx-auto max-w-[420px]">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="이전 달" disabled={month <= today.slice(0, 7)} onClick={() => shift(-1)} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-sunken disabled:opacity-30"><ChevronLeft size={18} /></button>
        <span className="text-[15px] font-bold">{y}년 {m}월</span>
        <button type="button" aria-label="다음 달" disabled={month >= last.slice(0, 7)} onClick={() => shift(1)} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-sunken disabled:opacity-30"><ChevronRight size={18} /></button>
      </div>
      <div className="grid grid-cols-7 text-center text-[12px] font-semibold text-ink-3">
        {[...DOW].map((d, i) => <span key={d} className={cx('py-1', i === 0 && 'text-danger', i === 6 && 'text-brand-ink')}>{d}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-y-1">
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const ok = selectable(d);
          const sel = d === selected;
          const dot = dots(d);
          const why = reason(d);
          return (
            <button key={d} type="button" disabled={!ok} onClick={() => onPick(d)} title={why ?? (d <= today ? '하루 전까지 예약' : d > last ? '아직 예약을 받지 않는 날' : undefined)}
              className={cx('relative mx-auto flex h-11 w-11 flex-col items-center justify-center rounded-full text-[14px] transition-colors',
                sel ? 'bg-brand font-bold text-on-brand' : ok ? 'font-semibold hover:bg-brand-soft' : 'text-ink-3/50',
                d === today && !sel && 'ring-1 ring-line-strong')}>
              {Number(d.slice(8))}
              {(dot.mine || dot.any) && <span className={cx('absolute bottom-1 h-1 w-1 rounded-full', sel ? 'bg-on-brand' : dot.mine ? 'bg-brand' : 'bg-ink-3')} />}
            </button>
          );
        })}
      </div>
      <p className="mt-2 flex flex-wrap justify-center gap-x-3 text-[11.5px] text-ink-3">
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-brand" />내 예약</span>
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-ink-3" />다른 예약 있음</span>
        <span>흐린 날: 일요일·휴무·당일</span>
      </p>
    </div>
  );
}

/* ───────────── 임직원 혜택 (복리후생비 지급기준) ───────────── */

function BenefitRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-[13px] text-ink-2">{label}</span>
      <span className="text-right text-[14px] font-bold">{value}{note && <span className="ml-1 text-[11.5px] font-normal text-ink-3">({note})</span>}</span>
    </div>
  );
}

function Benefits({ notice }: { notice: string }) {
  const b = LAYERS_BENEFITS;
  const extra = notice.split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <Card className="p-4">
      <h2 className="flex items-center gap-1.5 text-[15px] font-bold"><Gift size={16} className="text-brand" />레이어스 임직원 혜택</h2>
      <p className="mt-0.5 flex items-center gap-1 text-[12px] text-ink-3"><Clock size={11} />{b.when}</p>
      <div className="mt-3 rounded-xl bg-brand-soft/60 px-3 py-1.5">
        <p className="pt-1 text-[12px] font-bold text-brand-ink">임직원</p>
        {b.staff.map((x) => <BenefitRow key={x.label} {...x} />)}
      </div>
      <div className="mt-2 rounded-xl bg-sunken px-3 py-1.5">
        <p className="pt-1 text-[12px] font-bold text-ink-2">임직원 동행자</p>
        {b.companion.map((x) => <BenefitRow key={x.label} {...x} />)}
      </div>
      <ul className="mt-3 space-y-1 text-[12.5px] text-ink-2">
        {b.rules.map((r) => <li key={r} className="flex gap-1.5"><span className="text-ink-3">※</span>{r}</li>)}
      </ul>
      <div className="mt-3 border-t border-line pt-3">
        <p className="text-[13px] font-bold">{b.seat[0]}</p>
        <ul className="mt-1 space-y-0.5 text-[12.5px] text-ink-2">{b.seat.slice(1).map((r) => <li key={r}>· {r}</li>)}</ul>
      </div>
      {extra.length > 0 && <ul className="mt-3 space-y-0.5 border-t border-line pt-3 text-[12.5px] text-ink-2">{extra.map((l, i) => <li key={i}>· {l}</li>)}</ul>}
    </Card>
  );
}

/* ───────────── 점장·관리자: 예약 명단 ───────────── */

type Range = 'today' | 'tomorrow' | 'week' | 'all';
type Who = (id: string) => { id: string; name: string; title: string } | undefined;

function ReservationLine({ r, who, actions }: { r: CafeReservation; who: Who; actions: React.ReactNode }) {
  const p = who(r.memberId);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-[14px]">
      <span className="w-[150px] shrink-0 font-bold">{shortDay(r.date)} {r.start}~{endOf(r.start, r.minutes)}</span>
      {r.blocked ? <span className="min-w-0 flex-1"><Badge><Lock size={11} />매장 사용</Badge> <span className="text-ink-2">{r.memo}</span></span> : (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {p && <Avatar id={p.id} name={p.name} size={24} />}
          <span className="min-w-0"><b>{p?.name ?? '직원'}</b> <span className="text-ink-3">{p?.title}</span> · <Users size={13} className="inline" /> {r.party}명{r.memo && <span className="text-ink-2"> · {r.memo}</span>}</span>
        </span>
      )}
      <span className="flex gap-1.5">{actions}</span>
    </li>
  );
}

function ManagerBoard({ all, s, who, onChanged, onCancel, onSettings }: {
  all: CafeReservation[]; s: CafeSettings; who: Who; onChanged(): Promise<void>; onCancel(r: CafeReservation): void; onSettings(): void;
}) {
  const { toast } = useStore();
  const today = todayIso();
  const [range, setRange] = useState<Range>('week');
  const end = range === 'today' ? today : range === 'tomorrow' ? shiftDay(today, 1) : range === 'week' ? shiftDay(today, 6) : '9999-12-31';
  const start = range === 'tomorrow' ? shiftDay(today, 1) : today;
  const pending = all.filter((r) => r.status === 'requested');
  const rows = all.filter((r) => r.status === 'confirmed' && r.date >= start && r.date <= end);
  const confirm = async (r: CafeReservation) => {
    try { await api.cafe.confirm(r.id); await onChanged(); toast(api.mode === 'demo' ? '확인했습니다. (실제 사이트에서는 직원에게 예약 완료 알림이 갑니다)' : '확인했습니다. 예약한 분께 예약 완료 알림을 보냈습니다.'); }
    catch (e) { toast(e instanceof Error ? e.message : '확인하지 못했습니다.', 'error'); }
  };
  return (
    <Card className="mt-4 p-4 sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-[16px] font-bold">예약 명단</h2>
        <span className="flex-1" />
        <Button size="sm" onClick={onSettings}><Settings2 size={14} />예약 설정</Button>
      </div>
      {!s.managerIds.length && <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">아직 카페 담당(점장)이 지정되지 않았습니다. [예약 설정]에서 지정하면 예약 알림이 점장님께도 갑니다.</p>}

      <h3 className="mb-1 mt-2 flex items-center gap-2 text-[14px] font-bold">확인 대기 {pending.length > 0 && <span className="rounded-full bg-warn px-1.5 text-[11.5px] text-white">{pending.length}</span>}</h3>
      {!pending.length ? <p className="py-2 text-[13px] text-ink-3">확인할 신청이 없습니다.</p> : (
        <ul className="divide-y divide-line">
          {pending.map((r) => <ReservationLine key={r.id} r={r} who={who} actions={<>
            <Button size="sm" tone="ghost" onClick={() => onCancel(r)}><X size={14} />거절</Button>
            <Button size="sm" tone="primary" onClick={() => void confirm(r)}><Check size={14} />확인</Button>
          </>} />)}
        </ul>
      )}

      <div className="mb-1 mt-5 flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-bold">확정된 예약</h3>
        <span className="flex-1" />
        <Segmented<Range> value={range} onChange={setRange} options={[{ id: 'today', label: '오늘' }, { id: 'tomorrow', label: '내일' }, { id: 'week', label: '7일' }, { id: 'all', label: '전체' }]} />
      </div>
      {!rows.length ? <p className="py-4 text-center text-[13px] text-ink-3">이 기간에 확정된 예약이 없습니다.</p> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => <ReservationLine key={r.id} r={r} who={who} actions={<Button size="sm" tone="ghost" onClick={() => onCancel(r)}><X size={14} />{r.blocked ? '막기 풀기' : '취소'}</Button>} />)}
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
  const toggleDur = (m: number) => setD({ ...d, durations: d.durations.includes(m) ? d.durations.filter((x) => x !== m) : [...d.durations, m].sort((a, b) => a - b) });
  return (
    <Modal open onClose={onClose} title="예약 설정" width={560} footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" disabled={busy || !d.durations.length} onClick={() => void save()}>저장</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="예약 시작"><Input type="time" step={1800} value={d.open} onChange={(e) => setD({ ...d, open: e.target.value })} /></Field>
          <Field label="매장 마감"><Input type="time" step={1800} value={d.close} onChange={(e) => setD({ ...d, close: e.target.value })} /></Field>
          <Field label="며칠 뒤까지"><Input type="number" min={1} max={90} value={d.daysAhead} onChange={(e) => setD({ ...d, daysAhead: Number(e.target.value) || 30 })} /></Field>
        </div>
        <Field label="고를 수 있는 이용 시간">
          <div className="flex flex-wrap gap-1.5">
            {[30, 60, 90, 120, 150, 180].map((m) => (
              <button key={m} type="button" onClick={() => toggleDur(m)}
                className={cx('h-9 rounded-lg border px-3 text-[13px] font-semibold', d.durations.includes(m) ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface')}>{durationLabel(m)}</button>
            ))}
          </div>
        </Field>
        <Field label="쉬는 날 (예약 안 받는 날)" hint="일요일과 1/1·3/1·5/5·6/6·8/15·10/3·10/9·12/25는 자동으로 막힙니다. 설·추석·부처님오신날·대체공휴일은 여기 넣어 주세요.">
          <div className="flex gap-2">
            <Input type="date" value={off} min={todayIso()} onChange={(e) => setOff(e.target.value)} />
            <Button disabled={!off} onClick={() => { setD({ ...d, closedDates: [...new Set([...d.closedDates, off])].sort() }); setOff(''); }}>추가</Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {d.closedDates.filter((x) => x >= todayIso()).map((x) => (
              <span key={x} className="inline-flex items-center gap-1 rounded-full bg-sunken px-2.5 py-1 text-[12.5px]">{shortDay(x)}
                <button type="button" aria-label="빼기" onClick={() => setD({ ...d, closedDates: d.closedDates.filter((y) => y !== x) })}><X size={12} /></button></span>
            ))}
          </div>
        </Field>
        <Field label="추가 안내 (선택, 한 줄에 하나)" hint="혜택 안내 아래에 덧붙여 보입니다.">
          <textarea rows={3} value={d.notice} onChange={(e) => setD({ ...d, notice: e.target.value })}
            className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-[14px] leading-[1.6] focus:border-brand focus:outline-none" />
        </Field>
        <Field label="카페 담당 (예약 알림 받고 확인하는 사람)" hint={me?.isAdmin ? '점장님 계정을 고르세요. 관리자는 담당이 아니어도 알림을 받고 명단을 봅니다.' : '담당 지정은 관리자가 합니다.'}>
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
