-- 직원 복지 · 레이어스 창가석 예약 (네이버 예약처럼: 날짜 → 도착 시간 → 이용 시간 → 인원)
--  · 창가석 1테이블: 시간이 겹치는 예약은 받지 않는다. 월~토, 일요일·고정 공휴일·'쉬는 날'은 받지 않는다. 하루 전까지 (횟수 제한 없음)
--  · 설정은 app_settings 'cafe' (운영 시간·이용 시간·쉬는 날·담당·안내). 담당 지정은 관리자만
--  · 직원이 신청 → 관리자·카페 담당에게 알림 → 담당이 [확인] → 신청한 직원에게 '예약 완료' 알림
--  · 취소: 직원이 취소하면 담당·관리자에게, 담당이 취소하면 직원에게 알림
--  · 전날 오후 6시(한국 시간) 예약한 직원에게 알림, 아침 8시 담당에게 오늘 예약 알림
--  · 누가 예약했는지는 본인·담당·관리자만 본다 (다른 직원은 '예약됨'만)

create table public.cafe_reservations (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  start_time time not null,
  minutes int not null check (minutes between 15 and 240),
  member_id uuid not null references public.members (id) on delete cascade,
  party int not null default 1 check (party between 1 and 10),
  memo text not null default '',
  blocked boolean not null default false,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'cancelled')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid
);
create index cafe_date on public.cafe_reservations (date, start_time) where status <> 'cancelled';
create index cafe_member on public.cafe_reservations (member_id, date);
alter table public.cafe_reservations enable row level security;

create or replace function public.cafe_setting() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = 'cafe'), '{}'::jsonb)
$$;

create or replace function public.is_cafe_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.members m where m.id = auth.uid() and m.active
      and coalesce(public.cafe_setting()->'managerIds', '[]'::jsonb) ? m.id::text)
$$;

create policy "read" on public.cafe_reservations for select to authenticated
  using (member_id = auth.uid() or public.is_cafe_manager());

-- 찬 시간 (누가 예약했는지는 빼고)
create or replace function public.cafe_taken(p_from date, p_to date)
returns table (date date, start_time time, minutes int, mine boolean, id uuid)
language sql stable security definer set search_path = public as $$
  select r.date, r.start_time, r.minutes, r.member_id = auth.uid(), case when r.member_id = auth.uid() or public.is_cafe_manager() then r.id end
  from public.cafe_reservations r
  where public.is_member() and r.status <> 'cancelled' and r.date between p_from and least(p_to, p_from + 62)
$$;

create or replace function public.reserve_cafe(p_date date, p_start text, p_minutes int, p_party int, p_memo text, p_block boolean default false)
returns public.cafe_reservations
language plpgsql security definer set search_path = public as $$
declare
  s jsonb := public.cafe_setting();
  today date := (now() at time zone 'Asia/Seoul')::date;
  open_m int := coalesce(left(nullif(s->>'open', ''), 2)::int * 60 + right(nullif(s->>'open', ''), 2)::int, 540);
  close_m int := coalesce(left(nullif(s->>'close', ''), 2)::int * 60 + right(nullif(s->>'close', ''), 2)::int, 1320);
  durs jsonb := coalesce(nullif(s->'durations', '[]'::jsonb), '[60, 90, 120]'::jsonb);
  ahead int := coalesce((s->>'daysAhead')::int, 30);
  is_block boolean := coalesce(p_block, false) and public.is_cafe_manager();
  start_m int;
  r public.cafe_reservations;
begin
  if not exists (select 1 from public.members where id = auth.uid() and active) then raise exception '로그인이 필요합니다.'; end if;
  if p_date < today then raise exception '지난 날짜입니다.'; end if;
  if not is_block and p_date <= today then raise exception '예약은 하루 전까지 해 주세요. 오늘 이용은 카페에 직접 문의해 주세요.'; end if;
  if p_date > today + ahead then raise exception '예약은 %일 뒤까지 받습니다.', ahead; end if;
  if extract(dow from p_date) = 0 then raise exception '일요일은 예약을 받지 않습니다.'; end if;
  if to_char(p_date, 'MM-DD') in ('01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25')
     or coalesce(s->'closedDates', '[]'::jsonb) ? p_date::text then
    raise exception '쉬는 날은 예약을 받지 않습니다.';
  end if;
  if coalesce(p_start, '') !~ '^\d{2}:\d{2}$' then raise exception '예약할 수 없는 시간입니다.'; end if;
  start_m := left(p_start, 2)::int * 60 + right(p_start, 2)::int;
  if start_m < open_m or (start_m - open_m) % 30 <> 0 or start_m + coalesce(p_minutes, 0) > close_m
     or not (durs @> to_jsonb(p_minutes)) then
    raise exception '예약할 수 없는 시간입니다.';
  end if;
  -- 같은 날 예약은 한 번에 하나씩 넣는다 (창가석 1테이블: 겹치면 거절)
  perform pg_advisory_xact_lock(hashtext('cafe:' || p_date::text));
  if exists (
    select 1 from public.cafe_reservations x
    where x.date = p_date and x.status <> 'cancelled'
      and x.start_time < p_start::time + make_interval(mins => p_minutes)
      and p_start::time < x.start_time + make_interval(mins => x.minutes)
  ) then
    raise exception '그 시간에 이미 예약이 있습니다. 다른 시간을 골라 주세요.';
  end if;
  insert into public.cafe_reservations (date, start_time, minutes, member_id, party, memo, blocked, status, confirmed_at, confirmed_by)
  values (p_date, p_start::time, p_minutes, auth.uid(), greatest(1, least(10, coalesce(p_party, 1))), left(btrim(coalesce(p_memo, '')), 100), is_block,
    case when is_block then 'confirmed' else 'requested' end, case when is_block then now() end, case when is_block then auth.uid() end)
  returning * into r;
  if not is_block then perform public.call_notify(jsonb_build_object('action', 'cafe', 'id', r.id, 'event', 'new')); end if;
  return r;
