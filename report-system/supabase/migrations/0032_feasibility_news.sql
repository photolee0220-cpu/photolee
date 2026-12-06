-- 사업성 검토: 뉴스·법령·공고 (평일 아침 서버가 모으고, 새 소식이 있으면 사업성 검토를 볼 수 있는 사람에게 알림)
create table public.feasibility_news (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('news', 'law', 'notice')),
  title text not null,
  url text not null unique,
  source text not null default '',
  keyword text not null default '',
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index feasibility_news_published on public.feasibility_news (published_at desc);
alter table public.feasibility_news enable row level security;
create policy "read" on public.feasibility_news for select to authenticated using (public.can_feasibility());

-- 평일 08:15 KST 모으기, 08:30 KST 알림 (UTC 일~목 23:15·23:30)
do $$
begin
  perform cron.unschedule('feas-news-collect') where exists (select 1 from cron.job where jobname = 'feas-news-collect');
  perform cron.schedule('feas-news-collect', '15 23 * * 0-4', $job$
    select public.call_fn('weekly-summary', '{"mode":"news-collect"}'::jsonb)
  $job$);
  perform cron.unschedule('feas-news-push') where exists (select 1 from cron.job where jobname = 'feas-news-push');
  perform cron.schedule('feas-news-push', '30 23 * * 0-4', $job$
    select public.call_fn('notify', '{"action":"feas-news"}'::jsonb)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;
