-- 현장 채팅방 파일 → 자료실 자동 저장
--  · 현장방에 올린 사진·파일은 모두 자료실에 들어간다. 종류는 파일 이름·형식으로 자동 분류 (화면에서 보낸다)
--  · 잘못 분류된 것은 [분류 옮기기]로 바꾼다 (올린 사람, 그 현장방 인원, 관리자·대표). 제목도 고칠 수 있다
--  · 안전 자료는 '안전' 안에 세부 목록. 자료 지우기는 올린 사람은 당일만, 그 뒤로는 관리자만 (기록 남김)
--  · 예전 현장방 파일도 같은 규칙으로 한 번 정리해 넣는다

-- 안전 자료는 '안전' 한 분류 안에 세부 목록(위험성평가 등)을 둔다
alter table public.site_docs add column if not exists subcategory text;

-- 자동 분류 규칙 (화면의 guessDocCategory와 같다). 안전 관련 말이 있으면 다른 종류보다 먼저 '안전'
create or replace function public.guess_doc_category(p_name text, p_image boolean) returns text
language sql immutable as $$
  select case
    when p_image then '현장사진'
    when p_name ~* '(안전|위험성 ?평가|tbm|툴박스|작업허가|msds|물질안전|보호구|아차|산안비)' then '안전'
    when p_name ~* '(회의록|회의|minutes)' then '회의록'
    when p_name ~* '(일보|작업일지|daily)' then '공사일보'
    when p_name ~* '월간' and p_name ~* '공정' then '월간공정표'
    when p_name ~* '공정' then '주간공정표'
    when p_name ~* '(도면|\.dwg$|\.dxf$)' then '도면'
    else '기타'
  end
$$;

-- 안전 세부 목록 (화면의 guessSafetySub와 같다)
create or replace function public.guess_doc_sub(p_name text) returns text
language sql immutable as $$
  select case
    when p_name ~* '위험성 ?평가' then '위험성평가'
    when p_name ~* '(tbm|툴박스|점검)' then 'TBM·안전점검'
    when p_name ~* '교육' then '안전교육'
    when p_name ~* '(작업허가|허가서)' then '작업허가'
    when p_name ~* '(msds|물질안전|보호구)' then 'MSDS·보호구'
    when p_name ~* '(안전관리비|산안비)' then '안전관리비'
    when p_name ~* '(사고|아차)' then '사고·아차사고'
    else '기타 안전'
  end
$$;

-- 보낼 때: 파일마다 받은 분류로 자료실에 넣는다 (없으면 메시지 분류)
create or replace function public.send_message(p_room uuid, p_text text, p_attachments jsonb default '[]', p_reply uuid default null,
  p_inquiry uuid default null, p_doc_category text default null, p_docs jsonb default '[]')
returns public.chat_messages
language plpgsql security definer set search_path = public as $$
declare
  r public.chat_rooms;
  msg public.chat_messages;
  body text := btrim(coalesce(p_text, ''));
  ments uuid[];
  d jsonb;
begin
  select * into r from public.chat_rooms where id = p_room;
  if not found or not public.is_room_member(p_room) then raise exception '이 방에 들어가 있지 않습니다.'; end if;
  if body = '' and jsonb_array_length(coalesce(p_attachments, '[]')) = 0 then raise exception '보낼 내용을 입력하세요.'; end if;
  if p_inquiry is not null and r.kind <> 'inquiry' then raise exception '문의 대화는 문의방에서만 할 수 있습니다.'; end if;
  select coalesce(array_agg(m.id), '{}') into ments
    from public.members m join public.chat_room_members cm on cm.member_id = m.id and cm.room_id = p_room
    where m.id <> auth.uid() and position('@' || m.name in body) > 0;
  insert into public.chat_messages (room_id, author_id, text, attachments, reply_to, mentions, inquiry_id, doc_category)
  values (p_room, auth.uid(), body, coalesce(p_attachments, '[]'), p_reply, ments, p_inquiry,
          case when p_doc_category is not null and r.site_id is not null and jsonb_array_length(coalesce(p_docs, '[]')) > 0 then p_doc_category end)
  returning * into msg;
  if p_inquiry is not null then update public.inquiries set last_activity_at = now() where id = p_inquiry; end if;
  -- 현장방에서 붙인 파일을 자료실에도 넣는다
  if msg.doc_category is not null then
    for d in select * from jsonb_array_elements(p_docs) loop
      insert into public.site_docs (site_id, category, doc_date, title, note, file_name, file_type, storage_path, size, text, uploaded_by, message_id, subcategory)
      values (r.site_id, coalesce(nullif(btrim(d->>'category'), ''), msg.doc_category), (now() at time zone 'Asia/Seoul')::date, coalesce(d->>'title', d->>'name'), left(body, 120),
              d->>'name', coalesce(d->>'fileType', 'file'), d->>'path', coalesce((d->>'size')::bigint, 0), coalesce(d->>'text', ''), auth.uid(), msg.id, nullif(btrim(d->>'sub'), ''));
    end loop;
  end if;
  update public.chat_room_members set last_read_at = now() where room_id = p_room and member_id = auth.uid();
  return msg;
