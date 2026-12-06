-- 사업성 검토 개편: 설정을 통째로 저장 (판정 기준·항목 기본값·자금 구조·시공 이익률·뉴스 키워드)
--  · 사업성 검토를 쓰는 사람 누구나 바꿀 수 있다 · '볼 수 있는 사람'만은 관리자만
create or replace function public.save_feasibility_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_feasibility() then raise exception '사업성 검토는 지정된 사람만 쓸 수 있습니다.'; end if;
  if jsonb_typeof(p) <> 'object' or octet_length(p::text) > 200000 then raise exception '설정 값이 올바르지 않습니다.'; end if;
  insert into public.feasibility_config (id, value, updated_at)
  values (1, (p - 'memberIds') || jsonb_build_object('good', coalesce((p->>'good')::numeric, 7), 'low', coalesce((p->>'low')::numeric, 3)), now())
  on conflict (id) do update set value = excluded.value, updated_at = now();
  if public.is_admin() and p ? 'memberIds' then
    insert into public.app_settings (key, value, updated_at) values ('feasibility_access', jsonb_build_object('memberIds', coalesce(p->'memberIds', '[]'::jsonb)), now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end $$;
revoke all on function public.save_feasibility_settings(jsonb) from public, anon;
grant execute on function public.save_feasibility_settings(jsonb) to authenticated;
