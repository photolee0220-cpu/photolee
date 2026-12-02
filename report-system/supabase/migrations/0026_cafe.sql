-- 직원 복지 · 레이어스 창가석 예약
--  · 시간대마다 1테이블. 월~토, 일요일·고정 공휴일·'쉬는 날'은 받지 않는다. 예약은 하루 전까지 (횟수 제한 없음)
--  · 설정은 app_settings 'cafe' (운영 시간·한 칸 길이·쉬는 날·담당·안내 문구). 담당 지정은 관리자만
--  · 예약·취소가 생기면 카페 담당에게 알림, 담당이 취소하면 예약한 사람에게 알림. 매일 아침 담당에게 오늘 예약 알림
--  · 누가 예약했는지는 본인·담당·관리자만 본다 (다른 직원은 '예약됨'만)

create table public.cafe_reservations (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  slot text not null check (slot ~ '^\d{2}:\d{2}$'),
  member_id uuid not null references public.members (id) on delete cascade,
  party int not null default 1 check (party between 1 and 10),
  memo text not null default '',
  blocked boolean not null default false,
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid
);
create unique index cafe_one_table on public.cafe_reservations (date, slot) where status = 'booked';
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

-- 찬 칸 (누가 예약했는지는 빼고)
create or replace function public.cafe_taken(p_from date, p_to date)
returns table (date date, slot text, mine boolean, id uuid)
language sql stable security definer set search_path = public as $$
  select r.date, r.slot, r.member_id = auth.uid(), case when r.member_id = auth.uid() or public.is_cafe_manager() then r.id end
  from public.cafe_reservations r
  where public.is_member() and r.status = 'booked' and r.date between p_from and least(p_to, p_from + 62)
$$;

create or replace function public.reserve_cafe(p_date date, p_slot text, p_party int, p_memo text, p_block boolean default false)
returns public.cafe_reservations
language plpgsql security definer set search_path = public as $$
declare
  s jsonb := public.cafe_setting();
  today date := (now() at time zone 'Asia/Seoul')::date;
  open_t time := coalesce(nullif(s->>'open', ''), '09:00')::time;
  close_t time := coalesce(nullif(s->>'close', ''), '22:00')::time;
  step int := greatest(15, coalesce((s->>'slotMinutes')::int, 60));
  ahead int := coalesce((s->>'daysAhead')::int, 30);
  is_block boolean := coalesce(p_block, false) and public.is_cafe_manager();
  ok boolean;
  open_m int; close_m int; slot_m int;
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
  if coalesce(p_slot, '') !~ '^\d{2}:\d{2}$' then raise exception '예약할 수 없는 시간입니다.'; end if;
  open_m := extract(hour from open_t)::int * 60 + extract(minute from open_t)::int;
  close_m := extract(hour from close_t)::int * 60 + extract(minute from close_t)::int;
  slot_m := left(p_slot, 2)::int * 60 + right(p_slot, 2)::int;
  ok := slot_m >= open_m and slot_m + step <= close_m and (slot_m - open_m) % step = 0;
  if not ok then raise exception '예약할 수 없는 시간입니다.'; end if;
  begin
    insert into public.cafe_reservations (date, slot, member_id, party, memo, blocked)
    values (p_date, p_slot, auth.uid(), greatest(1, least(10, coalesce(p_party, 1))), left(btrim(coalesce(p_memo, '')), 100), is_block)
    returning * into r;
  exception when unique_violation then
    raise exception '방금 다른 분이 예약했습니다. 다른 시간을 골라 주세요.';
  end;
  if not is_block then perform public.call_notify(jsonb_build_object('action', 'cafe', 'id', r.id, 'event', 'new')); end if;
  return r;
end $$;

create or replace function public.cancel_cafe(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.cafe_reservations;
begin
  select * into r from public.cafe_reservations where id = p_id for update;
  if r.id is null or r.status <> 'booked' then raise exception '이미 취소된 예약입니다.'; end if;
  if r.member_id <> auth.uid() and not public.is_cafe_manager() then raise exception '본인 예약만 취소할 수 있습니다.'; end if;
  update public.cafe_reservations set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
  if not r.blocked and r.date >= (now() at time zone 'Asia/Seoul')::date then
    perform public.call_notify(jsonb_build_object('action', 'cafe', 'id', r.id, 'event', case when r.member_id = auth.uid() then 'cancel' else 'cancel-by-cafe' end));
  end if;
end $$;

-- 설정: 담당·관리자. 담당 지정(managerIds)은 관리자만
create or replace function public.save_cafe_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb := public.cafe_setting(); nxt jsonb;
begin
  if not public.is_cafe_manager() then raise exception '카페 담당과 관리자만 바꿀 수 있습니다.'; end if;
  if coalesce(p->>'open', '') !~ '^\d{2}:\d{2}$' or coalesce(p->>'close', '') !~ '^\d{2}:\d{2}$' or (p->>'open') >= (p->>'close') then
    raise exception '운영 시간을 확인해 주세요.';
  end if;
  nxt := cur || jsonb_build_object(
    'open', p->>'open', 'close', p->>'close',
    'slotMinutes', greatest(15, least(240, coalesce((p->>'slotMinutes')::int, 60))),
    'daysAhead', greatest(1, least(90, coalesce((p->>'daysAhead')::int, 30))),
    'closedDates', coalesce(p->'closedDates', '[]'::jsonb),
    'seatLabel', left(coalesce(p->>'seatLabel', '창가석'), 30),
    'notice', left(coalesce(p->>'notice', ''), 2000));
  if public.is_admin() then nxt := nxt || jsonb_build_object('managerIds', coalesce(p->'managerIds', '[]'::jsonb)); end if;
  insert into public.app_settings (key, value, updated_at) values ('cafe', nxt, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return nxt;
end $$;

-- 매일 아침 8시(한국 시간, 월~토) 카페 담당에게 오늘 예약 알림
do $$
begin
  perform cron.unschedule('cafe-today') where exists (select 1 from cron.job where jobname = 'cafe-today');
  perform cron.schedule('cafe-today', '0 23 * * 0-5', $job$
    select public.call_notify('{"action":"cafe-today"}'::jsonb)
    where exists (select 1 from public.cafe_reservations where status = 'booked' and not blocked and date = (now() at time zone 'Asia/Seoul')::date)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;

revoke all on function public.cafe_setting(), public.is_cafe_manager(), public.cafe_taken(date, date),
  public.reserve_cafe(date, text, int, text, boolean), public.cancel_cafe(uuid), public.save_cafe_settings(jsonb) from public, anon;
grant execute on function public.is_cafe_manager(), public.cafe_taken(date, date),
  public.reserve_cafe(date, text, int, text, boolean), public.cancel_cafe(uuid), public.save_cafe_settings(jsonb) to authenticated;
