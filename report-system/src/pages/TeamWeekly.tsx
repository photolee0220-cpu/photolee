import { CalendarClock } from 'lucide-react';
import { DiffText } from '../components/DiffText';
import { Feedback } from '../components/editors';
import { Avatar, Badge, Card, Empty, Progress } from '../components/ui';
import { writesTeamWeekly } from '../lib/access';
import { has, memberOrder, personEntry } from '../lib/derive';
import type { Department } from '../lib/types';
import { relativeTime, weekLabel } from '../lib/week';
import { useStore } from '../state/store';

/**
 * 부서장: 부서원 주간보고 (부서 안 보고 부서에서 관리자가 '부서원 주간보고'를 켠 경우)
 *  · 부서장만 본다. 대표님·본부장 화면, AI 요약에는 나오지 않는다
 *  · 부서장이 피드백을 남기면 부서원에게 알림이 가고, 부서원이 [확인했습니다]로 답한다
 */
export function TeamWeekly({ dept }: { dept: Department }) {
  const { snap, weekId } = useStore();
  if (!snap) return null;
  const people = snap.members.filter((m) => m.departmentId === dept.id && writesTeamWeekly(m, snap.departments)).sort(memberOrder(snap.departments));
  if (!people.length) return <Empty title="주간보고를 쓰는 부서원이 없습니다">관리자 페이지 → 인원에서 부서원의 '주간보고 작성 대상'이 켜져 있는지 확인해 주세요.</Empty>;
  const written = people.filter((m) => has(personEntry(snap.entries, m.id)?.content)).length;

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between text-[13px]">
          <span className="font-bold">{weekLabel(weekId)} 작성</span>
          <span className="tabular text-ink-3"><b className="text-ink">{written}</b> / {people.length}명</span>
        </div>
        <Progress value={(written / people.length) * 100} className="mt-2" />
        <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-ink-3"><CalendarClock size={13} />마감은 다른 직원과 같이 토요일 오전 10시입니다 (안 쓴 부서원에게 마감 알림이 갑니다)</p>
      </Card>
      {people.map((m) => {
        const e = personEntry(snap.entries, m.id);
        const ok = has(e?.content);
        return (
          <Card key={m.id} className="p-4 sm:p-5">
            <div className="mb-2.5 flex items-center gap-2.5">
              <Avatar id={m.id} name={m.name} size={32} muted={!ok} />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate font-bold">{m.name} <span className="font-medium text-ink-3">{m.title}</span></p>
                <p className="text-[12px] text-ink-3">{ok ? `${relativeTime(e!.updatedAt)} 수정` : '아직 작성하지 않았습니다'}</p>
              </div>
              {ok ? <Badge tone="brand">작성</Badge> : <Badge tone="warn">미작성</Badge>}
            </div>
            {ok && <DiffText text={e!.content} prev={personEntry(snap.prevEntries, m.id)?.content} className="text-ink-2 [&_p]:text-[13.5px] [&_p]:leading-[1.65]" />}
            <Feedback entry={e} />
          </Card>
        );
      })}
    </div>
  );
}
