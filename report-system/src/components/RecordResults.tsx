import { ChevronRight, ClipboardList, MessageSquareText, Megaphone, NotebookPen } from 'lucide-react';
import { useState } from 'react';
import { stripMarks } from '../lib/marks';
import type { ArchiveItem } from '../lib/talkTypes';
import type { RecordHit } from '../lib/types';
import { dayLabelYear as dayLabel } from '../lib/week';
import { useStore } from '../state/store';
import { ImageViewer } from './Photos';
import { Badge, Button, cx, Modal } from './ui';

export const RECORD_LABEL: Record<RecordHit['kind'], string> = { daily: '일일보고', weekly: '주간보고', directive: '대표 지시', feedback: '피드백' };
const ICON = { daily: ClipboardList, weekly: NotebookPen, directive: Megaphone, feedback: MessageSquareText } as const;
const TONE = { daily: 'ok', weekly: 'brand', directive: 'note', feedback: 'warn' } as const;

const loose = (w: string) => [...w.replace(/\s+/g, '')].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');

/** 찾은 낱말에 형광 표시 (띄어쓰기가 달라도) */
export function Marked({ text, words }: { text: string; words: string[] }) {
  const ws = words.filter(Boolean);
  if (!ws.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${ws.map(loose).join('|')})`, 'gi'));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-em-hl px-0.5 text-ink">{p}</mark> : p))}</>;
}

/** 찾은 낱말 앞뒤만 짧게 */
function around(text: string, words: string[]) {
  const t = stripMarks(text).replace(/\s+/g, ' ').trim();
  const at = words.map((w) => t.search(new RegExp(loose(w), 'i'))).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const from = Math.max(0, at - 34);
  return `${from ? '…' : ''}${t.slice(from, from + 150)}${from + 150 < t.length ? '…' : ''}`;
}

/** 보고에서 찾은 글 목록 (대표님·관리자). 누르면 그날 쓴 글 전체와 사진 */
export function RecordList({ hits, words, photos }: { hits: RecordHit[]; words: string[]; photos: ArchiveItem[] }) {
  const { snap } = useStore();
  const [open, setOpen] = useState<RecordHit | null>(null);
  const [more, setMore] = useState(20);
  const name = (id?: string | null) => { const m = snap?.members.find((x) => x.id === id); return m ? `${m.name} ${m.title}`.trim() : ''; };
  const site = (h: RecordHit) => snap?.sites.find((s) => s.id === h.siteId)?.name ?? '';
  const dept = (h: RecordHit) => snap?.departments.find((d) => d.id === h.departmentId)?.name ?? '';
  const who = (h: RecordHit) => (h.kind === 'feedback' ? `${name(h.authorId)}${h.memberId ? ` → ${name(h.memberId)}` : ''}` : h.kind === 'directive' ? (h.memberId ? `→ ${name(h.memberId)}` : '') : [name(h.memberId), dept(h)].filter(Boolean).join(' · '));
  return (
    <>
      <ul className="divide-y divide-line">
        {hits.slice(0, more).map((h) => {
          const Icon = ICON[h.kind];
          return (
            <li key={`${h.kind}-${h.id}`}>
              <button onClick={() => setOpen(h)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-sunken/60">
                <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', h.kind === 'daily' ? 'bg-ok/10 text-ok' : h.kind === 'weekly' ? 'bg-brand-soft text-brand-ink' : 'bg-sunken text-ink-2')}><Icon size={18} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-ink-3">
                    <Badge tone={TONE[h.kind]}>{RECORD_LABEL[h.kind]}</Badge>
                    <b className="text-[13.5px] text-ink">{dayLabel(h.date)}</b>
                    {site(h) && <span className="font-semibold text-ink-2">{site(h)}</span>}
                    <span>{who(h)}</span>
                  </span>
                  <span className="mt-1 block text-[13.5px] leading-[1.55] text-ink-2"><Marked text={around(h.content, words)} words={words} /></span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {hits.length > more && <button onClick={() => setMore((n) => n + 40)} className="w-full border-t border-line py-2.5 text-[13px] font-semibold text-brand-ink hover:bg-sunken/60">{hits.length - more}건 더 보기</button>}
      {open && <RecordModal hit={open} words={words} title={`${RECORD_LABEL[open.kind]} · ${dayLabel(open.date)}`} meta={[site(open), who(open)].filter(Boolean).join(' · ')}
        photos={open.kind === 'daily' ? photos.filter((p) => p.source === 'daily' && p.authorId === open.memberId && p.siteId === open.siteId && p.name.includes(open.date)) : []} onClose={() => setOpen(null)} />}
    </>
  );
}

function RecordModal({ hit, words, title, meta, photos, onClose }: { hit: RecordHit; words: string[]; title: string; meta: string; photos: ArchiveItem[]; onClose(): void }) {
  const { setWeekId, openDrawer, setView } = useStore();
  const [view, setPhoto] = useState<number | null>(null);
  const weekly = hit.kind === 'weekly' || hit.kind === 'directive';
  const go = () => {
    onClose(); setView('dashboard'); setWeekId(hit.date);
    if (hit.siteId) openDrawer({ type: 'site', id: hit.siteId }); else if (hit.memberId) openDrawer({ type: 'person', id: hit.memberId });
  };
  return (
    <Modal open onClose={onClose} title={title} width={600}
      footer={<>{weekly && <Button onClick={go}>그 주 보고 열기<ChevronRight size={15} /></Button>}<Button tone="primary" onClick={onClose}>닫기</Button></>}>
      <p className="mb-3 text-[13px] font-semibold text-ink-3">{meta}</p>
      <p className="whitespace-pre-line text-[14.5px] leading-[1.75]"><Marked text={stripMarks(hit.content)} words={words} /></p>
      {photos.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
          {photos.map((p, i) => <button key={p.id} onClick={() => setPhoto(i)} className="h-20 w-20 overflow-hidden rounded-lg border border-line bg-sunken"><img src={p.url} alt="그날 올린 사진" loading="lazy" className="h-full w-full object-cover" /></button>)}
        </div>
      )}
      {view != null && <ImageViewer urls={photos.map((p) => p.url)} index={view} onIndex={setPhoto} onClose={() => setPhoto(null)} meta={title} />}
    </Modal>
  );
}
