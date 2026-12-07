import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Download, FileText, FolderOpen, Image as ImageIcon, List, Megaphone, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/client';
import { visibleSites } from '../../lib/derive';
import { pdfThumb, renderPdfPages } from '../../lib/pdfPages';
import { AUTO_DOC_CATEGORIES, MINUTES, SAFETY, SAFETY_SUBS, docLabel, guessSafetySub, type ChatRoom, type SiteDoc, type TalkSnapshot } from '../../lib/talkTypes';
import { dayLabel, dowOf, shiftDay, todayIso } from '../../lib/week';
import { useStore } from '../../state/store';
import { Badge, Button, Card, cx, Empty, Field, IconButton, Input, Modal, Select, Spinner } from '../../components/ui';
import { refreshTalk, useTalk } from './useTalk';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const kstDay = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
/** 매일 쓰는 자료: 달력으로 먼저 보여 준다 */
const DAILY_LOG = '공사일보';

/** 검색어: 제목·메모·파일 이름은 바로, 본문(PDF 글자)은 서버에서 찾는다. 검색어가 없으면 null */
function useDocSearch(q: string): ((d: SiteDoc) => boolean) | null {
  const [hits, setHits] = useState<Set<string>>(new Set());
  const t = q.trim();
  useEffect(() => {
    if (!t) { setHits(new Set()); return; }
    const timer = setTimeout(() => { api.talk.docs.search(t).then((ids) => setHits(new Set(ids))).catch(() => undefined); }, 350);
    return () => clearTimeout(timer);
  }, [t]);
  if (!t) return null;
  return (d) => `${d.title} ${d.note} ${d.fileName}`.includes(t) || hits.has(d.id);
}

const addMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** 공사일보 달력: 날짜마다 올라온 일보. 하루에 하나면 바로 열고, 여러 개면 고른다 */
function DocCalendar({ docs, siteNames, onOpen }: { docs: SiteDoc[]; siteNames?: Map<string, string>; onOpen(d: SiteDoc): void }) {
  const today = todayIso();
  const [month, setMonth] = useState(() => (docs.map((d) => d.docDate).sort().pop() ?? today).slice(0, 7));
  const [pick, setPick] = useState<string | null>(null);
  const byDay = new Map<string, SiteDoc[]>();
  docs.forEach((d) => byDay.set(d.docDate, [...(byDay.get(d.docDate) ?? []), d]));
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const inMonth = [...byDay.keys()].filter((k) => k.startsWith(month)).length;
  const picked = pick ? byDay.get(pick) ?? [] : [];
  return (
    <div>
      <div className="mb-2 flex items-center gap-1">
        <button onClick={() => setMonth(addMonth(month, -1))} className="rounded-lg p-1.5 text-ink-2 hover:bg-sunken" aria-label="지난달"><ChevronLeft size={18} /></button>
        <p className="min-w-[96px] text-center text-[15px] font-bold tabular">{y}년 {m}월</p>
        <button onClick={() => setMonth(addMonth(month, 1))} className="rounded-lg p-1.5 text-ink-2 hover:bg-sunken" aria-label="다음 달"><ChevronRight size={18} /></button>
        {month !== today.slice(0, 7) && <button onClick={() => setMonth(today.slice(0, 7))} className="ml-1 rounded-full bg-sunken px-2.5 py-0.5 text-[12px] font-semibold text-ink-2">이번 달</button>}
        <span className="ml-auto text-[12.5px] text-ink-3">이번 달 {inMonth}일 올라옴</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {DOW.map((d, i) => <p key={d} className={cx('py-1 text-[12px] font-semibold', i === 0 ? 'text-danger' : i === 6 ? 'text-brand-ink' : 'text-ink-3')}>{d}</p>)}
        {cells.map((iso, i) => {
          if (!iso) return <div key={`e${i}`} />;
          const list = byDay.get(iso) ?? [];
          const dow = (first + Number(iso.slice(8)) - 1) % 7;
          return (
            <button key={iso} disabled={!list.length} onClick={() => (list.length === 1 ? onOpen(list[0]) : setPick(iso))}
              className={cx('flex min-h-[56px] flex-col items-center justify-start rounded-lg border px-0.5 py-1 sm:min-h-[64px]',
                list.length ? 'border-brand/40 bg-brand-soft hover:border-brand' : 'border-transparent',
                iso === today && 'ring-2 ring-brand/50')}>
              <span className={cx('text-[13px] font-semibold tabular', dow === 0 ? 'text-danger' : list.length ? 'text-ink' : 'text-ink-3')}>{Number(iso.slice(8))}</span>
              {list.length > 0 && (
                <span className="mt-0.5 flex items-center gap-0.5 text-[11px] font-bold text-brand-ink">
                  <FileText size={11} />{siteNames ? `${new Set(list.map((d) => d.siteId)).size}곳` : list.length > 1 ? list.length : ''}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {pick && (
        <Modal open onClose={() => setPick(null)} title={`${dayLabel(pick)} 공사일보`} width={440}>
          <ul className="divide-y divide-line">
            {picked.map((d) => (
              <li key={d.id}>
                <button onClick={() => { setPick(null); onOpen(d); }} className="flex w-full items-center gap-2 py-2.5 text-left hover:bg-sunken/60">
                  <FileText size={16} className="shrink-0 text-ink-3" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{siteNames?.get(d.siteId) ? `${siteNames.get(d.siteId)} · ` : ''}{d.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}

function ViewToggle({ value, onChange }: { value: 'cal' | 'list'; onChange(v: 'cal' | 'list'): void }) {
  return (
    <div className="flex rounded-lg bg-sunken p-0.5">
      {([['cal', '달력', CalendarDays], ['list', '목록', List]] as const).map(([id, label, Icon]) => (
        <button key={id} onClick={() => onChange(id)} className={cx('flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px] font-semibold', value === id ? 'bg-surface text-ink shadow-card' : 'text-ink-3')}>
          <Icon size={14} />{label}
        </button>
      ))}
    </div>
  );
}

/** 가장 최근 정기회의 날 (오늘 포함) */
export function lastMeetingDate(dow: number, today = todayIso()): string {
  return shiftDay(today, -((dowOf(today) - dow + 7) % 7));
}

/** 정기회의 다음 날부터 그 회의 회의록이 없으면 '미등록' (그 회의 날짜를 돌려준다) */
export function minutesMissing(room: ChatRoom, docs: SiteDoc[], today = todayIso()): string | null {
  if (room.meetingDow == null || !room.siteId) return null;
  const last = lastMeetingDate(room.meetingDow, today);
  if (last === today) return null;
  return docs.some((d) => d.siteId === room.siteId && d.category === MINUTES && d.docDate >= last) ? null : last;
}

/** 자료실 종류: 관리자 설정 + 자동 분류 종류 + 실제 자료에 있는 종류 ('기타'는 맨 뒤) */
export function useCategories(data?: TalkSnapshot | null) {
  const base = data?.settings.docCategories ?? [MINUTES, '공사일보', '주간공정표', '월간공정표', '기타'];
  const all = [...new Set([...AUTO_DOC_CATEGORIES.filter((c) => c === '현장사진'), ...base, ...AUTO_DOC_CATEGORIES, ...(data?.docs ?? []).map((d) => d.category)])];
  return [...all.filter((c) => c !== '기타'), ...(all.includes('기타') ? ['기타'] : [])];
}

/** 안전 세부 목록 고르기: 기본 목록 + 이미 쓰인 세부 목록 + 직접 입력 */
export function SafetySubPicker({ value, onChange, existing = [] }: { value: string; onChange(v: string): void; existing?: string[] }) {
  const opts = [...new Set([...SAFETY_SUBS.filter((x) => x !== '기타 안전'), ...existing.filter(Boolean), '기타 안전'])];
  const [typing, setTyping] = useState(!!value && !opts.includes(value));
  return typing ? (
    <span className="flex gap-1.5">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="세부 목록 직접 입력 (예: 가설구조물 점검)" maxLength={30} className="!h-9" autoFocus />
      <Button size="sm" onClick={() => { setTyping(false); onChange(opts.includes(value) ? value : '기타 안전'); }}>목록에서</Button>
    </span>
  ) : (
    <Select value={opts.includes(value) ? value : '기타 안전'} onChange={(e) => { if (e.target.value === '__type') { setTyping(true); onChange(''); } else onChange(e.target.value); }} className="!h-9">
      {opts.map((c) => <option key={c} value={c}>{c}</option>)}
      <option value="__type">직접 입력…</option>
    </Select>
  );
}

/** 자료 고치기: 채팅 메시지에 붙은 파일(또는 자료 하나)의 제목·분류(안전이면 세부 목록)를 바꾼다 */
export function MoveDocsModal({ messageId, doc, onClose }: { messageId?: string; doc?: SiteDoc; onClose(): void }) {
  const { toast } = useStore();
  const { data } = useTalk();
  const cats = useCategories(data);
  const subs = [...new Set((data?.docs ?? []).map((d) => d.subcategory ?? '').filter(Boolean))];
  const [docs, setDocs] = useState<SiteDoc[] | null>(doc ? [doc] : null);
  const [edit, setEdit] = useState<Record<string, { category: string; sub: string; title: string }>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (messageId) api.talk.docs.forMessage(messageId).then(setDocs).catch(() => setDocs([])); }, [messageId]);
  const cur = (d: SiteDoc) => edit[d.id] ?? { category: d.category, sub: d.subcategory ?? '', title: d.title };
  const set = (d: SiteDoc, x: Partial<{ category: string; sub: string; title: string }>) => setEdit((e) => ({ ...e, [d.id]: { ...cur(d), ...x } }));
  const changed = (docs ?? []).filter((d) => { const c = cur(d); return c.category !== d.category || (c.category === SAFETY && c.sub !== (d.subcategory ?? '')) || c.title.trim() !== d.title; });
  const save = async () => {
    setBusy(true);
    try {
      for (const d of changed) {
        const c = cur(d);
        if (c.category === SAFETY && !c.sub.trim()) throw new Error('안전 세부 목록을 입력해 주세요.');
        await api.talk.docs.update(d.id, { category: c.category, sub: c.category === SAFETY ? c.sub.trim() : null, title: c.title.trim() || d.title });
      }
      await refreshTalk();
      toast(`${changed.length}개 자료를 고쳤습니다`);
      onClose();
    } catch (e) { toast(e instanceof Error ? e.message : '고치지 못했습니다.', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="자료 고치기 (제목·분류)" width={520}
      footer={<><Button onClick={onClose}>닫기</Button><Button tone="primary" disabled={busy || !changed.length} onClick={() => void save()}>{busy && <Spinner />}저장</Button></>}>
      <p className="mb-3 text-[13px] text-ink-3">현장방에 올린 파일은 자동으로 종류가 나뉘어 자료실에 들어갑니다. 잘못 들어간 것은 분류를 옮기고, 제목은 알아보기 쉽게 고치세요.</p>
      {!docs ? <div className="flex justify-center py-6"><Spinner /></div> : !docs.length ? <p className="py-4 text-center text-[13px] text-ink-3">자료실에 들어간 파일이 없습니다.</p> : (
        <ul className="space-y-2.5">
          {docs.map((d) => {
            const c = cur(d);
            return (
              <li key={d.id} className="rounded-xl border border-line p-3">
                <p className="mb-2 flex items-center gap-2 text-[12.5px] text-ink-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sunken text-ink-2">{d.fileType === 'image' ? <ImageIcon size={13} /> : <FileText size={13} />}</span>
                  <span className="truncate">{d.fileName}</span>
                </p>
                <div className="grid gap-2">
                  <Input value={c.title} onChange={(e) => set(d, { title: e.target.value })} aria-label={`${d.fileName} 제목`} maxLength={120} className="!h-9" placeholder="제목" />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Select value={c.category} onChange={(e) => set(d, { category: e.target.value, sub: e.target.value === SAFETY ? (c.sub || guessSafetySub(`${c.title} ${d.fileName}`)) : '' })} aria-label={`${d.fileName} 분류`} className="!h-9">
                      {[...new Set([d.category, ...cats])].map((x) => <option key={x} value={x}>{x}</option>)}
                    </Select>
                    {c.category === SAFETY && <SafetySubPicker value={c.sub} onChange={(v) => set(d, { sub: v })} existing={subs} />}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

/** 안전 세부 목록 칩: '안전'을 고르면 그 안의 목록이 나온다 */
export function SafetySubChips({ docs, value, onChange }: { docs: { subcategory?: string | null }[]; value: string; onChange(v: string): void }) {
  const subs = [...new Set([...SAFETY_SUBS, ...docs.map((d) => d.subcategory ?? '').filter(Boolean)])].filter((x) => docs.some((d) => (d.subcategory ?? '기타 안전') === x));
  if (!subs.length) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl bg-sunken/60 px-2 py-1.5">
      <span className="mr-1 text-[12px] font-bold text-ink-3">안전 ›</span>
      {['전체', ...subs].map((x) => {
        const n = x === '전체' ? docs.length : docs.filter((d) => (d.subcategory ?? '기타 안전') === x).length;
        return <button key={x} onClick={() => onChange(x)} className={cx('rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold', value === x ? 'bg-brand text-on-brand' : 'bg-surface text-ink-2 hover:text-ink')}>{x} <span className="opacity-70">{n}</span></button>;
      })}
    </div>
  );
}

/* ───────────── 현장방 [자료] 칸 ───────────── */

export function DocsTab({ room, docs, data }: { room: ChatRoom; docs: SiteDoc[]; data: TalkSnapshot }) {
  const { toast } = useStore();
  const cats = useCategories(data);
  const [cat, setCat] = useState<string>('전체');
  const [safetySub, setSafetySub] = useState('전체');
  const [upload, setUpload] = useState(false);
  const [view, setView] = useState<SiteDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<'cal' | 'list'>('cal');
  const match = useDocSearch(q);
  const missing = minutesMissing(room, docs);
  const list = docs.filter((d) => (cat === '전체' || d.category === cat) && (cat !== SAFETY || safetySub === '전체' || (d.subcategory ?? '기타 안전') === safetySub) && (!match || match(d)));
  const calendar = cat === DAILY_LOG && !match && mode === 'cal';
  const request = async () => {
    setBusy(true);
    try { await api.talk.docs.requestMinutes(room.siteId!); await refreshTalk(); toast('현장방에 회의록 요청을 남기고 알림을 보냈습니다.'); } catch (e) { toast(e instanceof Error ? e.message : '요청하지 못했습니다.', 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="h-full overflow-y-auto px-3 py-3 scrollbar-thin sm:px-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {['전체', ...cats].map((c) => {
            const n = c === '전체' ? docs.length : docs.filter((d) => d.category === c).length;
            return <button key={c} onClick={() => setCat(c)} className={cx('rounded-full px-2.5 py-1 text-[12.5px] font-semibold', cat === c ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{c}{n > 0 && <span className="ml-1 opacity-70">{n}</span>}</button>;
          })}
        </div>
        <Button size="sm" tone="primary" className="ml-auto" onClick={() => setUpload(true)}><Upload size={15} />자료 올리기</Button>
      </div>
      <div className="mb-3 flex items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-[320px]">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="자료 검색 (제목·내용)" className="!h-9 pl-8" />
        </div>
        {cat === DAILY_LOG && !match && <ViewToggle value={mode} onChange={setMode} />}
      </div>
      {cat === SAFETY && <SafetySubChips docs={docs.filter((d) => d.category === SAFETY)} value={safetySub} onChange={setSafetySub} />}
      <p className="mb-3 text-[12.5px] text-ink-3">{room.meetingDow != null ? <>정기회의 <b className="text-ink-2">매주 {DOW[room.meetingDow]}요일</b> · </> : null}현장 채팅방에 올린 사진·파일은 자동으로 종류를 나눠 여기에 모입니다. 잘못 분류된 것은 자료를 열어 [분류 옮기기].</p>
      {missing && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5">
          <AlertTriangle size={16} className="shrink-0 text-warn" />
          <p className="min-w-0 flex-1 text-[13px] font-semibold">{dayLabel(missing)} 정기회의 회의록이 아직 없습니다.</p>
          <Button size="sm" disabled={busy} onClick={() => void request()}>{busy ? <Spinner /> : <Megaphone size={14} />}회의록 요청</Button>
        </div>
      )}
      {calendar ? <DocCalendar docs={list} onOpen={setView} /> : (
        <>
          {!list.length && <Empty title={match ? '찾는 말이 들어간 자료가 없습니다' : '올라온 자료가 없습니다'}>{match ? 'PDF 안의 글자까지 찾습니다. 다른 말로 찾아보세요.' : 'PDF·사진을 올리면 휴대폰에서도 그림으로 바로 보입니다.'}</Empty>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((d) => <DocCard key={d.id} d={d} onOpen={() => setView(d)} />)}
          </div>
        </>
      )}
      {upload && <UploadModal siteId={room.siteId!} cats={cats} defaultCat={cat === '전체' ? cats[0] : cat}
        defaultDate={(c) => (c === MINUTES && room.meetingDow != null ? lastMeetingDate(room.meetingDow) : todayIso())} onClose={() => setUpload(false)} />}
      {view && <DocViewer d={view} onClose={() => setView(null)} />}
    </div>
  );
}

function DocCard({ d, onOpen, siteName }: { d: SiteDoc; onOpen(): void; siteName?: string }) {
  const { snap } = useStore();
  const [thumb, setThumb] = useState<string | null>(d.fileType === 'image' ? d.url : null);
  useEffect(() => {
    if (d.fileType !== 'pdf') return;
    let alive = true;
    pdfThumb(d.url).then((t) => { if (alive) setThumb(t); }).catch(() => undefined);
    return () => { alive = false; };
  }, [d.url, d.fileType]);
  const who = snap?.members.find((x) => x.id === d.uploadedBy);
  return (
    <Card className="overflow-hidden" onClick={onOpen}>
      <div className="flex h-36 items-start justify-center overflow-hidden bg-sunken">
        {thumb ? <img src={thumb} alt="" className="w-full object-cover object-top" /> : <div className="flex h-full items-center"><FileText size={28} className="text-ink-3" /></div>}
      </div>
      <div className="p-3">
        <p className="flex items-center gap-1.5"><Badge tone={d.category === MINUTES ? 'brand' : d.category === SAFETY ? 'warn' : 'neutral'}>{docLabel(d.category, d.subcategory)}</Badge><span className="truncate text-[14px] font-bold">{d.title}</span></p>
        <p className="mt-1 truncate text-[12.5px] text-ink-3">{siteName ? `${siteName} · ` : ''}{dayLabel(d.docDate)} · {who?.name ?? ''}</p>
        {d.note && <p className="mt-1 line-clamp-1 text-[12.5px] text-ink-2">{d.note}</p>}
      </div>
    </Card>
  );
}

export function UploadModal({ siteId, cats, defaultCat, defaultDate, onClose, sites }: {
  siteId: string | null; cats: string[]; defaultCat: string; defaultDate(c: string): string; onClose(): void; sites?: { id: string; name: string }[];
}) {
  const { toast } = useStore();
  const [site, setSite] = useState(siteId ?? sites?.[0]?.id ?? '');
  const [cat, setCat] = useState(defaultCat);
  const [date, setDate] = useState(defaultDate(defaultCat));
  const [title, setTitle] = useState('');
  const [sub, setSub] = useState('위험성평가');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { data: talkData } = useTalk();
  const subs = [...new Set((talkData?.docs ?? []).map((d) => d.subcategory ?? '').filter(Boolean))];
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const save = async () => {
    if (!file || !site) return;
    if (cat === SAFETY && !sub.trim()) { toast('안전 세부 목록을 입력해 주세요.', 'error'); return; }
    setBusy(true);
    try {
      await api.talk.docs.upload({ siteId: site, category: cat, sub: cat === SAFETY ? sub.trim() : null, docDate: date, title: title || (cat === MINUTES ? '주간 공정회의 (감리단·협력업체)' : cat === SAFETY ? sub.trim() : cat), note, file });
      await refreshTalk();
      toast(`${docLabel(cat, cat === SAFETY ? sub.trim() : null)} 자료를 올렸습니다.`);
      onClose();
    } catch (e) { toast(e instanceof Error ? e.message : '올리지 못했습니다.', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="자료 올리기" width={480}
      footer={<><Button onClick={onClose}>취소</Button><Button tone="primary" disabled={busy || !file || !site} onClick={() => void save()}>{busy && <Spinner />}올리기</Button></>}>
      <div className="space-y-3">
        {sites && (
          <Field label="현장"><Select value={site} onChange={(e) => setSite(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        )}
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-ink-2">종류</p>
          <div className="flex flex-wrap gap-1.5">
            {cats.map((c) => (
              <button key={c} onClick={() => { setCat(c); setDate(defaultDate(c)); }} className={cx('rounded-full border px-3 py-1 text-[13px] font-semibold', cat === c ? 'border-brand bg-brand text-on-brand' : 'border-line-strong text-ink-2 hover:border-brand')}>{c}</button>
            ))}
          </div>
        </div>
        {cat === SAFETY && (
          <Field label="안전 세부 목록"><SafetySubPicker value={sub} onChange={setSub} existing={subs} /></Field>
        )}
        <button onClick={() => input.current?.click()} className={cx('flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-5 text-center', file ? 'border-brand bg-brand-soft/50' : 'border-line-strong hover:border-brand')}>
          <Upload size={22} className="text-brand" />
          <span className="text-[14px] font-bold">{file ? file.name : 'PDF·사진·엑셀 고르기'}</span>
          <span className="text-[12px] text-ink-3">PDF는 쪽마다 그림으로 보여 주고, 글자는 대표님 AI 검색에 쓰입니다.</span>
        </button>
        <input ref={input} type="file" hidden accept="application/pdf,image/*,.xlsx,.xls,.hwp,.hwpx,.docx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        <Field label={cat === MINUTES ? '회의한 날' : '자료 날짜'}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={cat === SAFETY ? '제목 (직접 입력)' : '제목 (비우면 종류 이름)'}><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120}
          placeholder={cat === MINUTES ? '주간 공정회의 (감리단·협력업체)' : cat === SAFETY ? '예: 12월 2주 위험성평가 (3층 골조)' : cat} /></Field>
        <Field label="한 줄 메모 (선택)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 감리 지적 3건, 타설 일정 확정" /></Field>
      </div>
    </Modal>
  );
}

/* ───────────── 자료실 (전체 목록) ───────────── */

type Period = '30' | '90' | '365' | '0';

export function DocsLibrary({ data }: { data: TalkSnapshot }) {
  const { snap, me } = useStore();
  const cats = useCategories(data);
  const [site, setSite] = useState('');
  const [cat, setCat] = useState('전체');
  const [safetySub, setSafetySub] = useState('전체');
  const [period, setPeriod] = useState<Period>('90');
  const [q, setQ] = useState('');
  const [view, setView] = useState<SiteDoc | null>(null);
  const [upload, setUpload] = useState(false);
  const [mode, setMode] = useState<'cal' | 'list'>('cal');
  const match = useDocSearch(q);
  const allSites = useMemo(() => (snap ? visibleSites(snap) : []), [snap]);
  const sites = allSites.filter((s) => data.docs.some((d) => d.siteId === s.id) || data.rooms.some((r) => r.room.siteId === s.id));
  const names = new Map(allSites.map((s) => [s.id, s.name]));
  const from = period === '0' ? '' : shiftDay(todayIso(), -Number(period));
  const list = data.docs.filter((d) => (!site || d.siteId === site) && (cat === '전체' || d.category === cat) && (!from || d.docDate >= from)
    && (cat !== SAFETY || safetySub === '전체' || (d.subcategory ?? '기타 안전') === safetySub) && (!match || match(d)));
  // 공사일보는 달력으로 (달을 넘겨 보므로 기간 필터는 쓰지 않는다)
  const calendar = cat === DAILY_LOG && !match && mode === 'cal';
  const calDocs = data.docs.filter((d) => d.category === DAILY_LOG && (!site || d.siteId === site));
  // 회의록 미등록 현장 (정기회의 요일이 정해진 현장방)
  const missing = data.rooms.map((r) => r.room).filter((r) => r.kind === 'site').map((r) => ({ r, day: minutesMissing(r, data.docs) })).filter((x) => x.day);
  const uploadable = allSites.filter((s) => me.isCeo || me.isAdmin || data.rooms.some((r) => r.room.siteId === s.id));

  return (
    <div className="mx-auto max-w-[1200px]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={site} onChange={(e) => setSite(e.target.value)} className="!h-9 !w-auto text-[13px]">
          <option value="">모든 현장</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="!h-9 !w-auto text-[13px]">
          <option value="30">최근 1개월</option><option value="90">최근 3개월</option><option value="365">최근 1년</option><option value="0">전체 기간</option>
        </Select>
        <div className="relative min-w-[180px] flex-1 sm:max-w-[280px]">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색 (제목·메모·PDF 내용)" className="!h-9 pl-8" />
        </div>
        {uploadable.length > 0 && <Button size="sm" tone="primary" className="ml-auto" onClick={() => setUpload(true)}><Upload size={15} />자료 올리기</Button>}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1">
        {['전체', ...cats].map((c) => (
          <button key={c} onClick={() => setCat(c)} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', cat === c ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>{c}</button>
        ))}
        {cat === DAILY_LOG && !match && <span className="ml-auto"><ViewToggle value={mode} onChange={setMode} /></span>}
      </div>
      {cat === SAFETY && <SafetySubChips docs={data.docs.filter((d) => d.category === SAFETY && (!site || d.siteId === site))} value={safetySub} onChange={setSafetySub} />}
      {missing.length > 0 && (
        <div className="mb-4 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-[13.5px] font-bold"><AlertTriangle size={15} className="text-warn" />회의록 미등록 {missing.length}곳</p>
          <div className="flex flex-wrap gap-1.5">
            {missing.map(({ r, day }) => <span key={r.id} className="rounded-full bg-surface px-2.5 py-0.5 text-[12.5px] font-semibold">{r.name} · {dayLabel(day!)}</span>)}
          </div>
        </div>
      )}
      {calendar ? <Card className="p-4"><DocCalendar docs={calDocs} siteNames={site ? undefined : names} onOpen={setView} /></Card> : !list.length ? <Empty title="조건에 맞는 자료가 없습니다" icon={<FolderOpen size={22} />} /> : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {list.map((d) => {
              const who = snap?.members.find((x) => x.id === d.uploadedBy);
              return (
                <li key={d.id}>
                  <button onClick={() => setView(d)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken/60">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sunken text-ink-2">{d.fileType === 'image' ? <ImageIcon size={17} /> : <FileText size={17} />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5"><Badge tone={d.category === MINUTES ? 'brand' : d.category === SAFETY ? 'warn' : 'neutral'}>{docLabel(d.category, d.subcategory)}</Badge><span className="truncate text-[14px] font-bold">{d.title}</span></span>
                      <span className="mt-0.5 block truncate text-[12.5px] text-ink-3">{names.get(d.siteId) ?? '현장'} · {dayLabel(d.docDate)} · {who?.name ?? ''}{d.note ? ` · ${d.note}` : ''}</span>
                    </span>
                    <span className="hidden shrink-0 text-[12px] text-ink-3 sm:block">{d.fileName}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <p className="mt-3 text-[12px] text-ink-3">{me.isCeo || me.isAdmin || me.isExecutive ? '모든 현장의 자료가 보입니다.' : '내가 들어가 있는 현장방의 자료만 보입니다.'} 파일은 회사 서버 저장 공간에 현장·종류별로 보관됩니다.</p>
      {view && <DocViewer d={view} onClose={() => setView(null)} />}
      {upload && <UploadModal siteId={null} sites={uploadable} cats={cats} defaultCat={cat === '전체' ? cats[0] : cat} defaultDate={() => todayIso()} onClose={() => setUpload(false)} />}
    </div>
  );
}

/* ───────────── 보기 ───────────── */

/** 자료 보기: PDF는 쪽을 그림으로 차례로 보여 준다 */
export function DocViewer({ d, onClose }: { d: SiteDoc; onClose(): void }) {
  const { me, snap, toast } = useStore();
  const [pages, setPages] = useState<string[]>(d.fileType === 'image' ? [d.url] : []);
  const [total, setTotal] = useState<number | null>(d.fileType === 'pdf' ? null : d.fileType === 'image' ? 1 : 0);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (d.fileType !== 'pdf') return;
    let alive = true;
    const width = Math.min(1600, Math.round(Math.min(window.innerWidth, 900) * (window.devicePixelRatio || 1)));
    renderPdfPages(d.url, width, (i, t, img) => { if (!alive) return; setTotal(t); setPages((p) => { const n = [...p]; n[i] = img; return n; }); })
      .catch(() => alive && setErr('PDF를 그림으로 바꾸지 못했습니다. 원본 내려받기로 열어 보세요.'));
    return () => { alive = false; };
  }, [d.url, d.fileType]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const site = snap?.sites.find((s) => s.id === d.siteId);
  const [moving, setMoving] = useState(false);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-[#111]" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <header className="flex items-center gap-2 px-3 py-2 text-white">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">{docLabel(d.category, d.subcategory)} · {d.title}</p>
          <p className="truncate text-[12px] text-white/70">{site?.name} · {dayLabel(d.docDate)}{total ? ` · ${total}쪽` : ''}</p>
        </div>
        <button onClick={() => setMoving(true)} className="flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25"><FolderOpen size={15} />제목·분류 고치기</button>
        <a href={d.url} target="_blank" rel="noopener noreferrer" className="flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25"><Download size={15} />원본</a>
        {/* 올린 사람은 올린 날 안에만, 그 뒤로는 관리자만 지운다 (지운 기록이 남는다) */}
        {(me.isAdmin || (d.uploadedBy === me.id && kstDay(d.createdAt) === todayIso())) && (
          <IconButton label="지우기" className="!text-white hover:!bg-white/15" onClick={() => {
            if (!confirm(me.isAdmin ? '이 자료를 지울까요? (지운 기록이 남습니다)' : '이 자료를 지울까요? 올린 날 안에만 지울 수 있습니다.')) return;
            void api.talk.docs.remove(d.id).then(() => { onClose(); return refreshTalk(); }).catch((e) => toast(e.message, 'error'));
          }}><Trash2 size={17} /></IconButton>
        )}
        <button onClick={onClose} className="flex h-9 items-center rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25">닫기</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6 sm:px-6">
        <div className="mx-auto max-w-[900px] space-y-3">
          {pages.map((src, i) => src && <img key={i} src={src} alt={`${i + 1}쪽`} className="w-full rounded-md bg-white shadow-lg" />)}
          {d.fileType === 'file' && <p className="py-16 text-center text-[14px] text-white/80">미리 볼 수 없는 파일입니다. [원본]으로 내려받아 여세요.</p>}
          {err && <p className="py-10 text-center text-[14px] text-white/80">{err}</p>}
          {!err && d.fileType === 'pdf' && (total == null || pages.filter(Boolean).length < total) && <div className="flex justify-center py-8"><Spinner className="h-6 w-6 text-white" /></div>}
        </div>
      </div>
      {moving && <MoveDocsModal doc={d} onClose={() => setMoving(false)} />}
    </div>,
    document.body,
  );
}
