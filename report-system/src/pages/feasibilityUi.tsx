import { useState } from 'react';
import { cx } from '../components/ui';

/** 사업성 검토 화면에서 같이 쓰는 숫자 칸·요약 칸 */

export const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
export const eok = (v: number) => `${(v / 100_000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
export const pct = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(2)}%`);
export const STEPS = [-0.1, -0.05, 0, 0.05, 0.1];
export const stepLabel = (s: number) => (s === 0 ? '현재' : `${s > 0 ? '+' : ''}${Math.round(s * 100)}%`);
export const dateLabel = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const TONE_TEXT = { ok: 'text-ok', warn: 'text-warn', danger: 'text-danger', neutral: 'text-ink-3' } as const;

/** onEmpty: 칸을 비우면 '기준값 쓰기'(null)로 돌린다 */
export function NumInput({ value, onChange, onEmpty, className, placeholder, suffix }: { value: number | null | undefined; onChange(v: number): void; onEmpty?(): void; className?: string; placeholder?: string; suffix?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null ? '' : value.toLocaleString('ko-KR', { maximumFractionDigits: 4 }));
  return (
    <div className={cx('relative', className)}>
      <input
        inputMode="decimal" value={shown} placeholder={placeholder}
        onFocus={() => setText(value ? String(value) : '')}
        onBlur={() => setText(null)}
        onChange={(e) => { const t = e.target.value.replace(/[^0-9.\-]/g, ''); setText(t); if (t === '' && onEmpty) { onEmpty(); return; } const n = Number(t); onChange(Number.isFinite(n) ? n : 0); }}
        style={suffix ? { paddingRight: 14 + suffix.length * 11 } : undefined}
        className="h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-right text-sm tabular-nums text-ink transition-colors hover:border-line-strong focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10"
      />
      {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">{suffix}</span>}
    </div>
  );
}

export const smallInput = 'h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-sm text-ink placeholder:text-ink-3 hover:border-line-strong focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10';

export function Kpi({ label, v, sub, tone }: { label: string; v: string; sub?: string; tone?: keyof typeof TONE_TEXT }) {
  return (
    <div className="min-w-0 rounded-xl bg-sunken px-3 py-2">
      <div className="text-[12px] text-ink-3">{label}</div>
      <div className={cx('truncate text-[18px] font-bold tabular-nums', tone && TONE_TEXT[tone])}>{v}</div>
      {sub && <div className={cx('text-[12px]', tone ? cx('font-semibold', TONE_TEXT[tone]) : 'text-ink-3')}>{sub}</div>}
    </div>
  );
}
