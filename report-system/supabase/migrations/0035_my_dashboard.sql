-- 직원 '내 대시보드': 카드 켜기·끄기와 순서를 사람별로 저장한다 (본인만 바꾼다)
alter table public.members add column if not exists dashboard jsonb;

create or replace function public.save_my_dashboard(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p is not null and (jsonb_typeof(p) <> 'object' or length(p::text) > 2000) then
    raise exception '화면 설정 값이 맞지 않습니다.';
  end if;
  update public.members set dashboard = p where id = auth.uid();
end $$;

revoke all on function public.save_my_dashboard(jsonb) from public, anon;
grant execute on function public.save_my_dashboard(jsonb) to authenticated;
