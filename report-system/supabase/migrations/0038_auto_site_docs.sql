-- 현장 채팅방 파일 → 자료실 자동 저장
--  · 현장방에 올린 사진·파일은 모두 자료실에 들어간다. 종류는 파일 이름·형식으로 자동 분류 (화면에서 보낸다)
--  · 잘못 분류된 것은 [분류 옮기기]로 바꾼다 (올린 사람, 그 현장방 인원, 관리자·대표)
--  · 예전 현장방 파일도 같은 규칙으로 한 번 정리해 넣는다

-- 자동 분류 규칙 (화면의 guessDocCategory와 같다)
create or replace function public.guess_doc_category(p_name text, p_image boolean) returns text
language sql immutable as $$
  select case
    when p_image then '현장사진'
    when p_name ~* '(회의록|회의|minutes)' then '회의록'
    when p_name ~* '(일보|작업일지|daily)' then '공사일보'
    when p_name ~* '월간' and p_name ~* '공정' then '월간공정표'
    when p_name ~* '공정' then '주간공정표'
    when p_name ~* '(도면|\.dwg$|\.dxf$)' then '도면'
    else '기타'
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
      insert into public.site_docs (site_id, category, doc_date, title, note, file_name, file_type, storage_path, size, text, uploaded_by, message_id)
      values (r.site_id, coalesce(nullif(btrim(d->>'category'), ''), msg.doc_category), (now() at time zone 'Asia/Seoul')::date, coalesce(d->>'title', d->>'name'), left(body, 120),
              d->>'name', coalesce(d->>'fileType', 'file'), d->>'path', coalesce((d->>'size')::bigint, 0), coalesce(d->>'text', ''), auth.uid(), msg.id);
    end loop;
  end if;
  update public.chat_room_members set last_read_at = now() where room_id = p_room and member_id = auth.uid();
  return msg;
end $$;

-- 분류 옮기기
create or replace function public.set_doc_category(p_doc uuid, p_category text) returns public.site_docs
language plpgsql security definer set search_path = public as $$
declare d public.site_docs; c text := btrim(coalesce(p_category, ''));
begin
  select * into d from public.site_docs where id = p_doc for update;
  if not found then raise exception '자료를 찾을 수 없습니다.'; end if;
  if c = '' or length(c) > 30 then raise exception '분류 이름이 맞지 않습니다.'; end if;
  if not (public.is_admin() or public.is_ceo() or d.uploaded_by = auth.uid() or exists (
      select 1 from public.chat_rooms r join public.chat_room_members m on m.room_id = r.id
      where r.kind = 'site' and r.site_id = d.site_id and m.member_id = auth.uid())) then
    raise exception '이 자료의 분류를 바꿀 권한이 없습니다.';
  end if;
  update public.site_docs set category = c where id = p_doc returning * into d;
  -- 메시지에 붙은 '자료실: …' 표시도 맞춘다
  if d.message_id is not null then
    update public.chat_messages set doc_category = (
      select string_agg(distinct x.category, ', ') from public.site_docs x where x.message_id = d.message_id)
    where id = d.message_id;
  end if;
  return d;
end $$;

revoke all on function public.set_doc_category(uuid, text) from public, anon;
grant execute on function public.set_doc_category(uuid, text) to authenticated;

-- 예전 현장방 파일 정리: 자료실에 없는 첨부를 같은 규칙으로 넣는다 (지운·가린 메시지는 뺀다)
insert into public.site_docs (site_id, category, doc_date, title, note, file_name, file_type, storage_path, size, text, uploaded_by, created_at, message_id)
select r.site_id,
       public.guess_doc_category(a->>'name', a->>'kind' = 'image'),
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
