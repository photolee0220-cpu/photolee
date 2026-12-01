-- 대표님 보고 신청
--  · 직원: 보고 전 근무일 오후 7시까지 신청 (늦으면 '늦은 신청'으로 받는다)
--  · admin 계정: 시간을 넣고 확정 → 신청자·같이 들어올 사람에게 알림, 공유 캘린더에 '대표님 보고 · 이름'
--  · 대표님: 오늘 보고 일정, 완료·서면 보고로·지시 등록
--  · 보기: 신청자, 같이 들어올 사람, admin 계정, 대표님

create table public.briefings (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.members (id) on delete cascade,
  date date not null,
  title text not null check (btrim(title) <> ''),
  summary text not null default '',
  site_id uuid references public.sites (id) on delete set null,
  minutes int not null check (minutes between 5 and 180 and minutes % 5 = 0),
  with_ids uuid[] not null default '{}',
  urgent boolean not null default false,
  late boolean not null default false,
  status text not null default 'requested' check (status in ('requested', 'scheduled', 'done', 'written', 'canceled')),
  time text check (time is null or time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  note text not null default '',
  files jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index briefings_date_idx on public.briefings (date);
alter table public.briefings enable row level security;

create or replace function public.is_briefing_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner() or public.is_ceo()
$$;

create policy "read" on public.briefings for select to authenticated
  using (requester_id = auth.uid() or auth.uid() = any (with_ids) or public.is_briefing_manager());

-- 직전 근무일 (토·일은 건너뜀)
create or replace function public.prev_business_day(d date) returns date
language plpgsql immutable as $$
declare x date := d - 1;
begin
  while extract(isodow from x) in (6, 7) loop x := x - 1; end loop;
  return x;
end $$;

create or replace function public.request_briefing(p jsonb) returns public.briefings
language plpgsql security definer set search_path = public as $$
declare b public.briefings; d date := (p->>'date')::date; files jsonb := coalesce(p->'files', '[]'); f jsonb;
begin
  if not public.is_member() then raise exception '로그인이 필요합니다.'; end if;
  if btrim(coalesce(p->>'title', '')) = '' then raise exception '보고 제목을 써 주세요.'; end if;
  if d is null or d < (now() at time zone 'Asia/Seoul')::date then raise exception '보고할 날을 다시 골라 주세요.'; end if;
  -- 첨부는 내가 올린 보고 신청 폴더의 파일만
  for f in select * from jsonb_array_elements(files) loop
    if coalesce(f->>'path', '') not like 'briefing/' || auth.uid()::text || '/%' then raise exception '첨부 파일 경로가 맞지 않습니다.'; end if;
  end loop;
  insert into public.briefings (requester_id, date, title, summary, site_id, minutes, with_ids, urgent, late, files)
  values (auth.uid(), d, left(btrim(p->>'title'), 200), left(coalesce(p->>'summary', ''), 3000), nullif(p->>'siteId', '')::uuid,
    coalesce((p->>'minutes')::int, 20),
    coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p->'withIds', '[]')) x where x::uuid <> auth.uid()), '{}'),
    coalesce((p->>'urgent')::boolean, false),
    now() >= ((public.prev_business_day(d)::text || ' 19:00')::timestamp at time zone 'Asia/Seoul'),
    files)
  returning * into b;
  return b;
end $$;

