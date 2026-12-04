-- 사업성 검토 3단계: 국토부 실거래가 (공공데이터포털)
--  · market_trades: 받아 온 원자료 보관 (시군구 × 종류 × 달). 서버(함수)만 읽고 쓴다 — 같은 달을 여러 번 부르지 않게
--  · market_stats: 지역별 분기 통계 (중위 평당가 만원·거래 수). 사업성 검토를 볼 수 있는 사람만 읽는다
--  · geocode_cache: 지번 → 위치 (지도). 서버만
--  · 예약 작업: 매시 17분에 조금씩 모은다 (하루 호출 한도 안에서). 다 모이면 새 달·최근 석 달만 받는다

create table public.market_trades (
  lawd_cd text not null,
  kind text not null check (kind in ('land', 'officetel', 'rowhouse', 'commercial')),
  ym text not null check (ym ~ '^\d{4}-\d{2}$'),
  rows jsonb not null default '[]',
  fetched_at timestamptz not null default now(),
  primary key (lawd_cd, kind, ym)
);
alter table public.market_trades enable row level security;

create table public.market_stats (
  region_code text not null,
  kind text not null check (kind in ('land', 'officetel', 'rowhouse', 'commercial')),
  quarter text not null check (quarter ~ '^\d{4}Q[1-4]$'),
  median numeric,
  count int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (region_code, kind, quarter)
);
alter table public.market_stats enable row level security;
create policy "read" on public.market_stats for select to authenticated using (public.can_feasibility());

create table public.geocode_cache (
  addr text primary key,
  lat double precision,
  lng double precision,
  created_at timestamptz not null default now()
);
alter table public.geocode_cache enable row level security;

do $$
begin
  perform cron.unschedule('market-step') where exists (select 1 from cron.job where jobname = 'market-step');
  perform cron.schedule('market-step', '17 * * * *', $job$
    select public.call_fn('weekly-summary', '{"mode":"market-step"}'::jsonb)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;
