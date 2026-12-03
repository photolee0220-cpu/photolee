import { Bot, Check, Copy, Lock, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '../components/AppShell';
import { Button, Card, cx, Empty, Spinner } from '../components/ui';
import { api } from '../lib/client';
import { ASSISTANT_SUGGESTIONS, type AssistantAction, type AssistantMessage } from '../lib/assistantTypes';
import { isOwner } from '../lib/workmapTypes';
import { useStore } from '../state/store';
import { refreshTalk } from './talk/useTalk';
import { blankRoom } from './talk/RoomEditor';

/** 관리자 AI 비서: 시스템 기록으로 정리·조회·초안, 바꾸는 일은 제안 → [실행]. 찐관리자(admin)만 */

const KEY = 'sadakdari-assistant-chat';
const load = (): AssistantMessage[] => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
const store = (m: AssistantMessage[]) => { try { localStorage.setItem(KEY, JSON.stringify(m.slice(-40))); } catch { /* 저장 못 해도 괜찮다 */ } };

export function AssistantPage() {
  const { me, toast } = useStore();
  const [msgs, setMsgs] = useState<AssistantMessage[]>(load);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { store(msgs); end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs]);

  if (!isOwner(me)) return <Empty title="관리자(admin) 계정만 볼 수 있는 화면입니다" icon={<Lock size={22} />} />;

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const next = [...msgs, { role: 'user' as const, text: question, at: new Date().toISOString() }];
    setMsgs(next); setText(''); setBusy(true);
    try {
      const r = await api.assistant.ask(next.slice(-12).map((m) => ({ role: m.role, text: m.text })));
      setMsgs((cur) => [...cur, { role: 'assistant', text: r.reply, actions: r.actions, note: r.note, at: new Date().toISOString() }]);
    } catch (e) {
      setMsgs((cur) => [...cur, { role: 'assistant', text: `⚠️ ${e instanceof Error ? e.message : '답을 받지 못했습니다.'}`, at: new Date().toISOString() }]);
    }
    setBusy(false);
  };

  const run = async (msgIndex: number, a: AssistantAction) => {
    try {
      if (a.type === 'room_members') {
        const room = (await api.talk.admin.rooms()).find((r) => r.id === a.roomId);
        if (!room) throw new Error('채팅방을 찾을 수 없습니다.');
        await api.talk.admin.saveRoom({ ...room, memberIds: [...new Set([...room.memberIds.filter((x) => !a.remove.includes(x)), ...a.add])] });
        await refreshTalk();
      } else if (a.type === 'create_room') {
        await api.talk.admin.saveRoom({ ...blankRoom(), kind: a.siteId ? 'site' : 'group', name: a.name, siteId: a.siteId, memberIds: a.memberIds });
        await refreshTalk();
      } else {
        await api.calendar.save({ id: `ev_${Date.now().toString(36)}`, title: a.title, startDate: a.startDate, endDate: a.endDate, time: a.time, siteId: a.siteId, scope: 'all', departmentId: null, memo: a.memo, createdBy: me.id, updatedAt: '' });
      }
      mark(msgIndex, a.id, 'done');
      toast('실행했습니다.');
    } catch (e) { toast(e instanceof Error ? e.message : '실행하지 못했습니다.', 'error'); }
  };
  const mark = (i: number, id: string, v: 'done' | 'skipped') => setMsgs((cur) => cur.map((m, j) => (j === i ? { ...m, done: { ...(m.done ?? {}), [id]: v } } : m)));

  return (
    <div className="mx-auto flex max-w-[900px] flex-col" style={{ minHeight: 'calc(100dvh - 140px)' }}>
      <PageHeader title="AI 비서" right={msgs.length > 0 && <Button size="sm" tone="ghost" onClick={() => { if (confirm('대화를 지우고 새로 시작할까요?')) setMsgs([]); }}><RotateCcw size={14} />새 대화</Button>}>
        <span className="flex items-center gap-1.5 text-[13px] text-ink-3"><Lock size={13} />관리자(admin) 계정 전용 · 시스템 기록으로 정리·조회·초안 · 바꾸는 일은 제안을 보고 [실행]해야 반영됩니다</span>
      </PageHeader>
      {api.mode === 'demo' && <p className="-mt-4 mb-4 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-ink-3">체험판은 정해진 견본 답을 보여 줍니다. 실제 사이트에서는 AI가 보고·지시·일정·채팅방 기록을 직접 찾아 답합니다 (월 AI 예산 안에서).</p>}

      <div className="flex-1 space-y-4 pb-4">
        {!msgs.length && (
          <Card className="p-5">
            <p className="flex items-center gap-2 font-bold"><Sparkles size={17} className="text-brand" />무엇을 도와드릴까요?</p>
            <p className="mt-1 text-[13px] text-ink-3">보고·지시사항·일정·채팅방·이슈 기록·카페 예약을 찾아 정리하고, 공지 초안을 쓰고, 방 인원이나 일정 등록을 제안합니다.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {ASSISTANT_SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => void ask(s)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] hover:border-brand">{s}</button>)}
            </div>
          </Card>
        )}
        {msgs.map((m, i) => m.role === 'user' ? (
          <div key={i} className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-[14px] text-on-brand">{m.text}</p></div>
        ) : (
          <div key={i} className="flex gap-2.5">
            <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-ink"><Bot size={17} /></span>
            <div className="min-w-0 flex-1">
              <Card className="px-4 py-3">
                <Markdown text={m.text} />
                {m.note && <p className="mt-2 text-[12px] text-warn">{m.note}</p>}
                <div className="mt-2 flex justify-end">
                  <button type="button" onClick={() => void navigator.clipboard?.writeText(m.text).then(() => toast('복사했습니다.'))} className="flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink"><Copy size={12} />복사</button>
                </div>
              </Card>
              {(m.actions ?? []).map((a) => {
                const st = m.done?.[a.id];
                return (
                  <div key={a.id} className={cx('mt-2 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 text-[13.5px]', st ? 'border-line bg-sunken text-ink-3' : 'border-brand/40 bg-brand-soft/50')}>
                    <span className="min-w-0 flex-1"><b>제안</b> · {a.summary}{a.reason && <span className="block text-[12px] text-ink-3">{a.reason}</span>}</span>
                    {st === 'done' ? <span className="flex items-center gap-1 font-semibold text-ok"><Check size={14} />실행함</span>
                      : st === 'skipped' ? <span>건너뜀</span>
                        : <><Button size="sm" tone="ghost" onClick={() => mark(i, a.id, 'skipped')}><X size={14} />건너뛰기</Button><Button size="sm" tone="primary" onClick={() => void run(i, a)}><Check size={14} />실행</Button></>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 pl-11 text-[13px] text-ink-3"><Spinner />기록을 찾아보는 중…</div>}
        <div ref={end} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void ask(text); }} className="sticky bottom-0 -mx-1 flex items-end gap-2 bg-bg px-1 pb-2 pt-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="예: 가나다교회 지난 2주 일일보고 요약해줘 / 라마바 현장방에 공무 담당 넣어줘"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(text); } }}
          className="min-h-[52px] flex-1 resize-none rounded-xl border border-line bg-surface px-3 py-2.5 text-[14px] leading-[1.55] focus:border-brand focus:outline-none" />
        <Button tone="primary" type="submit" disabled={busy || !text.trim()} className="!h-[52px] !px-4" aria-label="보내기"><Send size={17} /></Button>
      </form>
    </div>
  );
}

/** 답 글: 굵게(**), 목록(- ), 제목(#), 표(| … |)만 간단히 */
function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      out.push(
        <div key={`t${i}`} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr>{rows[0]?.map((c, j) => <th key={j} className="border border-line bg-sunken px-2 py-1.5 text-left font-semibold">{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className="border border-line px-2 py-1.5 align-top">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
    } else if (/^#{1,4}\s/.test(l)) {
      out.push(<p key={i} className="mt-2 font-bold">{inline(l.replace(/^#+\s/, ''))}</p>);
    } else if (/^\s*[-•]\s/.test(l)) {
      out.push(<p key={i} className="flex gap-2 pl-1"><span className="text-ink-3">•</span><span className="min-w-0">{inline(l.replace(/^\s*[-•]\s/, ''))}</span></p>);
    } else if (!l.trim()) {
      out.push(<div key={i} className="h-2" />);
    } else {
      out.push(<p key={i}>{inline(l)}</p>);
    }
  }
  return <div className="space-y-0.5 text-[14px] leading-[1.65]">{out}</div>;
}