create or replace function public.cancel_briefing(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.briefings set status = 'canceled', updated_at = now()
  where id = p_id and (requester_id = auth.uid() and status = 'requested' or public.is_briefing_manager());
  if not found then raise exception '취소할 수 없는 신청입니다.'; end if;
end $$;

-- admin 계정·대표님: 시간·상태·메모·날짜
create or replace function public.update_briefing(p_id uuid, p jsonb) returns public.briefings
language plpgsql security definer set search_path = public as $$
declare b public.briefings;
begin
  if not public.is_briefing_manager() then raise exception '일정은 admin 계정과 대표님만 바꿀 수 있습니다.'; end if;
  select * into b from public.briefings where id = p_id for update;
  if b.id is null then raise exception '신청을 찾을 수 없습니다.'; end if;
  if p ? 'time' then b.time := nullif(p->>'time', ''); end if;
  if p ? 'note' then b.note := left(coalesce(p->>'note', ''), 500); end if;
  if p ? 'status' then b.status := p->>'status'; end if;
  if p ? 'date' and (p->>'date')::date <> b.date then
    b.date := (p->>'date')::date; b.time := null;
    if b.status = 'scheduled' then b.status := 'requested'; end if;
  end if;
  update public.briefings set time = b.time, note = b.note, status = b.status, date = b.date, updated_at = now() where id = p_id returning * into b;
  return b;
end $$;

-- admin 계정: 시간 넣은 신청을 확정 → 공유 캘린더 + 알림
create or replace function public.confirm_briefings(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare b record; n int := 0;
begin
  if not public.is_owner() then raise exception '일정 확정은 admin 계정이 합니다.'; end if;
  for b in
    update public.briefings set status = 'scheduled', updated_at = now()
    where id = any (p_ids) and status = 'requested' and time is not null
    returning id, requester_id, date, time
  loop
    insert into public.calendar_events (title, start_date, end_date, time, scope, memo, created_by)
    values ('대표님 보고 · ' || coalesce((select name from public.members where id = b.requester_id), ''), b.date, b.date, b.time, 'all', '대표님 보고 (보고 신청에서 확정)', auth.uid());
    n := n + 1;
  end loop;
  if n > 0 then perform public.call_notify(jsonb_build_object('action', 'briefing', 'ids', to_jsonb(p_ids))); end if;
  return n;
end $$;

-- 대표님: 보고 받고 그 자리에서 지시 (이번 주 그 사람 지시사항에 한 줄)
create or replace function public.add_briefing_directive(p_id uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare b public.briefings; w date := public.current_week(); line text := btrim(coalesce(p_text, ''));
begin
  if not public.is_ceo() then raise exception '지시 등록은 대표님만 합니다.'; end if;
  select * into b from public.briefings where id = p_id;
  if b.id is null or line = '' then return; end if;
  line := line || ' (보고: ' || b.title || ')';
  insert into public.weeks (id) values (w) on conflict do nothing;
  insert into public.directives (week_id, target_kind, site_id, member_id, slot, content)
  values (w, 'member', null, b.requester_id, null, '- ' || line)
  on conflict (week_id, target_kind, site_id, member_id, slot) do update
    set content = case when btrim(directives.content) = '' then excluded.content else rtrim(directives.content) || E'\n' || excluded.content end,
        updated_at = now(), status = 'open', status_by = null, status_at = null;
end $$;

-- 첨부 파일: talk-files 저장소의 briefing/{신청자}/ 폴더. 올리기는 본인 폴더만, 읽기는 그 신청을 볼 수 있는 사람
create policy "briefing files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'talk-files' and (storage.foldername(name))[1] = 'briefing' and (storage.foldername(name))[2] = auth.uid()::text);
create policy "briefing files read" on storage.objects for select to authenticated
  using (bucket_id = 'talk-files' and (storage.foldername(name))[1] = 'briefing' and exists (
    select 1 from public.briefings b where b.files @> jsonb_build_array(jsonb_build_object('path', name))
      and (b.requester_id = auth.uid() or auth.uid() = any (b.with_ids) or public.is_briefing_manager())));

revoke all on function public.request_briefing(jsonb), public.cancel_briefing(uuid), public.update_briefing(uuid, jsonb),
  public.confirm_briefings(uuid[]), public.add_briefing_directive(uuid, text), public.is_briefing_manager() from public, anon;
grant execute on function public.request_briefing(jsonb), public.cancel_briefing(uuid), public.update_briefing(uuid, jsonb),
  public.confirm_briefings(uuid[]), public.add_briefing_directive(uuid, text), public.is_briefing_manager() to authenticated;
