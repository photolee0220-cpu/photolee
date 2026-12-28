-- 업무 분석 3단계: 요청할 때만, 최소 4주 기간으로 분석 (토큰 줄이기)
--  · 매주 자동 분석(workmap-weekly)을 끈다
--  · 주마다 부서 보고를 싼 모델(Haiku)로 '한 일 목록'으로 줄여 work_digests에 보관 → 다시 분석할 때 재사용
--  · 본 분석은 4주 이상의 요약을 모아 부서마다 한 번 (기본 Sonnet, 정밀 분석만 Opus) → work_job_results
--  · 여러 부서의 'SD오피스에 만들면 좋은 기능'은 분석이 끝날 때 하나로 모아 work_jobs.features에 둔다
--  · 찐관리자(admin 계정)만 읽는다. 쓰기는 서버 함수만

create table if not exists public.work_jobs (
  id uuid primary key default gen_random_uuid(),
  period_from date not null,
  period_to date not null,
  department_ids uuid[] not null default '{}',
  deep boolean not null default false,
  status text not null check (status in ('digesting', 'running', 'done', 'error')),
  batch_id text,
  total int not null default 0,
  done int not null default 0,
  error text,
  model text,
  meta jsonb not null default '{}'::jsonb,
  features jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.work_jobs enable row level security;
drop policy if exists "owner" on public.work_jobs;
create policy "owner" on public.work_jobs for select to authenticated using (public.is_owner());
drop policy if exists "owner delete" on public.work_jobs;
create policy "owner delete" on public.work_jobs for delete to authenticated using (public.is_owner());

create table if not exists public.work_digests (
  department_id uuid not null references public.departments (id) on delete cascade,
  week_id date not null,
  report_count int not null default 0,
  digest text not null,
  model text,
  created_at timestamptz not null default now(),
  primary key (department_id, week_id)
);
alter table public.work_digests enable row level security;
drop policy if exists "owner" on public.work_digests;
create policy "owner" on public.work_digests for select to authenticated using (public.is_owner());

create table if not exists public.work_job_results (
  job_id uuid not null references public.work_jobs (id) on delete cascade,
  department_id uuid not null references public.departments (id) on delete cascade,
  report_count int not null default 0,
  result jsonb not null,
  model text,
  created_at timestamptz not null default now(),
  primary key (job_id, department_id)
);
alter table public.work_job_results enable row level security;
drop policy if exists "owner" on public.work_job_results;
create policy "owner" on public.work_job_results for select to authenticated using (public.is_owner());

alter table public.work_ideas add column if not exists job_id uuid references public.work_jobs (id) on delete set null;

-- 매주 자동 분석 끄기 · 결과 모으기는 진행 중인 분석이 있을 때만
do $$
begin
  perform cron.unschedule('workmap-weekly') where exists (select 1 from cron.job where jobname = 'workmap-weekly');
  perform cron.unschedule('workmap-collect') where exists (select 1 from cron.job where jobname = 'workmap-collect');
  perform cron.schedule('workmap-collect', '*/5 * * * *', $job$
    select public.call_fn('weekly-summary', '{"mode":"workmap-collect"}'::jsonb)
    where exists (select 1 from public.work_runs where status = 'running' and batch_id is not null)
       or exists (select 1 from public.work_jobs where status in ('digesting', 'running') and batch_id is not null)
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;
