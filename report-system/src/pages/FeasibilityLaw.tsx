import { AlertTriangle, CheckCircle2, ChevronDown, ExternalLink, Radar } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, cx } from '../components/ui';
import { api } from '../lib/client';
import type { FeasibilitySettings } from '../lib/feasibility';
import { LAW_RULES, isGyeonggiBuild, isGyeonggiPlan, ymd, type LawRule, type LawWatchState, type RuleGroup, type WatchItem } from '../lib/lawRules';
import { NumInput } from './feasibilityUi';

/**
 * 설정 → 법규 기준표: 계산에 쓰는 법·조례 숫자와 근거 · 시행일 · 마지막 확인일
 *  · 서버가 매주 법제처 API로 연결된 법령·조례의 개정을 확인한다. 확인일 뒤에 개정되면 '개정 감지'로 보인다
 *  · 숫자 고치기·[원문 확인함]은 관리자만
 */

const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const GROUPS: RuleGroup[] = ['규모', '주차', '설비·조경', '세금·부담금', 'LH 매입'];

function alertsFor(r: LawRule, checked: string, w: LawWatchState | null): WatchItem[] {
  if (!w) return [];
  return Object.entries(w.items)
    .filter(([k]) => r.watch.includes(k) || (r.watch.includes('gyeonggi:plan') && isGyeonggiPlan(k)) || (r.watch.includes('gyeonggi:build') && isGyeonggiBuild(k)))
    .map(([, it]) => it)
    .filter((it) => !!it.changedAt && it.changedAt.slice(0, 10) > checked);
}

