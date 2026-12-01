import { Eye } from 'lucide-react';
import { useState } from 'react';
import { PageHeader, WeekSwitcher } from '../components/AppShell';
import { AttachmentList } from '../components/Attachments';
import { PhotoStrip } from '../components/Photos';
import { RichLines } from '../components/RichText';
import { Avatar, Card, cx, Empty, Spinner } from '../components/ui';
import { activeDepartments, byId, has, memberOrder, visibleSites } from '../lib/derive';
import type { Department, Entry, Snapshot } from '../lib/types';
import { relativeTime } from '../lib/week';
import { useStore } from '../state/store';

/** 그 부서가 이번 주 실제로 쓴 보고 (내용이 있는 현장 칸 + 부서 업무보고) */
function reportsOf(snap: Snapshot, dept: Department) {
  const order = new Map(visibleSites(snap).map((s, i) => [s.id, i]));
  const filled = (e: Entry) => e.departmentId === dept.id && has(e.content);
  const site = snap.entries.filter((e) => e.kind === 'site' && filled(e)).sort((a, b) => (order.get(a.siteId ?? '') ?? 999) - (order.get(b.siteId ?? '') ?? 999));
  // 부서 업무보고는 사람 순서(관리자가 정한 순서)대로
  const rank = new Map([...snap.members].sort(memberOrder(snap.departments)).map((m, i) => [m.id, i]));
  const own = snap.entries.filter((e) => e.kind === 'dept' && filled(e)).sort((a, b) => (rank.get(a.authorId ?? '') ?? 1e6) - (rank.get(b.authorId ?? '') ?? 1e6));
  return { site, own, count: site.length + own.length };
}

/** 협력 부서로 지정된 부서의 보고를 읽기 전용으로 본다: 부서를 고르면 그 부서가 실제로 보고한 것만 */
export function Shared() {
  const { snap, me } = useStore();
  const [pick, setPick] = useState<string | null>(null);
  if (!snap) return <div className="flex justify-center py-20"><Spinner /></div>;
  const targets = snap.grants.filter((g) => g.viewerDepartmentId === me.departmentId).map((g) => g.targetDepartmentId);
  // 부서 버튼은 관리자가 정한 부서 순서대로
  const depts = activeDepartments(snap).filter((d) => targets.includes(d.id));
  // 처음에는 이번 주 보고가 있는 부서부터
  const dept = depts.find((d) => d.id === pick) ?? depts.find((d) => reportsOf(snap, d).count > 0) ?? depts[0];
  const members = byId(snap.members);
  const sites = byId(snap.sites);

  return (
    <div className="mx-auto max-w-[1000px]">
      <PageHeader title="함께 보는 부서" right={<WeekSwitcher />}>
        <span className="flex items-center gap-1.5 text-[12.5px] text-ink-3"><Eye size={13} />관리자가 지정한 협력 부서가 이번 주 실제로 보고한 내용만 보입니다 (보기 전용)</span>
      </PageHeader>
      {!depts.length ? <Empty title="지정된 협력 부서가 없습니다">필요하면 관리자에게 요청하세요.</Empty> : (
        <>
          <div className="mb-5 flex flex-wrap gap-1.5">
            {depts.map((d) => {
              const n = reportsOf(snap, d).count;
              return (
                <button key={d.id} onClick={() => setPick(d.id)}
                  className={cx('rounded-full px-4 py-1.5 text-[14px] font-semibold', d.id === dept?.id ? 'bg-ink text-bg' : 'bg-sunken text-ink-2 hover:text-ink')}>
                  {d.name} <span className={cx('ml-0.5 text-[12.5px]', d.id === dept?.id ? 'text-bg/70' : 'text-ink-3')}>{n}</span>
                </button>
              );
            })}
          </div>
          {dept && <DeptReports snap={snap} dept={dept} members={members} sites={sites} />}
        </>
      )}
    </div>
  );
}

function DeptReports({ snap, dept, members, sites }: { snap: Snapshot; dept: Department; members: ReturnType<typeof byId<Snapshot['members'][number]>>; sites: ReturnType<typeof byId<Snapshot['sites'][number]>> }) {
  const { site, own } = reportsOf(snap, dept);
  if (!site.length && !own.length) return <Empty title={`${dept.name}의 이번 주 보고가 없습니다`}>위쪽에서 주를 바꾸면 지난 보고를 볼 수 있습니다.</Empty>;
  const who = (e: Entry) => (e.writers?.length ? e.writers : [e.updatedBy ?? e.authorId]).filter(Boolean).map((id) => members.get(id!)?.name).filter(Boolean).join(', ');
  return (
    <div className="space-y-6">
      {site.length > 0 && (
        <section>
          <h2 className="mb-2.5 text-[15px] font-bold">현장별 보고 <span className="font-semibold text-ink-3">{site.length}곳</span></h2>
          <div className="space-y-3">
            {site.map((e) => (
              <Card key={e.id} className="p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <p className="text-[15px] font-bold">{sites.get(e.siteId ?? '')?.name ?? '현장'}</p>
                  <span className="text-[12px] text-ink-3">{who(e)}{e.updatedAt ? ` · ${relativeTime(e.updatedAt)}` : ''}</span>
                </div>
                <p className="whitespace-pre-wrap text-[14px] leading-[1.75]"><RichLines text={e.content} /></p>
                {e.siteId && <div className="mt-2"><PhotoStrip siteId={e.siteId} departmentId={dept.id} editable={false} /></div>}
                <AttachmentList target={{ kind: 'site', siteId: e.siteId, departmentId: dept.id, authorId: null }} editable={false} className="mt-2" />
              </Card>
            ))}
          </div>
        </section>
      )}
      {own.length > 0 && (
        <section>
          <h2 className="mb-2.5 text-[15px] font-bold">부서 업무보고 <span className="font-semibold text-ink-3">{own.length}명</span></h2>
          <div className="space-y-3">
            {own.map((e) => {
              const m = members.get(e.authorId ?? '');
              return (
                <Card key={e.id} className="p-4">
                  <div className="mb-2 flex items-center gap-2">
                    {m && <Avatar id={m.id} name={m.name} size={26} />}
                    <p className="text-[14.5px] font-bold">{m?.name ?? ''} <span className="font-normal text-ink-3">{m?.title}</span></p>
                    <span className="text-[12px] text-ink-3">{e.updatedAt ? relativeTime(e.updatedAt) : ''}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-[14px] leading-[1.75]"><RichLines text={e.content} /></p>
                  <AttachmentList target={{ kind: 'dept', siteId: null, departmentId: dept.id, authorId: e.authorId }} editable={false} className="mt-2" />
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
