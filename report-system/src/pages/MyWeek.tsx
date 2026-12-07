import { CalendarClock, Check, ChevronDown, ChevronRight, ChevronsDownUp, Download, FileText, Lock, MessageSquareText, UserRoundCheck } from 'lucide-react';
import { stripMarks } from '../lib/marks';
import { useMemo, useState } from 'react';
import { isWeekLocked, writesTeamWeekly } from '../lib/access';
import { DeadlineBadge, PageHeader, WeekSwitcher } from '../components/AppShell';
import { PendingFeedbackBanner } from '../components/PendingFeedback';
import { ReportNotice } from '../components/ReportNotice';
import { AttachmentList, attachmentsFor, FileCount } from '../components/Attachments';
import { DirectiveBox, EntryEditor, Feedback, SectionEditor, TextBlock } from '../components/editors';
import { dueInfo } from '../components/SiteCard';
import { Badge, Button, cx, Progress, Segmented, Spinner, StageChip } from '../components/ui';
import {
  commentsFor, has, isCompleted, memberDirective, personEntry, siteDirective, siteEntry, visibleSites,
} from '../lib/derive';
import { isBuildStage, type Site } from '../lib/types';
import { relativeTime, weekLabel } from '../lib/week';
import { useStore } from '../state/store';
import { useExport } from './useExport';
import { PhotoCount, PhotoStrip } from '../components/Photos';
import { MemoPanel } from '../components/MemoPanel';
import { previewOn } from '../lib/preview';

type Filter = 'all' | 'directive' | 'todo';
type Tab = 'sites' | 'report';

