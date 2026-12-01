import { Bold, Highlighter } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { hasMarks, parseLine, type Mark } from '../lib/marks';
import { cx } from './ui';

const STYLE: Record<Mark, string> = {
  b: 'font-bold',
  red: 'font-semibold text-em-red',
  blue: 'font-semibold text-em-blue',
  hl: 'rounded-[3px] bg-em-hl px-0.5 text-ink',
};

/** 한 줄의 강조를 적용해 그린다 */
export function renderInline(line: string): ReactNode {
  if (!hasMarks(line)) return line;
  return parseLine(line).map((r, i) => (r.marks.length ? <span key={i} className={cx(...r.marks.map((m) => STYLE[m]))}>{r.text}</span> : <Fragment key={i}>{r.text}</Fragment>));
}

/** 여러 줄 글을 강조와 함께 그린다 (줄바꿈은 바깥의 whitespace-pre-wrap이 처리) */
export function RichLines({ text }: { text: string }) {
  if (!hasMarks(text)) return <>{text}</>;
  const lines = text.split('\n');
  return <>{lines.map((l, i) => <Fragment key={i}>{renderInline(l)}{i < lines.length - 1 && '\n'}</Fragment>)}</>;
}

const BUTTONS: { mark: Mark; label: string; icon: ReactNode }[] = [
  { mark: 'b', label: '굵게', icon: <Bold size={14} strokeWidth={2.6} /> },
  { mark: 'red', label: '빨간 글씨 (문제·위험)', icon: <span className="text-[13px] font-extrabold text-em-red">가</span> },
  { mark: 'blue', label: '파란 글씨 (완료·좋은 소식)', icon: <span className="text-[13px] font-extrabold text-em-blue">가</span> },
  { mark: 'hl', label: '형광펜 (결정 필요)', icon: <Highlighter size={14} /> },
];

/** 입력 칸 하나를 다루는 손잡이 (RichEditor의 ref) */
export interface MarkTarget {
  applyMark(mark: Mark): void;
  clearMarks(kind: 'color' | 'bg'): void;
  activeMarks(): Mark[] | null;
}

/**
 * 강조 버튼 줄. 글자를 고르고 누르면 강조.
 * 이미 걸린 강조는 버튼이 눌린 모양(✕)이 되고 다시 누르면 빠진다. 엑셀처럼 [검정]·[바탕 없음]으로도 되돌린다.
 */
export function MarkToolbar({ editor, className }: { editor: () => MarkTarget | null | undefined; className?: string }) {
  const [active, setActive] = useState<Mark[]>([]);
  const ed = useRef(editor);
  ed.current = editor;
  useEffect(() => {
    const update = () => setActive(ed.current()?.activeMarks() ?? []);
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);
  const run = (fn: (e: MarkTarget) => void) => { const e = ed.current(); if (!e) return; fn(e); setActive(e.activeMarks() ?? []); };
  // 버튼을 눌러도 입력 칸의 선택이 풀리지 않게
  const keep = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() };
  const btn = (key: string, label: string, icon: ReactNode, onClick: () => void, on = false) => (
    <button key={key} type="button" title={label} aria-label={label} aria-pressed={on} {...keep} onClick={onClick}
      className={cx('relative flex h-7 w-7 items-center justify-center rounded-md', on ? 'bg-ink/10 text-ink ring-1 ring-ink/25' : 'text-ink-2 hover:bg-sunken hover:text-ink')}>
      {icon}
      {on && <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-ink text-[9px] font-bold leading-none text-bg">✕</span>}
    </button>
  );
  const label = (b: (typeof BUTTONS)[number], on: boolean) => (on ? `${b.label.replace(/ \(.*\)$/, '')} 빼기` : b.label);
  const [bold, red, blue, hl] = BUTTONS;
  const pressed = (m: Mark) => active.includes(m);
  return (
    <div className={cx('flex items-center gap-0.5', className)} role="toolbar" aria-label="글자 강조">
      {btn('b', label(bold, pressed('b')), bold.icon, () => run((e) => e.applyMark('b')), pressed('b'))}
      <span className="mx-0.5 h-4 w-px bg-line" />
      {btn('red', label(red, pressed('red')), red.icon, () => run((e) => e.applyMark('red')), pressed('red'))}
      {btn('blue', label(blue, pressed('blue')), blue.icon, () => run((e) => e.applyMark('blue')), pressed('blue'))}
      {btn('black', '검정 글씨 (빨강·파랑 빼기)', <span className="text-[13px] font-extrabold text-ink underline decoration-ink-3 decoration-2 underline-offset-2">가</span>, () => run((e) => e.clearMarks('color')))}
      <span className="mx-0.5 h-4 w-px bg-line" />
      {btn('hl', label(hl, pressed('hl')), hl.icon, () => run((e) => e.applyMark('hl')), pressed('hl'))}
      {btn('nobg', '바탕 없음 (형광펜 빼기)', <span className="relative flex h-4 w-4 items-center justify-center rounded-[3px] border border-ink-3"><span className="absolute h-px w-5 -rotate-45 bg-danger" /></span>, () => run((e) => e.clearMarks('bg')))}
    </div>
  );
}

/** 강조가 들어간 글이면 입력 칸 아래에 보이는 모습을 미리 보여준다 */
export function MarkPreview({ text, className }: { text: string; className?: string }) {
  if (!hasMarks(text)) return null;
  return (
    <div className={cx('mt-1.5 rounded-lg border border-dashed border-line-strong bg-sunken/60 px-3 py-2', className)}>
      <p className="mb-0.5 text-[11.5px] font-semibold text-ink-3">미리보기</p>
      <p className="whitespace-pre-wrap text-[13.5px] leading-[1.65] text-ink"><RichLines text={text} /></p>
    </div>
  );
}
