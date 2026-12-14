import type { DashboardPrefs, Member } from './types';

/**
 * 내 화면 설정(대시보드 카드 · 뉴스 관심 항목)을 한 곳에 들고 있는다
 *  · 대시보드와 뉴스 화면이 따로 저장해도 서로의 값을 덮어쓰지 않게 한다 (서버에는 한 덩어리로 저장)
 */
let cache: DashboardPrefs | null | undefined;

export function myPrefs(me: Member, members?: Member[]): DashboardPrefs | null {
  if (cache !== undefined) return cache;
  return members?.find((m) => m.id === me.id)?.dashboard ?? me.dashboard ?? null;
}

/** 바꾼 부분만 합쳐서 기억하고, 합친 전체를 돌려준다 (그대로 서버에 저장하면 된다) */
export function mergePrefs(me: Member, members: Member[] | undefined, patch: Partial<DashboardPrefs> | null): DashboardPrefs | null {
  const base = myPrefs(me, members);
  if (patch === null) {
    // 대시보드 '기본으로': 카드만 기본으로 돌리고 뉴스 관심 항목은 둔다
    cache = base?.newsTopics?.length || base?.newsPush ? { order: [], hidden: [], newsTopics: base.newsTopics, newsPush: base.newsPush } : null;
    return cache;
  }
  cache = { order: base?.order ?? [], hidden: base?.hidden ?? [], ...(base ?? {}), ...patch };
  return cache;
}
