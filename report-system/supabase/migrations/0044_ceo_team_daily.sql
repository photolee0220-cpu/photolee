-- 대표님: 부서원(부서 안 보고) 일일보고 읽기
--  · 이 규칙을 적용한 날부터 쓴 일일보고만. 그 전에 쓴 글은 지금처럼 부서장·관리자·같은 부서만 본다
--  · 읽기만 한다. 피드백은 부서장이 남긴다 (can_review_daily는 그대로)
--  · 부서원 주간보고, 본부장 열람, AI 요약·분석은 바꾸지 않는다
insert into public.app_settings (key, value)
values ('ceo_team_daily_from', to_jsonb(((now() at time zone 'Asia/Seoul')::date)::text)) on conflict (key) do nothing;

create or replace function public.ceo_team_daily(p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_ceo() and p_date >= coalesce((select (value #>> '{}')::date from public.app_settings where key = 'ceo_team_daily_from'), 'infinity'::date)
$$;
revoke all on function public.ceo_team_daily(date) from public, anon;
grant execute on function public.ceo_team_daily(date) to authenticated;

drop policy if exists "read" on public.daily_reports;
create policy "read" on public.daily_reports for select to authenticated
  using (public.can_see_daily(author_id, department_id, internal) or (internal and public.ceo_team_daily(date)));
drop policy if exists "read" on public.daily_photos;
create policy "read" on public.daily_photos for select to authenticated
  using (public.can_see_daily(author_id, department_id, internal) or (internal and public.ceo_team_daily(date)));
drop policy if exists "read" on public.daily_comments;
create policy "read" on public.daily_comments for select to authenticated
  using (author_id = auth.uid() or public.can_see_member_daily(member_id) or public.ceo_team_daily(date));
-- 연차·출장인 사람이 미작성으로 보이지 않게 근무 상태도 함께
drop policy if exists "read" on public.day_status;
create policy "read" on public.day_status for select to authenticated
  using (public.can_see_member_daily(member_id) or public.ceo_team_daily(end_date));