export function MyWeek() {
  const { snap, me, weekId, saveEntry, setView } = useStore();
  const exportWeek = useExport();
  const [filter, setFilter] = useState<Filter>('all');
  const [tab, setTab] = useState<Tab>('sites');
  const [openSites, setOpenSites] = useState<Set<string>>(() => new Set());
  // 메모를 보고에 넣으면 보고 칸을 새 내용으로 다시 연다
  const [bump, setBump] = useState(0);
  const dept = snap?.departments.find((d) => d.id === me.departmentId);
  const sites = useMemo(() => (snap ? visibleSites(snap) : []), [snap]);
  if (!snap || !dept) return <div className="flex justify-center py-20"><Spinner /></div>;

  const mine = personEntry(snap.entries, me.id);
  // 부서원 주간보고: 부서장에게만 보이는 개인 업무 진행사항 한 칸만 쓴다
  const team = writesTeamWeekly(me, snap.departments);
  const head = team ? snap.members.find((m) => m.id === dept.headId) : undefined;
  const siteWriter = dept.writesSites && !team;
  const locked = isWeekLocked(me, weekId);
  const writtenSites = sites.filter((s) => has(siteEntry(snap.entries, s.id, dept.id)?.content));

  const filtered = sites.filter((s) => {
    if (filter === 'directive') return has(siteDirective(snap.directives, s.id)?.content);
    if (filter === 'todo') return !has(siteEntry(snap.entries, s.id, dept.id)?.content);
    return true;
  });

  const personal = (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[16px] font-bold">{siteWriter ? '부서 업무보고' : '이번 주 업무 진행사항'}</h2>
        {has(mine?.content) ? <Badge tone="brand">작성</Badge> : <Badge>미작성</Badge>}
      </div>
      <div className="space-y-3">
        <DirectiveBox value={memberDirective(snap.directives, me.id)?.content ?? ''} editable={false} onSave={async () => undefined} hideWhenEmpty={siteWriter || team}
          directive={memberDirective(snap.directives, me.id)} />
        {locked ? (
          <EntryEditor key={`${weekId}-me`} value={mine?.content ?? ''} editable={false} prevContent={personEntry(snap.prevEntries, me.id)?.content} onSave={async () => undefined} />
        ) : (
          <SectionEditor
            key={`${weekId}-me-${bump}`}
            value={mine?.content ?? ''}
            prevContent={personEntry(snap.prevEntries, me.id)?.content}
            placeholder={'1. 진행한 일\n2. 다음 주 예정\n3. 협조가 필요한 일'}
            meta={mine && has(mine.content) ? `${relativeTime(mine.updatedAt)} 저장` : '입력하면 자동으로 저장됩니다'}
            onSave={(content) => saveEntry({ weekId, kind: 'dept', siteId: null, departmentId: dept.id, authorId: me.id, content })}
          />
        )}
        {!locked && <ReportNotice />}
        {!team && <AttachmentList target={{ kind: 'dept', siteId: null, departmentId: dept.id, authorId: me.id }} editable={!locked} />}
        <Feedback entry={mine} />
      </div>
    </section>
  );

  return (
    <div className="mx-auto max-w-[920px]">
      <PageHeader title={team ? '주간보고' : '이번 주 작성'} right={<>
        <WeekSwitcher />
        {!team && <Button size="sm" onClick={() => setView('report')}><FileText size={15} />보고 화면</Button>}
        {!team && <Button size="sm" onClick={() => exportWeek(snap)}><Download size={15} />엑셀</Button>}
      </>}>
        <DeadlineBadge />
        <Badge tone="neutral" className="!py-1">{dept.name}</Badge>
      </PageHeader>

      {locked && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-line-strong bg-sunken px-4 py-3 text-[13.5px] font-semibold text-ink-2">
          <Lock size={16} className="shrink-0" />지난 주차 보고입니다. 내용은 볼 수만 있고, 고칠 내용이 있으면 관리자에게 요청해 주세요.
        </div>
      )}

      {team && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-[13.5px] text-ink-2 shadow-card">
          <UserRoundCheck size={17} className="shrink-0 text-brand" />
          <span>이 주간보고는 <b className="text-ink">부서장{head ? ` ${head.name} ${head.title}` : ''}</b>에게만 보입니다 (대표님 화면에는 나오지 않음)</span>
        </div>
      )}

      <PendingFeedbackBanner />

      {!siteWriter && personal}

      {siteWriter && (
        <div role="tablist" className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-sunken p-1">
          {([
            ['sites', '현장별 보고', `${writtenSites.length}/${sites.length}`],
            ['report', '부서 업무보고', has(mine?.content) ? '작성' : '미작성'],
          ] as const).map(([id, label, sub]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={cx('flex h-11 items-center justify-center gap-2 rounded-lg text-[14.5px] font-bold transition-colors',
                tab === id ? 'bg-surface text-ink shadow-card' : 'text-ink-3 hover:text-ink')}>
              {label}<span className={cx('text-[12px] font-semibold', tab === id ? 'text-brand-ink' : 'text-ink-3')}>{sub}</span>
            </button>
          ))}
        </div>
      )}

      {siteWriter && tab === 'report' && personal}

      {siteWriter && tab === 'sites' && (
        <>
          <div className="mb-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-bold">작성 진행</span>
              <span className="tabular text-ink-3"><b className="text-ink">{writtenSites.length}</b> / {sites.length}곳 작성</span>
            </div>
            <Progress value={sites.length ? (writtenSites.length / sites.length) * 100 : 0} className="mt-2" />
          </div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented<Filter> value={filter} onChange={setFilter} options={[
              { id: 'all', label: '전체' },
              { id: 'directive', label: '지시 있는 현장' },
              { id: 'todo', label: '아직 안 쓴 현장' },
            ]} />
            {openSites.size > 0 && (
              <Button size="sm" tone="ghost" onClick={() => setOpenSites(new Set())}><ChevronsDownUp size={15} />모두 접기</Button>
            )}
          </div>
          <p className="mb-1 text-[12.5px] text-ink-3">현장 이름을 누르면 작성 칸이 열립니다. 우리 부서가 맡은 현장만 쓰면 됩니다.</p>
          {!locked && <ReportNotice className="mb-4" />}
          <div className="space-y-6">
            {snap.stages.map((st) => {
              const list = filtered.filter((s) => s.stage === st.id);
              if (!list.length) return null;
              return (
                <section key={st.id}>
                  <h3 className="mb-2 text-[14px] font-bold text-ink-2">{st.label} <span className="text-ink-3">{list.length}</span></h3>
                  <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                    {list.map((s, i) => (
                      <SiteWriteRow key={s.id} site={s} deptId={dept.id} first={i === 0} open={openSites.has(s.id)}
                        onToggle={() => setOpenSites((prev) => {
                          const next = new Set(prev);
                          if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                          return next;
                        })} />
                    ))}
                  </div>
                </section>
              );
            })}
            {!filtered.length && <p className="py-8 text-center text-[13px] text-ink-3">해당하는 현장이 없습니다.</p>}
          </div>

        </>
      )}

      {previewOn() && (
        <MemoPanel className="mt-6" insertLabel={siteWriter ? '부서 업무보고에 넣기' : '이번 주 보고에 넣기'}
          onInsert={locked ? undefined : async (text) => {
            const cur = (mine?.content ?? '').trimEnd();
            await saveEntry({ weekId, kind: 'dept', siteId: null, departmentId: dept.id, authorId: me.id, content: cur ? `${cur}\n${text}` : text });
            setBump((n) => n + 1);
            if (siteWriter) setTab('report');
          }} />
      )}

      <p className="mt-8 text-center text-[12px] text-ink-3">{weekLabel(weekId)} · 입력한 내용은 자동 저장되며 마감 후에도 고칠 수 있습니다</p>
    </div>
  );
}

