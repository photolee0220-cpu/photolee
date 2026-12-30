-- 공지 받는 사람: 전체(all) · 본사(hq) · 현장(site)
--  · 본사/현장은 직원 관리의 '소속'(members.affiliation)을 그대로 쓴다
--  · 받는 사람과 쓴 사람, 대표님·관리자만 볼 수 있다. 지난 공지는 모두 전체로 남는다
--  · 받는 사람은 올릴 때만 정한다 (알림이 나간 뒤에는 바꿀 수 없다)
alter table public.notices add column if not exists audience text not null default 'all' check (audience in ('all', 'hq', 'site'));

create or replace function public.notice_for_me(p_audience text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_audience = 'all' or exists (select 1 from public.members m where m.id = auth.uid() and m.active and coalesce(m.affiliation, 'hq') = p_audience)
$$;

drop policy if exists "read" on public.notices;
create policy "read" on public.notices for select to authenticated
  using (public.is_member() and (public.notice_for_me(audience) or author_id = auth.uid() or public.is_ceo() or public.is_admin()));

drop function if exists public.save_notice(uuid, text, text, boolean, boolean, boolean);
create or replace function public.save_notice(p_id uuid, p_title text, p_body text, p_require_ack boolean, p_pinned boolean, p_urgent boolean default false, p_audience text default 'all')
returns public.notices
language plpgsql security definer set search_path = public as $$
declare n public.notices;
begin
  if not public.can_write_notice() then raise exception '전체 공지는 대표님만 쓸 수 있습니다.'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception '제목을 입력하세요.'; end if;
  if p_id is null then
    if coalesce(p_audience, 'all') not in ('all', 'hq', 'site') then raise exception '받는 사람을 고르세요.'; end if;
    insert into public.notices (title, body, author_id, require_ack, pinned, urgent, audience)
    values (btrim(p_title), btrim(coalesce(p_body, '')), auth.uid(), p_require_ack or p_urgent, p_pinned or p_urgent, coalesce(p_urgent, false), coalesce(p_audience, 'all')) returning * into n;
    insert into public.notice_reads (notice_id, member_id, read_at, ack_at) values (n.id, auth.uid(), now(), now());
  else
    update public.notices set title = btrim(p_title), body = btrim(coalesce(p_body, '')), require_ack = p_require_ack or p_urgent,
      pinned = p_pinned or p_urgent, urgent = coalesce(p_urgent, false), updated_at = now()
    where id = p_id returning * into n;
    if not found then raise exception '공지를 찾을 수 없습니다.'; end if;
  end if;
  return n;
end $$;

-- 다시 알림: 받는 사람 가운데 아직 안 읽은(확인 안 한) 사람
create or replace function public.notice_remind(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n public.notices; cnt int;
begin
  if not (public.is_ceo() or public.is_admin()) then raise exception '대표님과 관리자만 다시 알릴 수 있습니다.'; end if;
  select * into n from public.notices where id = p_id;
  if not found then raise exception '공지를 찾을 수 없습니다.'; end if;
  select count(*) into cnt from public.members m
    where m.active and m.id <> n.author_id and (n.audience = 'all' or coalesce(m.affiliation, 'hq') = n.audience)
      and not exists (select 1 from public.notice_reads r where r.notice_id = p_id and r.member_id = m.id
                      and (case when n.require_ack then r.ack_at else r.read_at end) is not null);
  perform public.call_notify(jsonb_build_object('action', 'notice-remind', 'noticeId', p_id));
  return cnt;
end $$;

-- 휴대폰·컴퓨터 알림을 한 대도 켜지 않은 사람 (공지 쓰는 사람에게만 알려 준다)
create or replace function public.notice_push_off() returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when public.can_write_notice() or public.is_admin() then
    coalesce((select array_agg(m.id) from public.members m where m.active and not exists (select 1 from public.push_subscriptions s where s.member_id = m.id)), '{}')
  else '{}'::uuid[] end
$$;

revoke all on function public.notice_for_me(text), public.notice_push_off(), public.save_notice(uuid, text, text, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.notice_for_me(text), public.notice_push_off(), public.save_notice(uuid, text, text, boolean, boolean, boolean, text) to authenticated;
