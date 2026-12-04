-- 사업성 검토: 대표님도 자동으로 보지 않는다. 관리자 + 관리자가 지정한 사람만 (대표님도 지정하면 보인다)
create or replace function public.can_feasibility() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.members m where m.id = auth.uid() and m.active
      and coalesce((select value->'memberIds' from public.app_settings where key = 'feasibility_access'), '[]'::jsonb) ? m.id::text)
$$;
revoke all on function public.can_feasibility() from public, anon;
grant execute on function public.can_feasibility() to authenticated;
