-- 부서 안 보고: 다른 부서 사람을 부서장으로 정해도 부서원 일일보고가 보이게
--  · 전에는 부서원 보고를 '같은 부서 사람'과 관리자만 볼 수 있었다 → 부서장이 다른 부서이면 미작성으로 보였다
--  · 부서장은 언제나 자기가 맡은 부서의 일일보고(근무 상태·피드백·사진 포함)를 본다

create or replace function public.can_see_daily(p_author uuid, p_dept uuid, p_internal boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    p_author = auth.uid()
      or exists (select 1 from public.departments d where d.id = p_dept and d.head_id = auth.uid())
      or (p_internal and (public.is_admin() or p_dept = public.my_department()))
      or (not p_internal and public.can_view_dept(p_dept)),
    false)
$$;

-- 부서 안 보고를 켜거나 끄면, 오늘 이미 쓴 그 부서 일일보고의 표시(부서 안/대표님 쪽)도 맞춘다
create or replace function public.sync_daily_internal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.internal_report is distinct from old.internal_report or new.head_id is distinct from old.head_id then
    update public.daily_reports r set internal = public.is_internal_member(r.author_id)
      where r.department_id = new.id and r.date = public.today_kst();
    update public.daily_photos p set internal = public.is_internal_member(p.author_id)
      where p.department_id = new.id and p.date = public.today_kst();
  end if;
  return new;
end $$;

drop trigger if exists departments_sync_daily_internal on public.departments;
create trigger departments_sync_daily_internal after update on public.departments
  for each row execute function public.sync_daily_internal();