end $$;

-- 분류 옮기기·제목 고치기 (올린 사람, 그 현장방 인원, 관리자·대표)
create or replace function public.update_site_doc(p_doc uuid, p_category text, p_sub text, p_title text) returns public.site_docs
language plpgsql security definer set search_path = public as $$
declare d public.site_docs; c text := btrim(coalesce(p_category, '')); s text := nullif(btrim(coalesce(p_sub, '')), ''); t text := nullif(btrim(coalesce(p_title, '')), '');
begin
  select * into d from public.site_docs where id = p_doc for update;
  if not found then raise exception '자료를 찾을 수 없습니다.'; end if;
  if c = '' or length(c) > 30 or length(coalesce(s, '')) > 30 or length(coalesce(t, '')) > 120 then raise exception '분류나 제목이 너무 깁니다.'; end if;
  if not (public.is_admin() or public.is_ceo() or d.uploaded_by = auth.uid() or exists (
      select 1 from public.chat_rooms r join public.chat_room_members m on m.room_id = r.id
      where r.kind = 'site' and r.site_id = d.site_id and m.member_id = auth.uid())) then
    raise exception '이 자료를 고칠 권한이 없습니다.';
  end if;
  update public.site_docs set category = c, subcategory = case when c = '안전' then coalesce(s, '기타 안전') else null end, title = coalesce(t, title)
    where id = p_doc returning * into d;
  -- 메시지에 붙은 '자료실: …' 표시도 맞춘다
  if d.message_id is not null then
    update public.chat_messages set doc_category = (
      select string_agg(distinct x.category, ', ') from public.site_docs x where x.message_id = d.message_id)
    where id = d.message_id;
  end if;
  return d;
end $$;

-- 자료 지우기: 올린 사람은 올린 날(한국 시간) 안에만, 그 뒤로는 관리자만. 지운 기록을 남긴다
create table if not exists public.site_doc_deletions (
  id bigserial primary key,
  doc_id uuid not null,
  site_id uuid,
  category text,
  subcategory text,
  title text,
  file_name text,
  storage_path text,
  uploaded_by uuid,
  uploaded_at timestamptz,
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now()
);
alter table public.site_doc_deletions enable row level security;
drop policy if exists "admin read" on public.site_doc_deletions;
create policy "admin read" on public.site_doc_deletions for select to authenticated using (public.is_admin());

