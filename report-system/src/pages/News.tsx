import { Bell, ExternalLink, Newspaper, Plus, RotateCcw, Settings2, Star, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { Badge, Button, Card, cx, Empty, Input, Modal, Segmented, Spinner, Toggle } from '../components/ui';
import { api } from '../lib/client';
import { mergePrefs, myPrefs } from '../lib/dashPrefs';
import { DEFAULT_TOPICS, NEWS_KEEP_DAYS, NEWS_KIND_LABEL, topicOf, type NewsItem, type NewsResult, type NewsTopic } from '../lib/news';
import { useStore } from '../state/store';

/**
 * 뉴스 (전 직원 · 현장 직원 포함): 평일 아침 서버가 항목별 키워드로 뉴스·법령·공고를 모은다 (AI 요약 없음)
 *  · [전체] 모든 항목 · [내 관심] ★로 고른 항목만
 *  · 항목·키워드는 관리자가 바꾼다
 */

const DOW = '일월화수목금토';
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = (key: string) => { const d = new Date(`${key}T00:00:00`); const t = new Date(); t.setHours(0, 0, 0, 0); const diff = Math.round((t.getTime() - d.getTime()) / 86400000); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${diff === 0 ? ' · 오늘' : diff === 1 ? ' · 어제' : ''}`; };

/** 뉴스 자료와 항목, 내 관심 항목 (뉴스 화면·대시보드 카드가 같이 쓴다) */
export function useNews() {
  const { me, snap, toast } = useStore();
  const [res, setRes] = useState<NewsResult | null>(null);
  const [topics, setTopics] = useState<NewsTopic[]>(DEFAULT_TOPICS);
  const [prefs, setPrefs] = useState(() => myPrefs(me, snap?.members));
  const [more, setMore] = useState(false);
  // 이전 2주 더 보기 (60일 지난 기사는 서버가 지운다)
  const canMore = !!res?.from && Date.now() - new Date(res.from).getTime() < NEWS_KEEP_DAYS * 86400_000;
  const loadMore = async () => {
    if (!res?.from || more) return;
    setMore(true);
    try { const r = await api.news.list(res.from); setRes((cur) => (cur ? { ...cur, items: [...cur.items, ...r.items.filter((x) => !cur.items.some((y) => y.id === x.id))], from: r.from } : r)); }
    catch (e) { toast(e instanceof Error ? e.message : '더 불러오지 못했습니다.', 'error'); }
    finally { setMore(false); }
  };
  useEffect(() => {
    api.news.list().then(setRes).catch((e) => { toast(e instanceof Error ? e.message : '뉴스를 불러오지 못했습니다.', 'error'); setRes({ items: [], updatedAt: null, source: 'public' }); });
    api.news.topics().then(setTopics).catch(() => undefined);
  }, [toast]);
  const interests = prefs?.newsTopics ?? [];
  const save = (patch: { newsTopics?: string[]; newsPush?: boolean }) => {
    const next = mergePrefs(me, snap?.members, patch);
    setPrefs(next);
    api.saveDashboard(next).catch((e) => toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'));
  };
  const toggle = (key: string) => save({ newsTopics: interests.includes(key) ? interests.filter((k) => k !== key) : [...interests, key] });
  return { res, more, canMore, loadMore, topics, setTopics, interests, push: !!prefs?.newsPush, toggle, setPush: (v: boolean) => save({ newsPush: v }) };
}

export function NewsPage() {
  const { me } = useStore();
  const n = useNews();
  const [manage, setManage] = useState(false);
  return (
    <div className="mx-auto max-w-[1000px]">
      <PageHeader title="건설 뉴스" right={me.isAdmin && <Button onClick={() => setManage(true)}><Settings2 size={15} />항목·키워드</Button>}>
        <span className="text-[13px] text-ink-3">우리 일과 관련된 뉴스·법령·공고를 항목별로 · ★를 누른 항목은 [내 관심]에 모입니다</span>
      </PageHeader>
      <NewsBoard n={n} />
      {manage && <TopicsModal topics={n.topics} onClose={() => setManage(false)} onSaved={(t) => { n.setTopics(t); setManage(false); }} />}
    </div>
  );
}

/** 사업성 검토 안에서 쓰는 뉴스 (정해진 항목만) */
export function NewsView({ scope }: { scope?: string[] }) {
  const n = useNews();
  return <NewsBoard n={n} scope={scope} />;
}

type Tab = 'all' | 'mine';

function NewsBoard({ n, scope }: { n: ReturnType<typeof useNews>; scope?: string[] }) {
  const [tab, setTab] = useState<Tab>(() => (n.interests.length && !scope ? 'mine' : 'all'));
  const [topic, setTopic] = useState<string>('all');
  const [q, setQ] = useState('');
  const shownTopics = n.topics.filter((t) => !scope || scope.includes(t.key));
  const label = (k: string) => n.topics.find((t) => t.key === k)?.label ?? DEFAULT_TOPICS.find((t) => t.key === k)?.label ?? '기타';
  const items = useMemo(() => (n.res?.items ?? []).filter((x) => !scope || scope.includes(topicOf(x))), [n.res, scope]);
  const inTab = (x: NewsItem) => tab === 'all' || n.interests.includes(topicOf(x));
  const count = (k: string) => items.filter((x) => inTab(x) && topicOf(x) === k).length;
  const list = items.filter((x) => inTab(x) && (topic === 'all' || topicOf(x) === topic) && (!q.trim() || `${x.title} ${x.source} ${x.keyword}`.includes(q.trim())));
  const days = useMemo(() => { const m = new Map<string, NewsItem[]>(); list.forEach((x) => { const k = dayKey(x.publishedAt); m.set(k, [...(m.get(k) ?? []), x]); }); return [...m.entries()]; }, [list]);
  const chipTopics = tab === 'mine' ? shownTopics.filter((t) => n.interests.includes(t.key)) : shownTopics;

  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          {!scope && <Segmented<Tab> value={tab} onChange={(v) => { setTab(v); setTopic('all'); }} options={[{ id: 'all', label: `전체 ${items.length}` }, { id: 'mine', label: `내 관심 ${items.filter((x) => n.interests.includes(topicOf(x))).length}` }]} />}
          <div className="flex-1" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·출처 찾기" className="!h-9 !w-44" />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setTopic('all')} className={cx('rounded-full px-3 py-1 text-[13px] font-semibold', topic === 'all' ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>모든 항목</button>
          {chipTopics.map((t) => {
            const on = n.interests.includes(t.key);
            return (
              <span key={t.key} className={cx('flex items-center rounded-full text-[13px] font-semibold', topic === t.key ? 'bg-ink text-bg' : 'bg-sunken text-ink-2')}>
                <button type="button" onClick={() => setTopic(t.key)} className="py-1 pl-3 pr-1 hover:opacity-80">{t.label} <span className="opacity-60">{count(t.key)}</span></button>
                <button type="button" onClick={() => n.toggle(t.key)} aria-pressed={on} aria-label={on ? `${t.label} 관심 빼기` : `${t.label} 관심 항목으로`} title={on ? '관심 빼기' : '관심 항목으로'}
                  className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-black/10"><Star size={14} className={on ? 'fill-amber-400 text-amber-400' : 'opacity-50'} /></button>
              </span>
            );
          })}
        </div>
        {!scope && tab === 'mine' && n.interests.length > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-sunken px-3 py-2">
            <Bell size={15} className="text-ink-3" />
            <Toggle checked={n.push} onChange={n.setPush} label={<>관심 항목에 새 소식이 있으면 평일 아침 8시 30분 알림 <span className="text-ink-3">(기본 꺼짐)</span></>} />
          </div>
        )}
        <p className="mt-2 text-[12.5px] text-ink-3">
          평일 오전 8시 15분에 모읍니다. 제목을 누르면 원문이 열립니다.{n.res?.updatedAt && ` 마지막으로 모은 때: ${new Date(n.res.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`}{n.res?.source === 'demo' && ' (체험판: 가상의 제목)'}
        </p>
      </Card>

      {!n.res ? <div className="flex justify-center py-10"><Spinner /></div>
        : tab === 'mine' && !n.interests.length ? (
          <Empty title="아직 관심 항목이 없습니다" icon={<Star size={26} />}>[전체]에서 보고 싶은 항목 옆 ☆를 누르면 여기에 모입니다.</Empty>
        ) : !days.length ? (
          <Empty title="해당하는 소식이 없습니다" icon={<Newspaper size={26} />}>평일 아침에 자동으로 모입니다.</Empty>
        ) : days.map(([day, xs]) => (
          <Card key={day} className="p-0">
            <h3 className="border-b border-line px-4 py-2.5 text-[13.5px] font-bold">{dayLabel(day)} <span className="font-normal text-ink-3">· {xs.length}건</span></h3>
            <ul>{xs.map((x) => <NewsRow key={x.id} x={x} label={label(topicOf(x))} star={n.interests.includes(topicOf(x))} />)}</ul>
          </Card>
        ))}
      {n.res && n.canMore && !(tab === 'mine' && !n.interests.length) && (
        <div className="flex flex-col items-center gap-1">
          <Button onClick={() => void n.loadMore()} disabled={n.more}>{n.more ? <Spinner /> : null}이전 2주 더 보기</Button>
          <span className="text-[12px] text-ink-3">{n.res.from ? `${new Date(n.res.from).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}부터 보고 있습니다 · ` : ''}기사는 60일 동안 보관합니다</span>
        </div>
      )}
    </div>
  );
}

export function NewsRow({ x, label, star }: { x: NewsItem; label: string; star?: boolean }) {
  return (
    <li className="border-b border-line last:border-0">
      <a href={x.url || undefined} target="_blank" rel="noopener noreferrer" className={cx('flex items-start gap-3 px-4 py-2.5', x.url ? 'hover:bg-sunken' : 'pointer-events-none')}>
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={star ? 'brand' : 'neutral'} className="!text-[11px]">{star && '★ '}{label}</Badge>
            {x.kind !== 'news' && <Badge tone={x.kind === 'law' ? 'warn' : 'note'} className="!text-[11px]">{NEWS_KIND_LABEL[x.kind]}</Badge>}
          </div>
          <p className="text-[14px] font-semibold leading-snug">{x.title}</p>
          <p className="mt-0.5 text-[12px] text-ink-3">{x.source} · {new Date(x.publishedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}</p>
        </div>
        {x.url && <ExternalLink size={14} className="mt-1 shrink-0 text-ink-3" />}
      </a>
    </li>
  );
}

/** 관리자: 항목·키워드 바꾸기 (다음 날 아침부터 그 키워드로 모은다) */
function TopicsModal({ topics, onClose, onSaved }: { topics: NewsTopic[]; onClose(): void; onSaved(t: NewsTopic[]): void }) {
  const { toast } = useStore();
  const [v, setV] = useState<NewsTopic[]>(() => structuredClone(topics));
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<NewsTopic>) => setV((cur) => cur.map((t, k) => (k === i ? { ...t, ...p } : t)));
  const save = async () => {
    setBusy(true);
    try { await api.news.saveTopics(v); toast('저장했습니다. 내일 아침부터 이 키워드로 모읍니다.'); onSaved(v); }
    catch (e) { toast(e instanceof Error ? e.message : '저장하지 못했습니다.', 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="뉴스 항목·키워드" width={720}
      footer={<><Button tone="ghost" onClick={() => setV(structuredClone(DEFAULT_TOPICS))}><RotateCcw size={14} />기본으로</Button><div className="flex-1" /><Button onClick={onClose}>취소</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>저장</Button></>}>
      <p className="mb-3 text-[12.5px] text-ink-3">항목마다 키워드를 쉼표로 넣습니다 (항목당 8개까지). 키워드 하나가 하루 최근 기사 15건까지 모읍니다. 항목을 지워도 이미 모인 기사는 남습니다.</p>
      <div className="grid gap-2">
        {v.map((t, i) => (
          <div key={t.key} className="grid gap-2 rounded-lg border border-line p-2.5 sm:grid-cols-[180px_1fr_32px] sm:items-center">
            <Input value={t.label} onChange={(e) => set(i, { label: e.target.value })} className="!h-9" aria-label="항목 이름" />
            <Input value={t.keywords.join(', ')} onChange={(e) => set(i, { keywords: e.target.value.split(',').map((k) => k.trim()) })} className="!h-9" aria-label="키워드" placeholder="키워드1, 키워드2" />
            <button type="button" onClick={() => setV((cur) => cur.filter((_, k) => k !== i))} aria-label={`${t.label} 항목 지우기`} className="flex h-9 w-8 items-center justify-center text-ink-3 hover:text-danger"><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <Button size="sm" className="mt-2" onClick={() => setV((cur) => [...cur, { key: `t${Date.now().toString(36)}`, label: '새 항목', keywords: [] }])}><Plus size={14} />항목 추가</Button>
      {v.some((t) => !t.keywords.filter(Boolean).length) && <p className="mt-2 flex items-center gap-1 text-[12px] text-warn"><X size={12} />키워드가 없는 항목은 새 기사가 모이지 않습니다.</p>}
    </Modal>
  );
}
