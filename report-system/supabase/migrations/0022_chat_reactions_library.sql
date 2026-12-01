-- 채팅 공감 표시 + 자료실(파일 글자 읽어 두기, AI 요약 저장)
--  · 공감: 방 인원만 보고 누른다
--  · 채팅에 올린 PDF·엑셀·한글·워드의 글자를 올린 사람 화면에서 읽어 저장 → 자료실 검색·AI에 쓴다
--  · AI 요약은 한 번 만들면 저장해 두고 다시 쓴다 (비용 절약)

-- ───────────── 공감 ─────────────
create table public.chat_reactions (
  message_id uuid not null references public.chat_messages (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (message_id, member_id, emoji)
);
alter table public.chat_reactions enable row level security;
create policy "read" on public.chat_reactions for select to authenticated
  using (exists (select 1 from public.chat_messages m where m.id = message_id and public.is_room_member(m.room_id)));

create or replace function public.toggle_reaction(p_message uuid, p_emoji text) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  if p_emoji not in ('👍', '✅', '❤️', '😊', '🙏', '😮') then raise exception '쓸 수 없는 공감입니다.'; end if;
  select room_id into r from public.chat_messages where id = p_message and not deleted;
  if r is null then raise exception '메시지를 찾을 수 없습니다.'; end if;
  if not public.is_room_member(r) then raise exception '이 방에 들어가 있지 않습니다.'; end if;
  if exists (select 1 from public.chat_reactions where message_id = p_message and member_id = auth.uid() and emoji = p_emoji) then
    delete from public.chat_reactions where message_id = p_message and member_id = auth.uid() and emoji = p_emoji;
  else
    insert into public.chat_reactions (message_id, member_id, emoji) values (p_message, auth.uid(), p_emoji);
  end if;
end $$;

-- ───────────── 채팅 파일 글자 ─────────────
create table public.file_texts (
  path text primary key,
  message_id uuid references public.chat_messages (id) on delete cascade,
  room_id uuid references public.chat_rooms (id) on delete cascade,
  text text not null default '',
  created_at timestamptz not null default now()
);
create index file_texts_room_idx on public.file_texts (room_id);
alter table public.file_texts enable row level security;
-- 방 인원 또는 전체 자료실 권한(1:1 제외)
create policy "read" on public.file_texts for select to authenticated using (
  public.is_room_member(room_id)
  or (public.can_see_archive() and exists (select 1 from public.chat_rooms c where c.id = room_id and c.kind <> 'dm'))
);

-- 메시지를 쓴 사람만, 그 메시지에 붙은 파일의 글자를 저장한다
create or replace function public.save_file_texts(p_message uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare m public.chat_messages; it jsonb; n int := 0;
begin
  select * into m from public.chat_messages where id = p_message;
  if m.id is null or m.author_id <> auth.uid() then raise exception '내가 보낸 메시지가 아닙니다.'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    continue when not exists (select 1 from jsonb_array_elements(m.attachments) a where a->>'path' = it->>'path');
    continue when btrim(coalesce(it->>'text', '')) = '';
    insert into public.file_texts (path, message_id, room_id, text) values (it->>'path', m.id, m.room_id, left(it->>'text', 200000))
    on conflict (path) do update set text = excluded.text;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ───────────── AI 요약 저장 ─────────────
create table public.file_summaries (
  path text primary key,
  summary text not null,
  model text,
  created_at timestamptz not null default now()
);
alter table public.file_summaries enable row level security;
create policy "archive" on public.file_summaries for select to authenticated using (public.can_see_archive());

-- ───────────── 자료실 목록에 글자 붙이기 ─────────────
create or replace function public.archive_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_see_archive() then raise exception '전체 자료실을 볼 권한이 없습니다.'; end if;
  return coalesce((select jsonb_agg(x order by x->>'at' desc) from (
    select x from (
      select jsonb_build_object('id', m.id::text || ':' || coalesce(a->>'id', a->>'path'), 'kind', case when a->>'kind' = 'image' then 'photo' else 'file' end,
        'name', coalesce(a->>'name', '파일'), 'bucket', 'talk-files', 'path', a->>'path', 'size', coalesce((a->>'size')::bigint, 0), 'at', m.created_at,
        'authorId', m.author_id, 'source', 'chat', 'siteId', r.site_id, 'roomId', r.id, 'roomName', r.name, 'messageId', m.id, 'category', m.doc_category,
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
        'siteId', d.site_id, 'roomId', null, 'roomName', null, 'messageId', null, 'category', d.category, 'text', left(coalesce(d.text, ''), 4000))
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

alter publication supabase_realtime add table public.chat_reactions;

revoke all on function public.toggle_reaction(uuid, text), public.save_file_texts(uuid, jsonb) from public, anon;
grant execute on function public.toggle_reaction(uuid, text), public.save_file_texts(uuid, jsonb) to authenticated;
