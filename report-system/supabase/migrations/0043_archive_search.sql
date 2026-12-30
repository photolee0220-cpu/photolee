-- 자료실 낱말 찾기: 파일 본문 전체에서 찾는다 (목록에는 앞 4,000자만 담겨 있어 긴 PDF 뒤쪽 말은 못 찾았다)
--  · 전체 자료실을 볼 수 있는 사람만. 띄어쓰기가 달라도 찾고, 찾은 곳 앞뒤 글을 함께 돌려준다
create or replace function public.archive_search(p_word text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w text := regexp_replace(coalesce(p_word, ''), '[^0-9A-Za-z가-힣]', '', 'g'); re text;
begin
  if not public.can_see_archive() then raise exception '전체 자료실을 볼 권한이 없습니다.'; end if;
  w := left(w, 40);
  if length(w) < 1 then return '{}'::jsonb; end if;
  re := array_to_string(regexp_split_to_array(w, ''), '\s*');
  return coalesce((select jsonb_object_agg(x.id, x.s) from (
    select m.id::text || ':' || coalesce(a->>'id', a->>'path') as id, substring(coalesce(ft.text, sd.text) from '(?i).{0,30}' || re || '.{0,60}') as s
    from public.chat_messages m
    join public.chat_rooms r on r.id = m.room_id and r.kind <> 'dm'
    cross join lateral jsonb_array_elements(m.attachments) a
    left join public.file_texts ft on ft.path = a->>'path'
    left join public.site_docs sd on sd.storage_path = a->>'path'
    where not m.deleted and m.hidden_at is null and coalesce(a->>'path', '') <> '' and coalesce(ft.text, sd.text) ~* re
    union all
    select d.id::text, substring(d.text from '(?i).{0,30}' || re || '.{0,60}') from public.site_docs d where d.message_id is null and d.text ~* re
  ) x where x.id is not null), '{}'::jsonb);
end $$;
revoke all on function public.archive_search(text) from public, anon;
grant execute on function public.archive_search(text) to authenticated;
