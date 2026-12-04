-- 사업성 검토 (시행): 사업지별 매출·지출·손익 개략. 계산은 화면에서 정해진 공식으로만 한다 (AI 없음)
--  · 볼 수 있는 사람: 대표님·관리자·관리자가 지정한 사람 (app_settings 'feasibility_access'.memberIds)
--  · 토지가·수지 같은 민감 정보라 다른 직원은 표 자체를 읽을 수 없다
--  · 표준 단가 틀·판정 기준은 feasibility_config (볼 수 있는 사람만 읽고 쓴다, 사람 지정은 관리자만)

create or replace function public.can_feasibility() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_ceo() or public.is_admin() or exists (
    select 1 from public.members m where m.id = auth.uid() and m.active
      and coalesce((select value->'memberIds' from public.app_settings where key = 'feasibility_access'), '[]'::jsonb) ? m.id::text)
$$;

create table public.feasibility_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  status text not null default 'review' check (status in ('review', 'go', 'hold', 'drop')),
  memo text not null default '',
  data jsonb not null default '{}',
  versions jsonb not null default '[]',
  created_by uuid default auth.uid() references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.feasibility_projects enable row level security;
create policy "feasibility" on public.feasibility_projects for all to authenticated
  using (public.can_feasibility()) with check (public.can_feasibility());

create table public.feasibility_config (
  id int primary key default 1 check (id = 1),
  value jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.feasibility_config enable row level security;
create policy "read" on public.feasibility_config for select to authenticated using (public.can_feasibility());

-- 설정 저장: 판정 기준·표준 틀은 볼 수 있는 사람 누구나, 사람 지정은 관리자만
create or replace function public.save_feasibility_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_feasibility() then raise exception '사업성 검토는 지정된 사람만 쓸 수 있습니다.'; end if;
  insert into public.feasibility_config (id, value, updated_at)
  values (1, jsonb_build_object('good', coalesce((p->>'good')::numeric, 7), 'low', coalesce((p->>'low')::numeric, 3), 'template', p->'template'), now())
  on conflict (id) do update set value = excluded.value, updated_at = now();
  if public.is_admin() and p ? 'memberIds' then
    insert into public.app_settings (key, value, updated_at) values ('feasibility_access', jsonb_build_object('memberIds', coalesce(p->'memberIds', '[]'::jsonb)), now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end $$;

revoke all on function public.can_feasibility(), public.save_feasibility_settings(jsonb) from public, anon;
grant execute on function public.can_feasibility(), public.save_feasibility_settings(jsonb) to authenticated;

-- 백업 v6: 사업성 검토도 함께 (백업은 관리자만 받는다)
create or replace function public.make_backup(p_kind text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  doc jsonb;
  new_id bigint;
begin
  doc := jsonb_build_object(
    'version', 6,
    'created_at', now(),
    'tables', jsonb_build_object(
      'departments', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.departments t),
      'members', (select coalesce(jsonb_agg(t order by t.name), '[]') from public.members t),
      'dept_view_grants', (select coalesce(jsonb_agg(t), '[]') from public.dept_view_grants t),
      'stages', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.stages t),
      'site_fields', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.site_fields t),
      'sites', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.sites t),
      'weeks', (select coalesce(jsonb_agg(t order by t.id), '[]') from public.weeks t),
      'entries', (select coalesce(jsonb_agg(t order by t.week_id), '[]') from public.entries t),
      'directives', (select coalesce(jsonb_agg(t order by t.week_id), '[]') from public.directives t),
      'comments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.comments t),
      'photos', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.photos t),
      'attachments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.attachments t),
      'daily_reports', (select coalesce(jsonb_agg(t order by t.date), '[]') from public.daily_reports t),
      'daily_photos', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.daily_photos t),
      'daily_comments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.daily_comments t),
      'day_status', (select coalesce(jsonb_agg(t order by t.start_date), '[]') from public.day_status t),
      'calendar_events', (select coalesce(jsonb_agg(t order by t.start_date), '[]') from public.calendar_events t),
      'ai_summaries', (select coalesce(jsonb_agg(t), '[]') from public.ai_summaries t),
      'app_settings', (select coalesce(jsonb_agg(t), '[]') from public.app_settings t),
      'notices', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.notices t),
      'notice_reads', (select coalesce(jsonb_agg(t), '[]') from public.notice_reads t),
      'inquiries', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.inquiries t),
      'site_docs', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.site_docs t),
      'chat_rooms', (select coalesce(jsonb_agg(t), '[]') from public.chat_rooms t),
      'chat_room_members', (select coalesce(jsonb_agg(t), '[]') from public.chat_room_members t),
      'chat_messages', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.chat_messages t where t.created_at > now() - interval '90 days'),
      'issues', (select coalesce(jsonb_agg(t order by t.opened_on), '[]') from public.issues t),
      'feasibility_projects', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.feasibility_projects t),
      'feasibility_config', (select coalesce(jsonb_agg(t), '[]') from public.feasibility_config t)
    )
  );
  insert into public.backups (kind, created_by, size_bytes, data)
  values (p_kind, auth.uid(), octet_length(doc::text), doc) returning id into new_id;
  delete from public.backups where id not in (select id from public.backups order by created_at desc limit 12);
  return new_id;
end $$;
revoke all on function public.make_backup(text) from public, anon, authenticated;