function SiteWriteRow({ site, deptId, open, onToggle, first }: { site: Site; deptId: string; open: boolean; onToggle(): void; first: boolean }) {
  const { snap, me, weekId, saveEntry, openDrawer } = useStore();
  const locked = isWeekLocked(me, weekId);
  if (!snap) return null;
  const e = siteEntry(snap.entries, site.id, deptId);
  const directive = siteDirective(snap.directives, site.id);
  const prev = siteEntry(snap.prevEntries, site.id, deptId);
  const due = dueInfo(site);
  const written = has(e?.content);
  const unacked = commentsFor(snap.comments, e?.id).filter((c) => !c.acknowledgedAt).length;
  const photoCount = snap.photos.filter((p) => p.siteId === site.id && p.departmentId === deptId).length;
  const target = { kind: 'site' as const, siteId: site.id, departmentId: deptId, authorId: null };
  const fileCount = attachmentsFor(snap.attachments, target).length;
  const preview = written ? stripMarks(e!.content.split('\n').find((l) => l.trim()) ?? '') : undefined;

  return (
    <article className={cx(!first && 'border-t border-line', open && 'bg-sunken/40')}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-sunken/60">
        <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          written ? 'bg-brand text-on-brand' : 'border-2 border-line-strong')}>
          {written && <Check size={14} strokeWidth={3} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] font-bold">{site.name}</span>
            {has(directive?.content) && <Badge tone="note">지시</Badge>}
            {unacked > 0 && <Badge tone="brand"><MessageSquareText size={11} />피드백 {unacked}</Badge>}
            <PhotoCount count={photoCount} />
            <FileCount count={fileCount} />
          </div>
          {!open && preview && <p className="mt-0.5 truncate text-[12.5px] text-ink-3">{preview}</p>}
        </div>
        <span className={cx('shrink-0 text-[12.5px] font-semibold', written ? 'text-brand-ink' : 'text-ink-3')}>{written ? '작성' : '미작성'}</span>
        <ChevronDown size={18} className={cx('shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 pt-1 sm:pl-[52px]">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-ink-3">
            <StageChip stage={site.stage} />
            {(site.process || site.note) && <span>{site.process || site.note}</span>}
            {!(isBuildStage(site.stage) && isCompleted(site)) && <span className="inline-flex items-center gap-1"><CalendarClock size={12} />{due.label}</span>}
            {site.progress != null && <span className="font-semibold text-ink-2">공정 {site.progress}%</span>}
            <button type="button" onClick={() => openDrawer({ type: 'site', id: site.id })}
              className="ml-auto inline-flex items-center gap-0.5 font-semibold text-brand-ink hover:underline">
              현장 전체 보기<ChevronRight size={14} />
            </button>
          </p>
          {has(directive?.content) && <DirectiveBox value={directive!.content} editable={false} onSave={async () => undefined} directive={directive} />}
          <EntryEditor
            key={`${weekId}-${site.id}`}
            compact
            value={e?.content ?? ''}
            editable={!locked}
            prevContent={prev?.content}
            onSave={(content) => saveEntry({ weekId, kind: 'site', siteId: site.id, departmentId: deptId, authorId: null, content })}
          />
          {has(prev?.content) && written && (
            <details className="text-[13px]">
              <summary className="cursor-pointer font-semibold text-ink-3">지난주에 쓴 내용</summary>
              <TextBlock text={prev!.content} className="mt-1.5 !text-[13px] text-ink-2" />
            </details>
          )}
          <PhotoStrip siteId={site.id} departmentId={deptId} editable={!locked} />
          <AttachmentList target={target} editable={!locked} />
          <Feedback entry={e} />
        </div>
      )}
    </article>
  );
}
