-- 사업성 검토: 법령·조례 개정 감시 (매주 월요일 08:10 KST, 법제처 국가법령정보 API)
--  · 결과는 app_settings 'law_watch' (법령명·공포일·시행일·개정 감지 시각만, 회사 데이터 없음)
--  · 개정이 감지되면 뉴스·법령 목록에 올라가 평일 08:30 알림으로 사업성 검토 담당에게 간다
do $$
begin
  perform cron.unschedule('feas-law-watch') where exists (select 1 from cron.job where jobname = 'feas-law-watch');
  perform cron.schedule('feas-law-watch', '10 23 * * 0', $job$
    select public.call_fn('weekly-summary', '{"mode":"law-watch"}'::jsonb)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;