end $$;

-- 담당·관리자: 신청 확인 → 직원에게 '예약 완료' 알림
create or replace function public.confirm_cafe(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.cafe_reservations;
begin
  if not public.is_cafe_manager() then raise exception '카페 담당과 관리자만 확인할 수 있습니다.'; end if;
  update public.cafe_reservations set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid()
  where id = p_id and status = 'requested' returning * into r;
  if r.id is null then raise exception '확인할 신청이 아닙니다.'; end if;
  perform public.call_notify(jsonb_build_object('action', 'cafe', 'id', r.id, 'event', 'confirmed'));
end $$;

create or replace function public.cancel_cafe(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.cafe_reservations;
begin
  select * into r from public.cafe_reservations where id = p_id for update;
  if r.id is null or r.status = 'cancelled' then raise exception '이미 취소된 예약입니다.'; end if;
  if r.member_id <> auth.uid() and not public.is_cafe_manager() then raise exception '본인 예약만 취소할 수 있습니다.'; end if;
  update public.cafe_reservations set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
  if not r.blocked and r.date >= (now() at time zone 'Asia/Seoul')::date then
    perform public.call_notify(jsonb_build_object('action', 'cafe', 'id', r.id, 'event', case when r.member_id = auth.uid() then 'cancel' else 'cancel-by-cafe' end));
  end if;
end $$;

-- 설정: 담당·관리자. 담당 지정(managerIds)은 관리자만
create or replace function public.save_cafe_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb := public.cafe_setting(); nxt jsonb; durs jsonb;
begin
  if not public.is_cafe_manager() then raise exception '카페 담당과 관리자만 바꿀 수 있습니다.'; end if;
  if coalesce(p->>'open', '') !~ '^\d{2}:\d{2}$' or coalesce(p->>'close', '') !~ '^\d{2}:\d{2}$' or (p->>'open') >= (p->>'close') then
    raise exception '운영 시간을 확인해 주세요.';
  end if;
  select coalesce(jsonb_agg(distinct x.v order by x.v), '[]'::jsonb) into durs
  from jsonb_array_elements_text(coalesce(p->'durations', '[]'::jsonb)) e(t), lateral (select e.t::int as v) x where x.v between 15 and 240;
  if jsonb_array_length(durs) = 0 then raise exception '이용 시간을 하나 이상 골라 주세요.'; end if;
  nxt := cur || jsonb_build_object(
    'open', p->>'open', 'close', p->>'close', 'durations', durs,
    'daysAhead', greatest(1, least(90, coalesce((p->>'daysAhead')::int, 30))),
    'closedDates', coalesce(p->'closedDates', '[]'::jsonb),
    'seatLabel', left(coalesce(p->>'seatLabel', '창가석'), 30),
    'notice', left(coalesce(p->>'notice', ''), 2000));
  if public.is_admin() then nxt := nxt || jsonb_build_object('managerIds', coalesce(p->'managerIds', '[]'::jsonb)); end if;
  insert into public.app_settings (key, value, updated_at) values ('cafe', nxt, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return nxt;
end $$;

-- 아침 8시(월~토) 담당에게 오늘 예약, 저녁 6시(일~금) 예약한 직원에게 내일 예약 알림 (한국 시간)
do $$
begin
  perform cron.unschedule('cafe-today') where exists (select 1 from cron.job where jobname = 'cafe-today');
  perform cron.schedule('cafe-today', '0 23 * * 0-5', $job$
    select public.call_notify('{"action":"cafe-today"}'::jsonb)
    where exists (select 1 from public.cafe_reservations where status <> 'cancelled' and not blocked and date = (now() at time zone 'Asia/Seoul')::date)
  $job$);
  perform cron.unschedule('cafe-remind') where exists (select 1 from cron.job where jobname = 'cafe-remind');
  perform cron.schedule('cafe-remind', '0 9 * * 0-5', $job$
    select public.call_notify('{"action":"cafe-remind"}'::jsonb)
    where exists (select 1 from public.cafe_reservations where status <> 'cancelled' and not blocked and date = (now() at time zone 'Asia/Seoul')::date + 1)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;

revoke all on function public.cafe_setting(), public.is_cafe_manager(), public.cafe_taken(date, date),
  public.reserve_cafe(date, text, int, int, text, boolean), public.confirm_cafe(uuid), public.cancel_cafe(uuid), public.save_cafe_settings(jsonb) from public, anon;
grant execute on function public.is_cafe_manager(), public.cafe_taken(date, date),
  public.reserve_cafe(date, text, int, int, text, boolean), public.confirm_cafe(uuid), public.cancel_cafe(uuid), public.save_cafe_settings(jsonb) to authenticated;
