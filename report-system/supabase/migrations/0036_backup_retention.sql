-- 백업 보관: 수동 백업(점검·관리자 [지금 백업])이 매주 자동 백업을 밀어내지 않게 종류별로 따로 남긴다
--  · 자동(매주 일요일) 백업: 최근 12개 (약 3달)
--  · 수동 백업: 최근 3개

create or replace function public.prune_backups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.backups where kind = 'manual'
    and id not in (select id from public.backups where kind = 'manual' order by created_at desc limit 3);
  delete from public.backups where kind = 'auto'
    and id not in (select id from public.backups where kind = 'auto' order by created_at desc limit 12);
  return null;
end $$;

drop trigger if exists backups_prune on public.backups;
create trigger backups_prune after insert on public.backups
  for each statement execute function public.prune_backups();

-- make_backup 끝의 '전체 최근 12개' 정리를 15개(자동 12 + 수동 3)로 늘린다
do $$
declare src text;
begin
  select pg_get_functiondef('public.make_backup(text)'::regprocedure) into src;
  if position('limit 12);' in src) > 0 then
    execute replace(src, 'order by created_at desc limit 12);', 'order by created_at desc limit 15);');
  end if;
end $$;
