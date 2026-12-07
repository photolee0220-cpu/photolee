-- 현장 자료 내려받기 (관리자만): 현장 채팅방 사진·파일을 모으고, 누가 언제 무엇을 받았는지 남긴다

-- 현장 채팅방의 파일이 붙은 메시지 (관리자는 방 인원이 아니어도 볼 수 있게, 지운·가린 메시지는 뺀다)
create or replace function public.admin_site_chat(p_site uuid, p_from date, p_to date)
returns setof public.chat_messages
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  return query
    select m.* from public.chat_messages m join public.chat_rooms r on r.id = m.room_id
    where r.kind = 'site' and r.site_id = p_site
      and not m.deleted and m.hidden_at is null
      and jsonb_array_length(m.attachments) > 0
      and (p_from is null or (m.created_at at time zone 'Asia/Seoul')::date >= p_from)
      and (p_to is null or (m.created_at at time zone 'Asia/Seoul')::date <= p_to)
    order by m.created_at;
end $$;

-- 내려받기 기록
create table if not exists public.data_exports (
  id bigserial primary key,
  created_by uuid references public.members (id) on delete set null default auth.uid(),
  site_id uuid references public.sites (id) on delete set null,
  from_date date,
  to_date date,
  kinds text[] not null default '{}',
  files int not null default 0,
  bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
alter table public.data_exports enable row level security;
drop policy if exists "admin read" on public.data_exports;
create policy "admin read" on public.data_exports for select to authenticated using (public.is_admin());

create or replace function public.log_data_export(p_site uuid, p_from date, p_to date, p_kinds text[], p_files int, p_bytes bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  insert into public.data_exports (site_id, from_date, to_date, kinds, files, bytes)
  values (p_site, p_from, p_to, coalesce(p_kinds, '{}'), greatest(coalesce(p_files, 0), 0), greatest(coalesce(p_bytes, 0), 0));
end $$;

revoke all on function public.admin_site_chat(uuid, date, date), public.log_data_export(uuid, date, date, text[], int, bigint) from public, anon;
grant execute on function public.admin_site_chat(uuid, date, date), public.log_data_export(uuid, date, date, text[], int, bigint) to authenticated;
