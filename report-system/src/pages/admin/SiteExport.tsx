import { Check, Download, FolderArchive, Loader2, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, cx, Input, Progress, Segmented, Select, Spinner } from '../../components/ui';
import { api } from '../../lib/client';
import { formatBytes } from '../../lib/fileTypes';
import { collectSiteExport, downloadSiteZip, EXPORT_KINDS, type ExportKind, type ExportRow } from '../../lib/siteExport';
import type { DataExportLog } from '../../lib/types';
import { todayIso } from '../../lib/week';
import { useStore } from '../../state/store';

/**
 * 현장 자료 내려받기 (관리자만): 현장 → 기간 → 종류를 골라 폴더별 ZIP + 목록.xlsx로 받는다.
 * 서버 원본은 지우지 않는다 (서버와 회사 보관, 두 곳에 남긴다). 받은 기록을 남긴다.
 */

type Period = 'month' | 'last' | '3m' | 'all' | 'custom';
const pad = (n: number) => String(n).padStart(2, '0');
function rangeOf(p: Period, custom: { from: string; to: string }): { from: string | null; to: string | null } {
  const today = todayIso();
  const [y, m] = today.split('-').map(Number);
  const first = (yy: number, mm: number) => { const d = new Date(yy, mm - 1, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; };
  const last = (yy: number, mm: number) => { const d = new Date(yy, mm, 0); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  if (p === 'month') return { from: first(y, m), to: today };
  if (p === 'last') return { from: first(y, m - 1), to: last(y, m - 1) };
  if (p === '3m') return { from: first(y, m - 2), to: today };
  if (p === 'custom') return { from: custom.from || null, to: custom.to || null };
  return { from: null, to: null };
}
const periodText = (r: { from: string | null; to: string | null }) => (r.from || r.to ? `${r.from ?? '처음'} ~ ${r.to ?? '오늘'}` : '전체 기간');

export function SiteExportCard() {
  const { snap, me, toast } = useStore();
  const sites = useMemo(() => (snap ? [...snap.sites].sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort) : []), [snap]);
  const [siteId, setSiteId] = useState('');
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: '', to: todayIso() });
  const [kinds, setKinds] = useState<ExportKind[]>(EXPORT_KINDS.map((k) => k.id));
  const [rows, setRows] = useState<ExportRow[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [logs, setLogs] = useState<DataExportLog[] | null>(null);
  const range = rangeOf(period, custom);
  const site = sites.find((s) => s.id === siteId);

  const loadLogs = () => api.admin.listExports().then(setLogs).catch(() => setLogs([]));
  useEffect(() => { void loadLogs(); }, []);
  // 고른 것이 바뀌면 다시 확인
  useEffect(() => { setRows(null); }, [siteId, period, custom.from, custom.to, kinds]);

  const check = async () => {
    if (!snap || !siteId || !kinds.length) return;
    setChecking(true);
    try { setRows(await collectSiteExport(siteId, range.from, range.to, kinds, snap)); }
    catch (e) { toast(e instanceof Error ? e.message : '자료를 불러오지 못했습니다.', 'error'); }
    finally { setChecking(false); }
  };

  const download = async () => {
    if (!rows?.length || !site) return;
    setProgress({ done: 0, total: rows.length });
    try {
      const fileName = `${site.name}_${range.from || range.to ? `${range.from ?? '처음'}~${range.to ?? todayIso()}` : '전체'}`;
      const r = await downloadSiteZip(rows, { site: site.name, period: periodText(range), by: `${me.name} ${me.title}`.trim(), fileName }, (done, total) => setProgress({ done, total }));
      await api.admin.logExport({ siteId: site.id, from: range.from, to: range.to, kinds, files: r.count, bytes: r.bytes }).catch(() => undefined);
      void loadLogs();
      toast(r.failed ? `${r.count}개를 받았고 ${r.failed}개는 받지 못했습니다 (목록에 표시)` : `${site.name} 자료 ${r.count}개를 받았습니다 (${formatBytes(r.bytes)})`, r.failed ? 'error' : 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : '내려받지 못했습니다.', 'error');
    } finally { setProgress(null); }
  };

  // 사진 크기는 기록이 없어 한 장에 약 350KB로 어림한다
  const estimate = (rows ?? []).reduce((n, r) => n + (r.sizeBytes || 350 * 1024), 0);
  const busy = checking || !!progress;

  return (
    <Card className="mb-6 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-[16px] font-bold"><FolderArchive size={18} className="text-brand" />현장 자료 내려받기 <Badge tone="neutral">관리자만</Badge></h2>
      <p className="mt-1 text-[13px] text-ink-3">현장별 사진·파일을 폴더로 나누고, <b className="text-ink-2">목록.xlsx</b>에 날짜·작성자·그날 보고 내용을 함께 담습니다. 서버 원본은 지우지 않습니다. 받은 기록이 남습니다.</p>

      <div className="mt-4 grid gap-3">
        <label className="grid gap-1 text-[13px] font-semibold">현장
          <Select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="내려받을 현장">
            <option value="">현장을 고르세요</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.archived ? ' (보관함)' : ''}</option>)}
          </Select>
        </label>
        <div className="grid gap-1 text-[13px] font-semibold">기간
          <div className="max-w-full overflow-x-auto scrollbar-thin">
            <Segmented<Period> value={period} onChange={setPeriod} options={[
              { id: 'month', label: '이번 달' }, { id: 'last', label: '지난 달' }, { id: '3m', label: '최근 3개월' }, { id: 'all', label: '전체' }, { id: 'custom', label: '직접' },
            ]} />
          </div>
          {period === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 font-normal">
              <Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="시작일" className="!w-auto" />
              <span className="text-ink-3">~</span>
              <Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="끝일" className="!w-auto" />
            </div>
          )}
          <span className="text-[12.5px] font-normal text-ink-3">{periodText(range)} · 주간보고는 그 기간에 걸친 주차까지</span>
        </div>
        <div className="grid gap-1.5 text-[13px] font-semibold">종류
          <div className="flex flex-wrap gap-1.5 font-normal">
            {EXPORT_KINDS.map((k) => {
              const on = kinds.includes(k.id);
              return (
                <button key={k.id} type="button" aria-pressed={on} onClick={() => setKinds(on ? kinds.filter((x) => x !== k.id) : [...kinds, k.id])}
                  className={cx('rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors', on ? 'border-brand bg-brand-soft text-brand-ink' : 'border-line bg-surface text-ink-3 hover:border-line-strong')}>
                  {on && <Check size={13} className="-ml-0.5 mr-1 inline" />}{k.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={() => void check()} disabled={!siteId || !kinds.length || busy}>{checking ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}자료 확인</Button>
        {rows && (
          <Button tone="primary" onClick={() => void download()} disabled={!rows.length || busy}><Download size={15} />ZIP 내려받기 ({rows.length}개 · 약 {formatBytes(estimate)})</Button>
        )}
      </div>
      {rows && (
        <p className="mt-2 text-[13px] text-ink-2">
          {rows.length ? EXPORT_KINDS.filter((k) => kinds.includes(k.id)).map((k) => `${k.label} ${rows.filter((r) => r.kind === k.id).length}개`).join(' · ') : '이 기간에 받을 자료가 없습니다.'}
        </p>
      )}
      {progress && (
        <div className="mt-3">
          <div className="flex justify-between text-[12.5px] text-ink-3"><span>파일을 받아 묶는 중… (창을 닫지 마세요)</span><span className="tabular">{progress.done} / {progress.total}</span></div>
          <Progress value={progress.total ? (progress.done / progress.total) * 100 : 0} className="mt-1" />
        </div>
      )}

      <div className="mt-5 border-t border-line pt-3">
        <p className="mb-1.5 text-[12.5px] font-bold text-ink-3">최근 내려받은 기록</p>
        {!logs ? <Spinner /> : !logs.length ? <p className="text-[12.5px] text-ink-3">아직 없습니다</p> : (
          <ul className="space-y-1 text-[12.5px]">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap gap-x-2 text-ink-2">
                <span className="tabular text-ink-3">{new Date(new Date(l.createdAt).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')}</span>
                <b>{snap?.members.find((m) => m.id === l.createdBy)?.name ?? '관리자'}</b>
                <span>{sites.find((s) => s.id === l.siteId)?.name ?? '현장'}</span>
                <span className="text-ink-3">{periodText({ from: l.fromDate, to: l.toDate })} · {l.files}개 · {formatBytes(l.bytes)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