export function LawRulesTab({ v, setV, admin }: { v: FeasibilitySettings; setV(f: (cur: FeasibilitySettings) => FeasibilitySettings): void; admin: boolean }) {
  const [watch, setWatch] = useState<LawWatchState | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [showWatch, setShowWatch] = useState(false);
  useEffect(() => { void api.feasibility.lawWatch().then(setWatch).catch(() => setWatch(null)); }, []);
  const ov = v.lawRules ?? {};
  const params = (r: LawRule) => Object.fromEntries(r.params.map((p) => [p.key, ov[r.id]?.params?.[p.key] ?? p.value]));
  const checkedOf = (r: LawRule) => ov[r.id]?.checked ?? r.checked;
  const setParam = (id: string, key: string, x: number) => setV((cur) => ({ ...cur, lawRules: { ...(cur.lawRules ?? {}), [id]: { ...(cur.lawRules?.[id] ?? {}), params: { ...(cur.lawRules?.[id]?.params ?? {}), [key]: x } } } }));
  const confirm = (id: string) => setV((cur) => ({ ...cur, lawRules: { ...(cur.lawRules ?? {}), [id]: { ...(cur.lawRules?.[id] ?? {}), checked: today() } } }));
  const reset = (id: string) => setV((cur) => { const n = { ...(cur.lawRules ?? {}) }; delete n[id]; return { ...cur, lawRules: n }; });
  const allAlerts = useMemo(() => LAW_RULES.filter((r) => alertsFor(r, checkedOf(r), watch ?? null).length > 0).length, [watch, v.lawRules]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = Object.values(watch?.items ?? {}).sort((a, b) => (b.changedAt ?? '').localeCompare(a.changedAt ?? '') || a.name.localeCompare(b.name));

  return (
    <div className="grid gap-3">
      <div className={cx('rounded-lg px-3 py-2.5 text-[12.5px]', allAlerts ? 'bg-warn-soft text-warn' : 'bg-sunken text-ink-2')}>
        <div className="flex flex-wrap items-center gap-2">
          <Radar size={15} />
          <b>법제처 개정 감시</b>
          <span>{watch === undefined ? '불러오는 중…' : watch?.checkedAt ? `마지막 확인 ${new Date(watch.checkedAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })} · ${items.length}개 법령·조례` : '아직 첫 확인 전 (매주 월요일 아침 자동 확인)'}</span>
          <div className="flex-1" />
          {allAlerts > 0 && <b>개정 감지 {allAlerts}건 — 원문 확인 필요</b>}
          {items.length > 0 && <button type="button" onClick={() => setShowWatch(!showWatch)} className="font-semibold underline-offset-2 hover:underline">{showWatch ? '목록 접기' : '감시 목록 보기'}</button>}
        </div>
        {watch?.error && <p className="mt-1 text-danger">최근 확인 오류: {watch.error}</p>}
        {showWatch && (
          <div className="mt-2 max-h-[220px] overflow-y-auto rounded-md bg-surface scrollbar-thin">
            <table className="w-full text-[12px] text-ink">
              <thead><tr className="border-b border-line text-left text-ink-3"><th className="px-2 py-1 font-semibold">법령·조례</th><th className="font-semibold">공포</th><th className="font-semibold">시행</th><th className="px-2 font-semibold">변화</th></tr></thead>
              <tbody>{items.map((it) => (
                <tr key={it.key} className="border-b border-line last:border-0">
                  <td className="px-2 py-1">{it.name}</td><td className="tabular-nums">{ymd(it.promulgated)}</td><td className="tabular-nums">{ymd(it.effective)}</td>
                  <td className="px-2">{it.changedAt ? <span className="font-semibold text-warn">{it.changedAt.slice(0, 10)} 개정 감지</span> : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[12px] text-ink-3">계산에 쓰는 법·조례 숫자입니다. 2026-12-09 법제처 원문과 대조했습니다. {admin ? '숫자를 고치면 저장 즉시 모든 계산에 반영됩니다. 원문을 다시 확인했으면 [원문 확인함]을 누르세요.' : '숫자는 관리자만 고칠 수 있습니다.'}</p>
      <div className="max-h-[440px] overflow-y-auto rounded-lg border border-line scrollbar-thin">
        {GROUPS.map((g) => (
          <div key={g}>
            <div className="sticky top-0 z-[1] bg-sunken px-3 py-1.5 text-[12px] font-bold text-ink-2">{g}</div>
            {LAW_RULES.filter((r) => r.group === g).map((r) => {
              const p = params(r);
              const checked = checkedOf(r);
              const al = alertsFor(r, checked, watch ?? null);
              const stale = (Date.now() - new Date(checked).getTime()) / 86400_000 > 180;
              const expired = r.until && today() > r.until;
              const isOpen = open === r.id;
              const edited = !!ov[r.id]?.params && Object.keys(ov[r.id]!.params!).length > 0;
              return (
                <div key={r.id} className="border-b border-line last:border-0">
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-sunken/60">
                    <span className={cx('mt-0.5', al.length ? 'text-warn' : 'text-ok')}>{al.length ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <b className="text-[13.5px]">{r.title}</b>
                        {r.until && <span className={cx('rounded px-1.5 text-[11px] font-semibold', expired ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand-ink')}>{expired ? '기한 지남' : `한시 ~${r.until}`}</span>}
                        {al.length > 0 && <span className="rounded bg-warn-soft px-1.5 text-[11px] font-semibold text-warn">개정 감지 {al.length}</span>}
                        {stale && !al.length && <span className="rounded bg-sunken px-1.5 text-[11px] text-ink-3">확인 6개월 지남</span>}
                        {edited && <span className="rounded bg-sunken px-1.5 text-[11px] text-ink-2">관리자 수정</span>}
                      </div>
                      <div className="text-[12.5px] text-ink-2">{r.text(p)}</div>
                      <div className="text-[11.5px] text-ink-3">{r.basis}{r.effective ? ` · 시행 ${r.effective}` : ''} · 확인 {checked}</div>
                    </div>
                    <ChevronDown size={15} className={cx('mt-1 shrink-0 text-ink-3 transition-transform', !isOpen && '-rotate-90')} />
                  </button>
                  {isOpen && (
                    <div className="grid gap-2 bg-sunken/40 px-3 pb-3 pt-1 text-[12.5px]">
                      {r.note && <p className="text-ink-2">{r.note}</p>}
                      {al.map((a) => <p key={a.key} className="font-semibold text-warn">⚠ {a.name}: {ymd(a.promulgated)} 공포 · {ymd(a.effective)} 시행 — 바뀐 내용이 이 숫자에 영향이 있는지 원문을 확인해 주세요</p>)}
                      {r.params.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {r.params.map((x) => (
                            <label key={x.key} className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 text-ink-2">{x.label} <span className="text-ink-3">(기본 {x.value})</span></span>
                              <div className="w-[130px]">{admin ? <NumInput value={p[x.key]} suffix={x.unit} onChange={(n) => setParam(r.id, x.key, n)} /> : <span className="block text-right font-semibold tabular-nums">{p[x.key]}{x.unit}</span>}</div>
                            </label>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">법제처 원문 <ExternalLink size={12} /></a>}
                        <div className="flex-1" />
                        {admin && edited && <Button size="sm" tone="ghost" onClick={() => reset(r.id)}>기본값으로</Button>}
                        {admin && <Button size="sm" onClick={() => confirm(r.id)}><CheckCircle2 size={14} />원문 확인함 (오늘)</Button>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
