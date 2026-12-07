import { ChevronLeft, ChevronRight, Download, ExternalLink, FileSpreadsheet, FileText, FolderOpen, Image as ImageIcon, Lock, Search, Sparkles, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader } from '../components/AppShell';
import { ImageViewer } from '../components/Photos';
import { Badge, Button, Card, cx, Empty, Input, Segmented, Select, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { byId, visibleSites } from '../lib/derive';
import { fileKind, formatBytes } from '../lib/fileTypes';
import { renderPdfPages } from '../lib/pdfPages';
import { ARCHIVE_SOURCES, canSeeArchive, type ArchiveItem, type LibraryAnswer, type TalkSnapshot } from '../lib/talkTypes';
import { dayLabel, todayIso, toIsoDate } from '../lib/week';
import { useStore } from '../state/store';
import { MoveDocsModal, SafetySubChips, UploadModal, useCategories } from './talk/Docs';
import { SAFETY, docLabel } from '../lib/talkTypes';
import { libraryAiOn, useTalk } from './talk/useTalk';

type Mode = 'date' | 'kind' | 'place';
type Format = 'all' | 'pdf' | 'sheet' | 'hwp' | 'photo' | 'etc';
const FORMATS: { id: Format; label: string }[] = [
  { id: 'all', label: '모든 형식' }, { id: 'pdf', label: 'PDF' }, { id: 'sheet', label: '엑셀' }, { id: 'hwp', label: '한글·워드' }, { id: 'photo', label: '사진' }, { id: 'etc', label: '그 밖의 파일' },
];
const formatOf = (x: ArchiveItem): Format => {
  if (x.kind === 'photo') return 'photo';
  const k = fileKind(x.name);
  return k === 'pdf' ? 'pdf' : k === 'sheet' ? 'sheet' : k === 'hwp' || k === 'doc' ? 'hwp' : k === 'image' ? 'photo' : 'etc';
};
const dayOf = (x: ArchiveItem) => toIsoDate(new Date(x.at));
const sourceLabel = (x: ArchiveItem) => ARCHIVE_SOURCES.find((s) => s.id === x.source)?.label ?? '';

/** 현장 서류만 보는 사람(직원)용: 자기가 볼 수 있는 현장 서류를 자료실 형식으로 */
function docsToItems(data: TalkSnapshot): ArchiveItem[] {
  return data.docs.map((d) => ({
    id: d.id, kind: d.fileType === 'image' ? 'photo' : 'file', url: d.url, size: d.size, at: `${d.docDate}T09:00:00`, authorId: d.uploadedBy, source: 'doc',
    name: `${d.title === d.category ? `${d.category}_${d.docDate}` : d.title}${/\.[a-z0-9]+$/i.exec(d.fileName)?.[0] ?? ''}`,
    siteId: d.siteId, roomId: null, roomName: null, messageId: d.messageId, category: d.category, subcategory: d.subcategory ?? null, text: d.text,
  }));
}

/** 자료실: 날짜별·종류별·현장별로 보고, 바로 검색 + AI에게 묻기 */
export function LibraryPage() {
  const { me, snap, toast } = useStore();
  const { data } = useTalk();
  const full = !!data && canSeeArchive(me, data.settings);
  const [items, setItems] = useState<ArchiveItem[] | null>(null);
  const [mode, setMode] = useState<Mode>('date');
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState<{ q: string; busy: boolean; answer?: LibraryAnswer } | null>(null);
  const [open, setOpen] = useState<ArchiveItem | null>(null);
  const [photos, setPhotos] = useState<{ list: ArchiveItem[]; i: number } | null>(null);
  const [upload, setUpload] = useState(false);
  // 직원 화면은 목록에 본문 글자가 없어서 서버 내용 검색을 함께 쓴다
  const [contentHits, setContentHits] = useState<Set<string>>(new Set());
  useEffect(() => {
    const term = q.trim();
    if (full || term.length < 2) { setContentHits(new Set()); return; }
    const t = setTimeout(() => { api.talk.docs.search(term).then((ids) => setContentHits(new Set(ids))).catch(() => undefined); }, 300);
    return () => clearTimeout(t);
  }, [q, full]);
  const cats = useCategories(data);
  const siteNames = useMemo(() => new Map((snap?.sites ?? []).map((s) => [s.id, s.name])), [snap]);
  const members = useMemo(() => byId(snap?.members ?? []), [snap]);

  useEffect(() => {
    if (!data) return;
    if (!full) { setItems(docsToItems(data)); return; }
    let alive = true;
    const load = () => api.talk.archive.list().then((x) => { if (alive) setItems(x); }).catch((e) => { if (alive) { setItems(docsToItems(data)); toast(e instanceof Error ? e.message : '자료를 불러오지 못했습니다.', 'error'); } });
    void load();
    return () => { alive = false; };
    // 자료실은 들어올 때 한 번 읽는다 (새로 올라온 것은 다시 들어오면 보인다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!data, full]);

  if (!data || !items) return <div className="flex justify-center py-20"><Spinner /></div>;
  const placeOf = (x: ArchiveItem) => (x.siteId ? siteNames.get(x.siteId) ?? '현장' : x.roomName ?? '본사');
  const t = q.trim().toLowerCase();
  const hits = t ? items.filter((x) => contentHits.has(x.id) || `${x.name} ${placeOf(x)} ${x.category ?? ''} ${members.get(x.authorId)?.name ?? ''} ${x.text ?? ''}`.toLowerCase().includes(t)) : [];
  const allSites = visibleSites(snap!);
  const uploadable = allSites.filter((s) => me.isCeo || me.isAdmin || data.rooms.some((r) => r.room.siteId === s.id));
  const openItem = (x: ArchiveItem, list?: ArchiveItem[]) => {
    if (x.kind === 'photo') { const ps = (list ?? [x]).filter((p) => p.kind === 'photo'); setPhotos({ list: ps, i: Math.max(0, ps.indexOf(x)) }); }
    else setOpen(x);
  };
  const runAsk = async () => {
    const question = q.trim();
    if (!question) { toast('물어볼 내용을 검색창에 써 주세요.'); return; }
    setAsk({ q: question, busy: true });
    try { setAsk({ q: question, busy: false, answer: await api.talk.library.ask(question) }); } catch (e) { setAsk(null); toast(e instanceof Error ? e.message : 'AI가 답하지 못했습니다.', 'error'); }
  };
  const ctx = { placeOf, members, onOpen: openItem, q: t };

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title="자료실" right={uploadable.length > 0 && <Button tone="primary" onClick={() => setUpload(true)}><Upload size={15} />자료 올리기</Button>}>
        <span className="flex items-center gap-1.5 text-[13px] text-ink-3">
          {full ? <><Lock size={13} />모든 채팅방(1:1 제외)·현장 서류·보고의 사진과 파일 · 대표님·관리자·권한 받은 사람만</> : '내가 들어가 있는 현장방의 서류'}
        </span>
      </PageHeader>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setAsk(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && full && libraryAiOn() && !e.nativeEvent.isComposing) void runAsk(); }}
            placeholder={full && libraryAiOn() ? '파일 이름·내용 검색, 또는 질문 (예: 지난주 가나다교회 회의록 정리해줘)' : '파일 이름·내용 검색'} className="!h-11 !rounded-xl pl-10 text-[14.5px]" />
          {q && <button aria-label="지우기" onClick={() => { setQ(''); setAsk(null); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink"><X size={16} /></button>}
        </div>
        {full && libraryAiOn() && <Button tone="primary" className="!h-11 shrink-0" disabled={ask?.busy} onClick={() => void runAsk()}>{ask?.busy ? <Spinner /> : <Sparkles size={16} />}AI에게 묻기</Button>}
      </div>

      {ask ? <AnswerCard ask={ask} items={items} ctx={ctx} onClose={() => setAsk(null)} />
        : t ? (
          <Card className="overflow-hidden">
            <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold text-ink-2">"{q.trim()}" 검색 결과 {hits.length}건{full && libraryAiOn() && <span className="font-normal text-ink-3"> · 정리가 필요하면 [AI에게 묻기]</span>}</p>
            {hits.length ? <ItemList list={hits} ctx={ctx} /> : <Empty title="찾는 말이 들어간 자료가 없습니다" />}
          </Card>
        ) : (
          <>
            <Segmented<Mode> value={mode} onChange={setMode} className="mb-4" options={[{ id: 'date', label: '날짜별' }, { id: 'kind', label: '종류별' }, { id: 'place', label: '현장별' }]} />
            {!items.length ? <Empty title="아직 올라온 자료가 없습니다" icon={<FolderOpen size={22} />} />
              : mode === 'date' ? <ByDate items={items} ctx={ctx} />
                : mode === 'kind' ? <ByKind items={items} ctx={ctx} />
                  : <ByPlace items={items} ctx={ctx} />}
          </>
        )}

      {open && <FileViewer item={open} place={placeOf(open)} who={members.get(open.authorId)?.name ?? ''} canAi={full && libraryAiOn()} onClose={() => setOpen(null)} />}
      {photos && (
        <ImageViewer urls={photos.list.map((p) => p.url)} index={photos.i} onIndex={(i) => setPhotos({ ...photos, i })} onClose={() => setPhotos(null)}
          meta={<><b>{placeOf(photos.list[photos.i])}</b> · {members.get(photos.list[photos.i].authorId)?.name ?? ''} · {sourceLabel(photos.list[photos.i])} · {dayLabel(dayOf(photos.list[photos.i]))}
            <a className="ml-2 rounded bg-white/15 px-2 py-0.5 font-semibold hover:bg-white/25" href={photos.list[photos.i].url} target="_blank" rel="noopener noreferrer">원본</a></>} />
      )}
      {upload && <UploadModal siteId={null} sites={uploadable} cats={cats} defaultCat={cats[0]} defaultDate={() => todayIso()} onClose={() => setUpload(false)} />}
    </div>
  );
}

interface Ctx { placeOf(x: ArchiveItem): string; members: Map<string, { name: string }>; onOpen(x: ArchiveItem, list?: ArchiveItem[]): void; q: string }

/* ───────────── AI 답 ───────────── */

function AnswerCard({ ask, items, ctx, onClose }: { ask: { q: string; busy: boolean; answer?: LibraryAnswer }; items: ArchiveItem[]; ctx: Ctx; onClose(): void }) {
  const sources = [...new Set(ask.answer?.sourceIds ?? [])].map((id) => items.find((x) => x.id === id || x.path === id)).filter(Boolean) as ArchiveItem[];
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line bg-brand-soft/50 px-4 py-2.5">
        <Sparkles size={16} className="text-brand-ink" />
        <p className="min-w-0 flex-1 truncate text-[13.5px] font-bold">{ask.q}</p>
        <button onClick={onClose} aria-label="닫기" className="text-ink-3 hover:text-ink"><X size={16} /></button>
      </div>
      {ask.busy ? (
        <div className="flex items-center gap-3 px-4 py-8 text-[13.5px] text-ink-3"><Spinner />AI가 관련 자료를 찾아 읽고 있습니다…</div>
      ) : (
        <>
          <p className="whitespace-pre-wrap px-4 py-4 text-[14px] leading-relaxed">{ask.answer?.answer}</p>
          {sources.length > 0 && (
            <>
              <p className="border-t border-line px-4 pb-1 pt-3 text-[12.5px] font-bold text-ink-3">근거 자료 {sources.length}건 · 눌러서 원본 보기</p>
              <ItemList list={sources} ctx={ctx} />
            </>
          )}
        </>
      )}
    </Card>
  );
}

/* ───────────── 목록 ───────────── */

function FileIcon({ x }: { x: ArchiveItem }) {
  const f = formatOf(x);
  if (x.kind === 'photo') return <img src={x.url} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg bg-sunken object-cover" />;
  return (
    <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', f === 'pdf' ? 'bg-danger/10 text-danger' : f === 'sheet' ? 'bg-ok/10 text-ok' : f === 'hwp' ? 'bg-brand-soft text-brand-ink' : 'bg-sunken text-ink-2')}>
      {f === 'sheet' ? <FileSpreadsheet size={18} /> : f === 'photo' ? <ImageIcon size={18} /> : <FileText size={18} />}
    </span>
  );
}

function snippet(text: string | undefined, q: string) {
  if (!text || !q) return '';
  const t = text.replace(/\s+/g, ' ');
  const i = t.toLowerCase().indexOf(q);
  if (i < 0) return '';
  return `${i > 30 ? '…' : ''}${t.slice(Math.max(0, i - 30), i + q.length + 60)}…`;
}

function ItemList({ list, ctx }: { list: ArchiveItem[]; ctx: Ctx }) {
  return (
    <ul className="divide-y divide-line">
      {list.map((x) => {
        const s = snippet(x.text, ctx.q);
        return (
          <li key={x.id}>
            <button onClick={() => ctx.onOpen(x, list)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sunken/60">
              <FileIcon x={x} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  {x.category && <Badge tone={x.category === SAFETY ? 'warn' : 'brand'}>{docLabel(x.category, x.subcategory)}</Badge>}
                  <span className="truncate text-[14px] font-semibold">{x.name}</span>
                </span>
                <span className="mt-0.5 block truncate text-[12.5px] text-ink-3">{ctx.placeOf(x)} · {dayLabel(dayOf(x))} · {ctx.members.get(x.authorId)?.name ?? ''} · {sourceLabel(x)}{x.size ? ` · ${formatBytes(x.size)}` : ''}</span>
                {s && <span className="mt-0.5 block truncate text-[12.5px] text-ink-2">{s}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DayItems({ list, ctx }: { list: ArchiveItem[]; ctx: Ctx }) {
  const ps = list.filter((x) => x.kind === 'photo');
  const fs = list.filter((x) => x.kind !== 'photo');
  return (
    <>
      {fs.length > 0 && <ItemList list={fs} ctx={ctx} />}
      {ps.length > 0 && (
        <div className={cx('px-4 py-3', fs.length > 0 && 'border-t border-line')}>
          <p className="mb-2 text-[12.5px] font-bold text-ink-3">사진 {ps.length}장</p>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
            {ps.map((p) => (
              <button key={p.id} onClick={() => ctx.onOpen(p, ps)} className="aspect-square overflow-hidden rounded-lg bg-sunken" title={ctx.placeOf(p)}>
                <img src={p.url} alt={p.name} loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ───────────── 날짜별: 달력 + 그날 자료 ───────────── */

function ByDate({ items, ctx }: { items: ArchiveItem[]; ctx: Ctx }) {
  const byDay = useMemo(() => {
    const m = new Map<string, ArchiveItem[]>();
    items.forEach((x) => m.set(dayOf(x), [...(m.get(dayOf(x)) ?? []), x]));
    return m;
  }, [items]);
  const latest = [...byDay.keys()].sort().pop() ?? todayIso();
  const [day, setDay] = useState(latest);
  const [month, setMonth] = useState(latest.slice(0, 7));
  const [y, mo] = month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1);
  const days = new Date(y, mo, 0).getDate();
  const cells = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const shift = (n: number) => { const d = new Date(y, mo - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const list = byDay.get(day) ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      <Card className="h-fit p-3">
        <div className="mb-2 flex items-center justify-between">
          <button onClick={() => shift(-1)} aria-label="이전 달" className="rounded-lg p-1.5 hover:bg-sunken"><ChevronLeft size={18} /></button>
          <p className="text-[15px] font-bold">{y}년 {mo}월</p>
          <button onClick={() => shift(1)} aria-label="다음 달" className="rounded-lg p-1.5 hover:bg-sunken"><ChevronRight size={18} /></button>
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-[11.5px] font-semibold text-ink-3">{['일', '월', '화', '수', '목', '금', '토'].map((d) => <span key={d} className="py-1">{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-0.5">
          {cells.map((c, i) => {
            if (!c) return <span key={`e${i}`} />;
            const xs = byDay.get(c) ?? [];
            const f = xs.filter((x) => x.kind !== 'photo').length;
            const p = xs.length - f;
            return (
              <button key={c} onClick={() => setDay(c)} disabled={!xs.length}
                className={cx('flex h-14 flex-col items-center rounded-lg pt-1 text-[13px]', c === day ? 'bg-brand text-on-brand' : xs.length ? 'font-semibold hover:bg-sunken' : 'text-ink-3/60')}>
                {Number(c.slice(8))}
                {f > 0 && <span className={cx('mt-0.5 text-[10px] leading-none', c === day ? 'text-on-brand/90' : 'text-danger')}>서류 {f}</span>}
                {p > 0 && <span className={cx('mt-0.5 text-[10px] leading-none', c === day ? 'text-on-brand/90' : 'text-ok')}>사진 {p}</span>}
              </button>
            );
          })}
        </div>
      </Card>
      <Card className="overflow-hidden">
        <p className="border-b border-line px-4 py-2.5 text-[14px] font-bold">{dayLabel(day)} <span className="font-normal text-ink-3">{list.length}건</span></p>
        {list.length ? <DayItems list={list} ctx={ctx} /> : <Empty title="이 날 올라온 자료가 없습니다" />}
      </Card>
    </div>
  );
}

/* ───────────── 종류별 ───────────── */

function ByKind({ items, ctx }: { items: ArchiveItem[]; ctx: Ctx }) {
  const [cat, setCat] = useState('전체');
  const [sub, setSub] = useState('전체');
  const [fmt, setFmt] = useState<Format>('all');
  const cats = ['전체', ...[...new Set(items.map((x) => x.category).filter(Boolean) as string[])], ...(items.some((x) => !x.category) ? ['분류 없음'] : [])];
  const list = items.filter((x) => (cat === '전체' || (cat === '분류 없음' ? !x.category : x.category === cat)) && (fmt === 'all' || formatOf(x) === fmt)
    && (cat !== SAFETY || sub === '전체' || (x.subcategory ?? '기타 안전') === sub));
  const chip = (on: boolean) => cx('rounded-full px-3 py-1 text-[13px] font-semibold', on ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink');
  return (
    <>
      <p className="mb-1.5 text-[12.5px] font-bold text-ink-3">서류 종류</p>
      <div className="mb-3 flex flex-wrap gap-1">{cats.map((c) => <button key={c} onClick={() => { setCat(c); setSub('전체'); }} className={chip(cat === c)}>{c} <span className="opacity-70">{c === '전체' ? items.length : items.filter((x) => (c === '분류 없음' ? !x.category : x.category === c)).length}</span></button>)}</div>
      {cat === SAFETY && <SafetySubChips docs={items.filter((x) => x.category === SAFETY)} value={sub} onChange={setSub} />}
      <p className="mb-1.5 text-[12.5px] font-bold text-ink-3">파일 형식</p>
      <div className="mb-4 flex flex-wrap gap-1">{FORMATS.map((f) => <button key={f.id} onClick={() => setFmt(f.id)} className={chip(fmt === f.id)}>{f.label}</button>)}</div>
      <Card className="overflow-hidden">
        <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold text-ink-2">{list.length}건 · 최근 것부터</p>
        {list.length ? <DayItems list={list.slice(0, 300)} ctx={ctx} /> : <Empty title="조건에 맞는 자료가 없습니다" />}
      </Card>
    </>
  );
}

/* ───────────── 현장별 ───────────── */

function ByPlace({ items, ctx }: { items: ArchiveItem[]; ctx: Ctx }) {
  const places = useMemo(() => {
    const m = new Map<string, ArchiveItem[]>();
    items.forEach((x) => m.set(ctx.placeOf(x), [...(m.get(ctx.placeOf(x)) ?? []), x]));
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [items, ctx]);
  const [place, setPlace] = useState(places[0]?.[0] ?? '');
  const list = places.find((p) => p[0] === place)?.[1] ?? [];
  const days = [...new Set(list.map(dayOf))].sort().reverse();
  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <Card className="h-fit p-1.5 lg:max-h-[70vh] lg:overflow-y-auto">
        <div className="lg:hidden"><Select value={place} onChange={(e) => setPlace(e.target.value)}>{places.map(([p, xs]) => <option key={p} value={p}>{p} ({xs.length})</option>)}</Select></div>
        <ul className="hidden lg:block">
          {places.map(([p, xs]) => (
            <li key={p}><button onClick={() => setPlace(p)} className={cx('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13.5px]', p === place ? 'bg-brand-soft font-bold text-brand-ink' : 'hover:bg-sunken')}>
              <span className="min-w-0 flex-1 truncate">{p}</span><span className="text-[12px] text-ink-3">{xs.length}</span></button></li>
          ))}
        </ul>
      </Card>
      <div className="space-y-3">
        {days.slice(0, 40).map((d) => (
          <Card key={d} className="overflow-hidden">
            <p className="border-b border-line px-4 py-2 text-[13.5px] font-bold">{dayLabel(d)}</p>
            <DayItems list={list.filter((x) => dayOf(x) === d)} ctx={ctx} />
          </Card>
        ))}
      </div>
    </div>
  );
}

/* ───────────── 파일 보기 + AI 요약 ───────────── */

function FileViewer({ item, place, who, canAi, onClose }: { item: ArchiveItem; place: string; who: string; canAi: boolean; onClose(): void }) {
  const { toast } = useStore();
  const pdf = formatOf(item) === 'pdf';
  const [pages, setPages] = useState<string[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [err, setErr] = useState(false);
  const [sum, setSum] = useState<{ busy: boolean; text?: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const { data: talkData } = useTalk();
  const editDoc = item.source === 'doc' ? talkData?.docs.find((d) => d.id === item.id) : undefined;
  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    const width = Math.min(1600, Math.round(Math.min(window.innerWidth, 900) * (window.devicePixelRatio || 1)));
    renderPdfPages(item.url, width, (i, t, img) => { if (!alive) return; setTotal(t); setPages((p) => { const n = [...p]; n[i] = img; return n; }); }).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [item.url, pdf]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const summarize = async () => {
    setSum({ busy: true });
    try { setSum({ busy: false, text: await api.talk.library.summarize(item) }); } catch (e) { setSum(null); toast(e instanceof Error ? e.message : '요약하지 못했습니다.', 'error'); }
  };
  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-[#111]" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <header className="flex items-center gap-2 px-3 py-2 text-white">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">{item.category ? `${docLabel(item.category, item.subcategory)} · ` : ''}{item.name}</p>
          <p className="truncate text-[12px] text-white/70">{place} · {dayLabel(dayOf(item))} · {who}{total ? ` · ${total}쪽` : ''}</p>
        </div>
        {canAi && <button onClick={() => void summarize()} disabled={sum?.busy} className="flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-[13px] font-semibold text-on-brand hover:opacity-90"><Sparkles size={15} />AI 요약</button>}
        {(item.source === 'doc' || (item.source === 'chat' && item.siteId && item.messageId)) && (
          <button onClick={() => setEditing(true)} className="flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25"><FolderOpen size={15} />제목·분류 고치기</button>
        )}
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25"><Download size={15} />원본</a>
        <button onClick={onClose} className="flex h-9 items-center rounded-lg bg-white/15 px-3 text-[13px] font-semibold hover:bg-white/25">닫기</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6 sm:px-6">
        <div className="mx-auto max-w-[900px] space-y-3">
          {sum && (
            <div className="rounded-xl bg-surface p-4 text-ink">
              <p className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-brand-ink"><Sparkles size={14} />AI 요약</p>
              {sum.busy ? <p className="flex items-center gap-2 text-[13.5px] text-ink-3"><Spinner />자료를 읽고 있습니다…</p> : <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed">{sum.text}</p>}
            </div>
          )}
          {pdf ? (
            <>
              {pages.map((src, i) => src && <img key={i} src={src} alt={`${i + 1}쪽`} className="w-full rounded-md bg-white shadow-lg" />)}
              {err && <p className="py-10 text-center text-[14px] text-white/80">PDF를 그림으로 바꾸지 못했습니다. [원본]으로 열어 보세요.</p>}
              {!err && (total == null || pages.filter(Boolean).length < total) && <div className="flex justify-center py-8"><Spinner className="h-6 w-6 text-white" /></div>}
            </>
          ) : (
            <div className="py-16 text-center text-white/80">
              <p className="text-[14px]">미리 볼 수 없는 파일입니다.</p>
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-4 py-2 text-[14px] font-semibold hover:bg-white/25"><ExternalLink size={15} />새 창으로 열기</a>
              {item.text && <p className="mx-auto mt-6 max-w-[700px] whitespace-pre-wrap rounded-lg bg-white/5 p-4 text-left text-[13px] text-white/80">{item.text.slice(0, 3000)}</p>}
            </div>
          )}
        </div>
      </div>
      {editing && (editDoc ? <MoveDocsModal doc={editDoc} onClose={() => setEditing(false)} /> : item.messageId ? <MoveDocsModal messageId={item.messageId} onClose={() => setEditing(false)} /> : null)}
    </div>,
    document.body,
  );
}
