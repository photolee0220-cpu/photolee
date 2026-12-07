-- 부서원 주간보고: '부서 안 보고' 부서에서 관리자가 켜면 부서원도 주간보고(업무 진행사항)를 쓰고, 부서장만 본다
--  · 대표님·본부장 화면, AI 요약, 자료실에는 나오지 않는다 (일일보고 부서원 보고와 같은 규칙)
--  · 부서장은 피드백을 남기고, 부서원은 [확인했습니다]로 답한다

alter table public.departments add column if not exists internal_weekly boolean not null default false;
alter table public.entries add column if not exists internal boolean not null default false;

-- 부서장인지 (다른 부서 소속이어도 맡은 부서)
create or replace function public.is_dept_head(p_dept uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(exists (select 1 from public.departments d where d.id = p_dept and d.head_id = auth.uid()), false)
$$;

-- 주간보고 한 칸을 볼 수 있는지: 쓴 사람·부서장, 부서원 보고는 그 부서 안과 관리자, 나머지는 부서 열람 규칙대로
create or replace function public.can_see_entry(p_dept uuid, p_author uuid, p_internal boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (p_author is not null and p_author = auth.uid())
      or public.is_dept_head(p_dept)
      or (p_internal and (public.is_admin() or p_dept = public.my_department()))
      or (not p_internal and public.can_view_dept(p_dept)),
    false)
$$;

-- 부서원 개인 보고는 저장할 때 '부서 안' 표시를 붙인다
create or replace function public.mark_entry_internal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.internal := new.kind = 'dept' and new.author_id is not null and public.is_internal_member(new.author_id);
  return new;
end $$;

drop trigger if exists entries_mark_internal on public.entries;
create trigger entries_mark_internal before insert or update of content, author_id on public.entries
  for each row execute function public.mark_entry_internal();

-- 이번 주 보고만 같은 기준으로 맞춘다 (지난 주차에 대표님께 이미 올라간 보고는 그대로 둔다)
update public.entries e set internal = true
  where e.kind = 'dept' and not e.internal and e.week_id >= public.current_week() and public.is_internal_member(e.author_id);

-- 읽기 규칙
drop policy if exists "read" on public.entries;
create policy "read" on public.entries for select to authenticated
  using (public.can_see_entry(department_id, author_id, internal));

drop policy if exists "read" on public.comments;
create policy "read" on public.comments for select to authenticated using (
  exists (select 1 from public.entries e where e.id = entry_id and public.can_see_entry(e.department_id, e.author_id, e.internal))
);

drop policy if exists "read" on public.entry_history;
create policy "read" on public.entry_history for select to authenticated using (
  exists (select 1 from public.entries e where e.id = entry_id and public.can_see_entry(e.department_id, e.author_id, e.internal))
);

-- 부서원 보고에는 첨부파일을 올리지 않는다 (자료실에 나오지 않게)
drop policy if exists "upload editable" on public.attachments;
create policy "upload editable" on public.attachments for insert to authenticated
  with check (uploaded_by = auth.uid() and public.can_edit_entry(kind, department_id, author_id)
    and not (kind = 'dept' and author_id is not null and public.is_internal_member(author_id)));

-- 피드백: 대표·본부장, 그 칸을 쓰는 사람, 그리고 부서원 보고는 부서장
create or replace function public.add_comment(p_entry uuid, p_content text) returns public.comments
language plpgsql security definer set search_path = public as $$
declare e public.entries; r public.comments;
begin
  select * into e from public.entries where id = p_entry;
  if not found then raise exception '보고 내용을 찾을 수 없습니다.'; end if;
  if e.internal then
    if not (public.is_dept_head(e.department_id) or public.can_edit_entry(e.kind, e.department_id, e.author_id)) then
      raise exception '피드백을 남길 권한이 없습니다.';
    end if;
  elsif not (public.is_ceo() or public.is_executive() or public.can_edit_entry(e.kind, e.department_id, e.author_id)) then
    raise exception '피드백을 남길 권한이 없습니다.';
  end if;
  insert into public.comments (entry_id, author_id, content) values (p_entry, auth.uid(), p_content) returning * into r;
  return r;
end $$;

-- 알림: 대표·본부장 피드백, 그리고 부서장이 부서원 보고에 남긴 피드백
create or replace function public.notify_ceo_comment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members m where m.id = new.author_id and (m.is_ceo or m.is_executive))
     or exists (select 1 from public.entries e join public.departments d on d.id = e.department_id
                where e.id = new.entry_id and e.internal and d.head_id = new.author_id) then
    perform public.call_notify(jsonb_build_object('action', 'feedback', 'commentId', new.id));
  end if;
  return new;
end $$;

-- 부서 안 보고를 켜거나 끄면 오늘 일일보고와 이번 주 개인 주간보고의 표시를 맞춘다
create or replace function public.sync_daily_internal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.internal_report is distinct from old.internal_report or new.head_id is distinct from old.head_id then
    update public.daily_reports r set internal = public.is_internal_member(r.author_id)
      where r.department_id = new.id and r.date = public.today_kst();
    update public.daily_photos p set internal = public.is_internal_member(p.author_id)
      where p.department_id = new.id and p.date = public.today_kst();
    update public.entries e set internal = e.kind = 'dept' and public.is_internal_member(e.author_id)
      where e.department_id = new.id and e.kind = 'dept' and e.week_id = public.current_week();
  end if;
  return new;
end $$;