create or replace function public.delete_site_doc(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare d public.site_docs;
begin
  select * into d from public.site_docs where id = p_id;
  if not found then return null; end if;
  if not (public.is_admin() or (d.uploaded_by = auth.uid()
          and (d.created_at at time zone 'Asia/Seoul')::date = public.today_kst())) then
    raise exception '올린 날이 지난 자료는 관리자만 지울 수 있습니다.';
  end if;
  insert into public.site_doc_deletions (doc_id, site_id, category, subcategory, title, file_name, storage_path, uploaded_by, uploaded_at)
  values (d.id, d.site_id, d.category, d.subcategory, d.title, d.file_name, d.storage_path, d.uploaded_by, d.created_at);
  delete from public.site_docs where id = p_id;
  -- 채팅 첨부로 올린 파일은 대화에 남아 있으므로 파일은 지우지 않는다
  return case when d.message_id is null then d.storage_path end;
end $$;

drop function if exists public.set_doc_category(uuid, text);
revoke all on function public.update_site_doc(uuid, text, text, text) from public, anon;
grant execute on function public.update_site_doc(uuid, text, text, text) to authenticated;

-- 예전 현장방 파일 정리: 자료실에 없는 첨부를 같은 규칙으로 넣는다 (지운·가린 메시지는 뺀다)
insert into public.site_docs (site_id, category, subcategory, doc_date, title, note, file_name, file_type, storage_path, size, text, uploaded_by, created_at, message_id)
select r.site_id,
       public.guess_doc_category(a->>'name', a->>'kind' = 'image'),
       case when public.guess_doc_category(a->>'name', a->>'kind' = 'image') = '안전' then public.guess_doc_sub(a->>'name') end,
       (m.created_at at time zone 'Asia/Seoul')::date,
       regexp_replace(coalesce(a->>'name', '파일'), '\.[^.]+$', ''),
       left(m.text, 120),
       coalesce(a->>'name', '파일'),
       case when a->>'kind' = 'image' then 'image' when (a->>'name') ~* '\.pdf$' then 'pdf' else 'file' end,
       a->>'path',
       coalesce((a->>'size')::bigint, 0),
       coalesce((select t.text from public.file_texts t where t.path = a->>'path'), ''),
       m.author_id, m.created_at, m.id
from public.chat_messages m
join public.chat_rooms r on r.id = m.room_id and r.kind = 'site' and r.site_id is not null
cross join lateral jsonb_array_elements(m.attachments) a
where not m.deleted and m.hidden_at is null and coalesce(a->>'path', '') <> ''
  and not exists (select 1 from public.site_docs x where x.storage_path = a->>'path');

update public.chat_messages m set doc_category = s.cats
from (select message_id, string_agg(distinct category, ', ') cats from public.site_docs where message_id is not null group by message_id) s
where s.message_id = m.id and m.doc_category is distinct from s.cats;

-- 전체 자료실 목록: 채팅 파일도 파일마다의 분류·세부 목록·고친 제목으로
create or replace function public.archive_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_see_archive() then raise exception '전체 자료실을 볼 권한이 없습니다.'; end if;
  return coalesce((select jsonb_agg(x order by x->>'at' desc) from (
    select x from (
      select jsonb_build_object('id', m.id::text || ':' || coalesce(a->>'id', a->>'path'), 'kind', case when a->>'kind' = 'image' then 'photo' else 'file' end,
        'name', case when sd.title is not null and sd.title <> regexp_replace(coalesce(a->>'name', ''), '\.[^.]+$', '') then sd.title || coalesce(substring(a->>'name' from '\.[A-Za-z0-9]+$'), '') else coalesce(a->>'name', '파일') end, 'bucket', 'talk-files', 'path', a->>'path', 'size', coalesce((a->>'size')::bigint, 0), 'at', m.created_at,
        'authorId', m.author_id, 'source', 'chat', 'siteId', r.site_id, 'roomId', r.id, 'roomName', r.name, 'messageId', m.id, 'category', coalesce(sd.category, m.doc_category), 'subcategory', sd.subcategory,
        'text', left(coalesce(ft.text, sd.text, ''), 4000)) as x
      from public.chat_messages m
      join public.chat_rooms r on r.id = m.room_id and r.kind <> 'dm'
      cross join lateral jsonb_array_elements(m.attachments) a
      left join public.file_texts ft on ft.path = a->>'path'
      left join public.site_docs sd on sd.storage_path = a->>'path'
      where not m.deleted and m.hidden_at is null and coalesce(a->>'path', '') <> ''
      union all
      select jsonb_build_object('id', d.id, 'kind', case when d.file_type = 'image' then 'photo' else 'file' end,
        'name', case when d.title = d.category then d.category || '_' || d.doc_date::text else d.title end || coalesce(substring(d.file_name from '\.[A-Za-z0-9]+$'), ''),
        'bucket', 'talk-files', 'path', d.storage_path, 'size', d.size, 'at', d.created_at, 'authorId', d.uploaded_by, 'source', 'doc',
        'siteId', d.site_id, 'roomId', null, 'roomName', null, 'messageId', null, 'category', d.category, 'subcategory', d.subcategory, 'text', left(coalesce(d.text, ''), 4000))
      from public.site_docs d where d.message_id is null
      union all
      select jsonb_build_object('id', p.id, 'kind', 'photo', 'name', '일일보고_' || p.date::text || '.jpg', 'bucket', 'daily-photos', 'path', p.storage_path,
        'size', p.size_bytes, 'at', p.created_at, 'authorId', p.author_id, 'source', 'daily', 'siteId', p.site_id, 'roomId', null, 'roomName', null, 'messageId', null, 'category', null)
      from public.daily_photos p where not p.internal
      union all
      select jsonb_build_object('id', p.id, 'kind', 'photo', 'name', coalesce(nullif(p.caption, ''), '주간보고 사진') || '.jpg', 'bucket', 'site-photos', 'path', p.storage_path,
        'size', 0, 'at', p.created_at, 'authorId', p.uploaded_by, 'source', 'weekly', 'siteId', p.site_id, 'roomId', null, 'roomName', null, 'messageId', null, 'category', null)
      from public.photos p
      union all
      select jsonb_build_object('id', a.id, 'kind', 'file', 'name', a.file_name, 'bucket', 'report-files', 'path', a.storage_path,
        'size', a.size_bytes, 'at', a.created_at, 'authorId', coalesce(a.author_id, a.uploaded_by), 'source', 'weekly', 'siteId', a.site_id, 'roomId', null, 'roomName', null, 'messageId', null, 'category', null)
      from public.attachments a
    ) u
    order by x->>'at' desc
    limit 4000
  ) t), '[]'::jsonb);
end $$;
