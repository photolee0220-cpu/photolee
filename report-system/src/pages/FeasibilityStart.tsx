import { Building2, Check, Home, Landmark, Loader2, MapPin, Minus, Search, Store } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button, Card, cx } from '../components/ui';
import { api } from '../lib/client';
import { DEMO_PARCELS } from '../lib/demoFeasibility';
import { PRODUCTS, blankData, type FeasibilityProject, type FeasibilitySettings, type ProductType } from '../lib/feasibility';
import { STEPS, type StepKey, type StepState } from '../lib/feasibilityAuto';
import { analyzeSite } from '../lib/feasibilityAnalyze';
import { useStore } from '../state/store';
import { explainLookup } from './FeasibilityScale';
import { smallInput } from './feasibilityUi';

/**
 * 새 사업 시작 (짓다처럼): 상품을 고르고 주소만 넣으면 → 토지·규모·시세·수지표가 한 번에 채워진다
 *  · 안 되는 단계는 이유를 그 자리에 보여 주고, 가능한 것만 채운다
 */

const ICON: Record<ProductType, ReactNode> = {
  lh: <Landmark size={20} />, sale: <Building2 size={20} />, officetel: <Building2 size={20} />, dosi: <Home size={20} />, retail: <Store size={20} />,
};

export function StartCard({ settings, onCreated }: { settings: FeasibilitySettings; onCreated(p: FeasibilityProject): void }) {
  const { me, toast } = useStore();
  const [product, setProduct] = useState<ProductType>('lh');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Partial<Record<StepKey, { st: StepState; note?: string }>>>({});
  const [why, setWhy] = useState<{ msg: string; tips: string[] } | null>(null);
  const [cands, setCands] = useState<string[]>([]);

  const run = async (query: string, exact = false) => {
    if (!query.trim() || busy) return;
    setBusy(true); setWhy(null); setCands([]); setSteps({});
    try {
      const p = await analyzeSite({ query, exact, product, settings, me: me.id, onStep: (k, st, note) => setSteps((cur) => ({ ...cur, [k]: { st, note } })) });
      toast('사업수지 초안을 만들었습니다. 맨 위 [입력 필요] 2개를 넣으면 결과가 나옵니다.');
      onCreated(p);
    } catch (e) {
      const c = (e as { candidates?: string[] }).candidates;
      const msg = e instanceof Error ? e.message : '찾지 못했습니다.';
      if (c?.length) setCands(c); else setWhy(explainLookup(msg, query));
      setSteps((cur) => ({ ...cur, land: { st: 'skip', note: c?.length ? '주소를 골라 주세요' : '찾지 못함' } }));
    } finally { setBusy(false); }
  };

  const blank = async () => {
    try {
      const p = await api.feasibility.save({ id: '', name: `새 사업 (${PRODUCTS.find((x) => x.id === product)?.label})`, status: 'review', memo: '', data: blankData(null, product, settings), versions: [], createdBy: me.id, createdAt: '', updatedAt: '' });
      onCreated(p);
    } catch (e) { toast(e instanceof Error ? e.message : '만들지 못했습니다.', 'error'); }
  };

  const started = Object.keys(steps).length > 0;
  return (
    <Card className="mb-6 overflow-hidden p-0">
      <div className="px-5 pb-6 pt-7 sm:px-10 sm:pt-9">
        <h2 className="text-center text-[24px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[30px]">
          주소만 넣으면, <span className="text-brand">사업수지 초안</span>이 나옵니다.
        </h2>
        <p className="mt-2 text-center text-[13.5px] text-ink-3">공공데이터(토지·건물·실거래)와 법규로 계산할 수 있는 칸을 채웁니다. 건물 용도(도시형·오피스텔·아파트·근생)와 층수는 다음 [규모·토지]에서 고릅니다.</p>

        <div className="mx-auto mt-6 max-w-[760px]">
          <p className="mb-2 text-[12.5px] font-semibold text-ink-3">사업 유형</p>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="사업 유형">
            {PRODUCTS.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={product === p.id} onClick={() => setProduct(p.id)}
                className={cx('relative rounded-xl border px-3 py-3 text-left transition-colors',
                  product === p.id ? 'border-brand bg-brand-soft/60 ring-2 ring-brand/20' : 'border-line bg-surface hover:border-line-strong')}>
                <span className={cx('mb-1.5 flex h-8 w-8 items-center justify-center rounded-lg', product === p.id ? 'bg-brand text-on-brand' : 'bg-sunken text-ink-2')}>{ICON[p.id]}</span>
                <span className={cx('block text-[14px] font-bold', product === p.id && 'text-brand-ink')}>{p.label}</span>
                <span className="block text-[11.5px] text-ink-3">{p.desc}</span>
                {product === p.id && <Check size={15} className="absolute right-2.5 top-2.5 text-brand" />}
              </button>
            ))}
          </div>

          <form className="mt-4 flex flex-col gap-2 rounded-2xl border border-brand/40 bg-surface p-2 shadow-card sm:flex-row" onSubmit={(e) => { e.preventDefault(); void run(q); }}>
            <div className="relative flex-1">
              <MapPin size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="지번 또는 도로명 주소 (시·구까지, 예: 안산시 단원구 와동 123-4)"
                className={cx(smallInput, '!h-12 border-0 pl-10 text-[15px] focus:ring-0')} aria-label="주소" />
            </div>
            <Button tone="primary" type="submit" disabled={busy || !q.trim()} className="!h-12 !px-5 text-[15px]">{busy ? <Loader2 size={17} className="animate-spin" /> : <Search size={17} />}분석 시작</Button>
          </form>
          {api.mode === 'demo' && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
              <span>예시:</span>
              {DEMO_PARCELS.map((p) => <button key={p.label} type="button" onClick={() => { setQ(p.label); void run(p.label); }} className="rounded-full border border-line bg-surface px-2.5 py-1 hover:border-line-strong hover:text-ink">{p.label}</button>)}
            </div>
          )}

          {why && (
            <div role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger-soft/60 p-3 text-[13px]">
              <p className="font-semibold text-danger">찾지 못했습니다: {why.msg}</p>
              {why.tips.length > 0 && <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2">{why.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
            </div>
          )}
          {cands.length > 0 && (
            <div className="mt-3 rounded-lg border border-warn/40 bg-warn-soft/50 p-3">
              <p className="mb-2 text-[13px] font-semibold">어느 주소인가요?</p>
              <div className="flex flex-wrap gap-1.5">
                {cands.map((c) => <button key={c} type="button" onClick={() => { setQ(c); void run(c, true); }} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] hover:border-brand hover:text-brand">{c}</button>)}
              </div>
            </div>
          )}

          {started && (
            <ol className="mt-4 grid gap-1.5 rounded-xl bg-sunken p-3 text-[13px]" aria-live="polite">
              {STEPS.map((s) => {
                const v = steps[s.key];
                return (
                  <li key={s.key} className="flex items-center gap-2">
                    <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-full', v?.st === 'ok' ? 'bg-ok text-white' : v?.st === 'skip' ? 'bg-warn text-white' : v?.st === 'run' ? 'text-brand' : 'bg-line text-ink-3')}>
                      {v?.st === 'ok' ? <Check size={12} /> : v?.st === 'skip' ? <Minus size={12} /> : v?.st === 'run' ? <Loader2 size={14} className="animate-spin" /> : null}
                    </span>
                    <span className={cx(!v && 'text-ink-3')}>{s.label}</span>
                    {v?.note && <span className="truncate text-[12px] text-ink-3">· {v.note}</span>}
                  </li>
                );
              })}
            </ol>
          )}
          <p className="mt-3 text-center text-[12px] text-ink-3">
            주소 없이 숫자만 넣고 싶으면 <button type="button" onClick={() => void blank()} className="font-semibold text-brand underline-offset-2 hover:underline">빈 수지표로 시작</button>
          </p>
        </div>
      </div>
    </Card>
  );
}
