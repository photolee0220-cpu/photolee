-- 뉴스를 전 직원(현장 직원 포함)에게: 항목(topic)을 붙이고, 읽기는 직원 누구나
alter table public.feasibility_news add column if not exists topic text;
create index if not exists feasibility_news_topic on public.feasibility_news (topic, published_at desc);
-- 예전에 모은 소식의 항목
update public.feasibility_news set topic = case
  when kind = 'law' then 'law'
  when kind = 'notice' and title ~ 'LH' then 'lh'
  when kind = 'notice' then 'gov'
  else 'realty' end
where topic is null;
drop policy if exists "read" on public.feasibility_news;
create policy "read" on public.feasibility_news for select to authenticated using (public.is_member());
