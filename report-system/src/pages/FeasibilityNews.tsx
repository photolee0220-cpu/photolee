import { ExternalLink, Newspaper } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, cx, Empty, Input, Segmented, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { NEWS_KIND_LABEL, type NewsKind, type NewsResult } from '../lib/news';
import { useStore } from '../state/store';

/**
 * 뉴스·법령: 평일 아침 서버가 키워드 뉴스·법령 개정·입법예고·공고를 모아 둔다 (AI 요약 없음, 제목·링크만)
 *  · 키워드는 [설정 → 뉴스 키워드]에서 바꾼다
 */

type Filter = 'all' | NewsKind;
const DOW = '일월화수목금토';
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = (key: string) => { const d = new Date(`${key}T00:00:00`); const t = new Date(); t.setHours(0, 0, 0, 0); const diff = Math.round((t.getTime() - d.getTime()) / 86400000); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${diff === 0 ? ' · 오늘' : diff === 1 ? ' · 어제' : ''}`; };

export function NewsView() {
  const { toast } = useStore();
  const [res, setRes] = useState<NewsResult | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  useEffect(() => { api.feasibility.news().then(setRes).catch((e) => { toast(e instanceof Error ? e.message : '불러오지 못했습니다.', 'error'); setRes({ items: [], updatedAt: null, source: 'public' }); }); }, [toast]);

  const list = useMemo(() => (res?.items ?? []).filter((n) => (filter === 'all' || n.kind === filter) && (!q.trim() || `${n.title} ${n.keyword} ${n.source}`.includes(q.trim()))), [res, filter, q]);
  const days = useMemo(() => { const m = new Map<string, typeof list>(); list.forEach((n) => { const k = dayKey(n.publishedAt); m.set(k, [...(m.get(k) ?? []), n]); }); return [...m.entries()]; }, [list]);
  const count = (k: Filter) => (res?.items ?? []).filter((n) => k === 'all' || n.kind === k).length;

  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="max-w-full overflow-x-auto scrollbar-thin">
            <Segmented<Filter> value={filter} onChange={setFilter} options={[{ id: 'all', label: `전체 ${count('all')}` }, ...(['news', 'law', 'notice'] as NewsKind[]).map((k) => ({ id: k, label: `${NEWS_KIND_LABEL[k]} ${count(k)}` }))]} />
          </div>
          <div className="flex-1" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·키워드 찾기" className="!h-9 !w-48" />
        </div>
        <p className="mt-2 text-[12.5px] text-ink-3">
          평일 오전 8시 15분에 모으고, 새 소식이 있으면 8시 30분에 알림을 보냅니다.{res?.updatedAt && ` 마지막으로 모은 때: ${new Date(res.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`}
          {' '}키워드는 [설정 → 뉴스 키워드]에서 바꿉니다.{res?.source === 'demo' && ' (체험판: 가상의 제목)'}
        </p>
      </Card>

      {!res ? <div className="flex justify-center py-10"><Spinner /></div> : !days.length ? (
        <Empty title="아직 모인 소식이 없습니다" icon={<Newspaper size={26} />}>평일 아침에 자동으로 모입니다.</Empty>
      ) : days.map(([day, items]) => (
        <Card key={day} className="p-0">
          <h3 className="border-b border-line px-4 py-2.5 text-[13.5px] font-bold">{dayLabel(day)} <span className="font-normal text-ink-3">· {items.length}건</span></h3>
          <ul>
            {items.map((n) => (
              <li key={n.id} className="border-b border-line last:border-0">
                <a href={n.url || undefined} target="_blank" rel="noopener noreferrer" className={cx('flex items-start gap-3 px-4 py-2.5', n.url ? 'hover:bg-sunken' : 'pointer-events-none')}>
                  <Badge tone={n.kind === 'law' ? 'warn' : n.kind === 'notice' ? 'note' : 'neutral'} className="mt-0.5 shrink-0">{NEWS_KIND_LABEL[n.kind]}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold leading-snug">{n.title}</p>
                    <p className="mt-0.5 text-[12px] text-ink-3">{n.source} · {new Date(n.publishedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} · #{n.keyword}</p>
                  </div>
                  {n.url && <ExternalLink size={14} className="mt-1 shrink-0 text-ink-3" />}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
