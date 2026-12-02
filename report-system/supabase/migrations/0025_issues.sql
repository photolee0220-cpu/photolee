-- 이슈 기록장 · 사람별 기록 (찐관리자 admin 계정만)
--  · AI(weekly-summary, mode 'issues-scan' / 'issues-step')가 일일·주간보고를 읽고 "이슈 후보"를 만든다
--  · 관리자가 확인한 후보만 기록장(issues)에 들어간다 (화면이 직접 넣고 고친다)
--  · [대표님께 공유]한 이슈·메모만 대표님이 읽는다. 다른 관리자·직원은 못 본다
--  · 매일 밤 0시 40분(한국 시간) 전날 보고를 읽는다. 지난 보고 전체 읽기는 화면에서 시작하고 5분마다 이어서 읽는다

create table public.issues (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  category text not null default 'etc' check (category in ('complaint', 'defect', 'safety', 'client', 'design', 'material', 'schedule', 'cost', 'etc')),
  site_id uuid references public.sites (id) on delete set null,
  department_id uuid references public.departments (id) on delete set null,
  member_ids uuid[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'done')),
  opened_on date not null,
  closed_on date,
  resolution text not null default '',
  lesson text not null default '',
  shared boolean not null default false,
  shared_at timestamptz,
  events jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index issues_site on public.issues (site_id, category, opened_on);
alter table public.issues enable row level security;
create policy "owner" on public.issues for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "ceo shared" on public.issues for select to authenticated using (shared and public.is_ceo());

-- AI가 찾은 후보 (확인 대기). target_issue_id가 있으면 기존 이슈에 덧붙일 내용
create table public.issue_candidates (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid,
  target_issue_id uuid references public.issues (id) on delete cascade,
  title text not null default '',
  category text not null default 'etc',
  site_id uuid references public.sites (id) on delete set null,
  department_id uuid references public.departments (id) on delete set null,
  member_ids uuid[] not null default '{}',
  events jsonb not null default '[]',
  resolution text not null default '',
  lesson text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  created_at timestamptz not null default now()
);
create index issue_candidates_status on public.issue_candidates (status, created_at);
alter table public.issue_candidates enable row level security;
create policy "owner" on public.issue_candidates for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- AI 읽기 진행 상태 (서버 함수만 쓴다). next_date부터 7일씩 나눠 읽는다
create table public.issue_scans (
  id uuid primary key default gen_random_uuid(),
  from_date date not null,
  to_date date not null,
  next_date date not null,
  status text not null check (status in ('running', 'done', 'error')),
  total int not null default 0,
  done int not null default 0,
  found int not null default 0,
  error text,
  model text,
  started_at timestamptz not null default now(),
  step_at timestamptz,
  finished_at timestamptz
);
alter table public.issue_scans enable row level security;
create policy "owner" on public.issue_scans for select to authenticated using (public.is_owner());

-- 이미 읽은 날 (같은 날을 두 번 읽지 않는다)
create table public.issue_scan_days (
  date date primary key,
  scanned_at timestamptz not null default now()
);
alter table public.issue_scan_days enable row level security;
create policy "owner" on public.issue_scan_days for select to authenticated using (public.is_owner());

-- 관리자 메모 (사람별 기록, 인사평가 참고)
create table public.member_notes (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  date date not null,
  kind text not null default 'note' check (kind in ('good', 'concern', 'note')),
  text text not null check (length(trim(text)) > 0),
  shared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index member_notes_member on public.member_notes (member_id, date);
alter table public.member_notes enable row level security;
create policy "owner" on public.member_notes for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "ceo shared" on public.member_notes for select to authenticated using (shared and public.is_ceo());

-- 매일 00:40 KST(= 15:40 UTC) 전날 보고 읽기, 진행 중인 읽기는 5분마다 이어서
do $$
begin
  perform cron.unschedule('issues-nightly') where exists (select 1 from cron.job where jobname = 'issues-nightly');
  perform cron.schedule('issues-nightly', '40 15 * * *', $job$
    select public.call_fn('weekly-summary', jsonb_build_object('mode', 'issues-scan', 'nightly', true,
      'from', ((now() at time zone 'Asia/Seoul')::date - 1)::text, 'to', ((now() at time zone 'Asia/Seoul')::date - 1)::text))
    where exists (select 1 from public.issue_scan_days)
  $job$);
  perform cron.unschedule('issues-step') where exists (select 1 from cron.job where jobname = 'issues-step');
  perform cron.schedule('issues-step', '*/5 * * * *', $job$
    select public.call_fn('weekly-summary', '{"mode":"issues-step"}'::jsonb)
    where exists (select 1 from public.issue_scans where status = 'running' and (step_at is null or step_at < now() - interval '4 minutes'))
  $job$);
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;

-- ───────────── 백업에 이슈 기록장 포함 (관리자 메모는 넣지 않는다: 다른 관리자도 백업을 받을 수 있어서) ─────────────
create or replace function public.make_backup(p_kind text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  doc jsonb;
  new_id bigint;
begin
  doc := jsonb_build_object(
    'version', 5,
    'created_at', now(),
    'tables', jsonb_build_object(
      'departments', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.departments t),
      'members', (select coalesce(jsonb_agg(t order by t.name), '[]') from public.members t),
      'dept_view_grants', (select coalesce(jsonb_agg(t), '[]') from public.dept_view_grants t),
      'stages', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.stages t),
      'site_fields', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.site_fields t),
      'sites', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.sites t),
      'weeks', (select coalesce(jsonb_agg(t order by t.id), '[]') from public.weeks t),
      'entries', (select coalesce(jsonb_agg(t order by t.week_id), '[]') from public.entries t),
      'directives', (select coalesce(jsonb_agg(t order by t.week_id), '[]') from public.directives t),
      'comments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.comments t),
      'photos', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.photos t),
      'attachments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.attachments t),
      'daily_reports', (select coalesce(jsonb_agg(t order by t.date), '[]') from public.daily_reports t),
      'daily_photos', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.daily_photos t),
      'daily_comments', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.daily_comments t),
      'day_status', (select coalesce(jsonb_agg(t order by t.start_date), '[]') from public.day_status t),
      'calendar_events', (select coalesce(jsonb_agg(t order by t.start_date), '[]') from public.calendar_events t),
      'ai_summaries', (select coalesce(jsonb_agg(t), '[]') from public.ai_summaries t),
      'app_settings', (select coalesce(jsonb_agg(t), '[]') from public.app_settings t),
      'notices', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.notices t),
      'notice_reads', (select coalesce(jsonb_agg(t), '[]') from public.notice_reads t),
      'inquiries', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.inquiries t),
      'site_docs', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.site_docs t),
      'chat_rooms', (select coalesce(jsonb_agg(t), '[]') from public.chat_rooms t),
      'chat_room_members', (select coalesce(jsonb_agg(t), '[]') from public.chat_room_members t),
      'chat_messages', (select coalesce(jsonb_agg(t order by t.created_at), '[]') from public.chat_messages t where t.created_at > now() - interval '90 days'),
      'issues', (select coalesce(jsonb_agg(t order by t.opened_on), '[]') from public.issues t)
    )
  );
  insert into public.backups (kind, created_by, size_bytes, data)
  values (p_kind, auth.uid(), octet_length(doc::text), doc) returning id into new_id;
  delete from public.backups where id not in (select id from public.backups order by created_at desc limit 12);
  return new_id;
end $$;
revoke all on function public.make_backup(text) from public, anon, authenticated;
