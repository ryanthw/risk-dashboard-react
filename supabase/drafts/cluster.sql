-- =====================================================================================
-- DRAFT: the cluster page's live data (cluster → Supabase → this dashboard).
--
-- NOT A MIGRATION YET. It lives in supabase/drafts/ so that no `supabase db push` picks it
-- up by accident. Nothing reads these tables today: the page runs on seeded demo data
-- (src/features/cluster/demo). When it is approved, `git mv` it to
-- supabase/migrations/00NN_cluster.sql. The page's side: docs/cluster-data.md.
--
-- Shape of the flow:
--
--   the cluster's coordinator ── writes (as cluster_sync) ──▶ cluster_* tables
--                             ◀── reads cluster_commands ────  (owner inserts a command)
--   browser ── select + Realtime, as the owner, under RLS ──▶ cluster_* tables
--
-- The browser never calls the cluster and never holds a cluster token. Every table is
-- owner-only by row-level security: a signed-in non-owner reads zero rows and cannot
-- insert a command. The bundle is public, so the UI's owner check is never the boundary.
-- =====================================================================================

-- ---- who the owner is ---------------------------------------------------------------
-- One row per account allowed to see the live cluster: in practice, one. It is filled
-- by hand in the SQL editor (insert into cluster_owners values ('<auth user id>')), so no
-- user id or email ever appears in this public repo.

create table if not exists public.cluster_owners (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

alter table public.cluster_owners enable row level security;

-- A user can see only their own row: the page's owner check is "is there a row for me".
create policy cluster_owners_self on public.cluster_owners
  for select to authenticated using (user_id = auth.uid());

-- Security definer, so policies on the other tables can ask without exposing the table.
create or replace function public.is_cluster_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.cluster_owners where user_id = auth.uid());
$$;

revoke all on function public.is_cluster_owner() from public, anon;
grant execute on function public.is_cluster_owner() to authenticated;

-- ---- mirror tables (written only by the coordinator) ------------------------------------
-- The page's types (src/features/cluster/types.ts) map these columns 1:1. Ids are the
-- cluster's own. Nothing secret is mirrored: no tokens, file paths or node addresses.

-- Coordinator liveness: when it started and when it last wrote here.
create table if not exists public.cluster_status (
  id                      boolean primary key default true check (id),  -- one row
  coordinator_started_at  timestamptz,
  last_sync_at            timestamptz not null default now(),
  -- The highest event id mirrored: a restarted coordinator resumes from here
  -- instead of uploading everything again. 0: nothing mirrored yet.
  last_event_id           bigint not null default 0
);

create table if not exists public.cluster_nodes (
  id               text primary key,
  labels           jsonb not null default '{}',
  slots            integer not null,
  mem_gb           real,
  perf             real,
  state            text not null check (state in ('online', 'offline')),
  draining         boolean not null default false,
  drain_reason     text,
  agent_version    text,
  connected_at     timestamptz,
  last_seen        timestamptz,
  -- What the node's running tasks hold.
  active_tasks     integer not null default 0,
  mem_reserved_gb  real not null default 0,
  -- 1-minute load average; null when not reported.
  load_1m          real,
  synced_at        timestamptz not null default now()
);

create table if not exists public.cluster_jobs (
  id               uuid primary key,
  type             text not null,
  params           jsonb not null default '{}',
  cpu              smallint not null,
  mem_gb           real not null,
  gpu              boolean not null,
  priority         smallint not null,
  idempotency_key  text,
  deadline         timestamptz,
  max_retries      smallint not null,
  submitted_by     text not null,
  state            text not null check (state in
                     ('awaiting_approval', 'queued', 'running', 'succeeded', 'failed', 'cancelled')),
  n_tasks          integer not null,
  n_succeeded      integer not null default 0,
  n_failed         integer not null default 0,
  n_cancelled      integer not null default 0,
  est_cpu_hours    real not null default 0,
  approved_by      text,
  error            text,
  created_at       timestamptz not null,
  started_at       timestamptz,
  finished_at      timestamptz,
  synced_at        timestamptz not null default now()
);
-- The page's job list: newest first, filtered by state or type.
create index if not exists cluster_jobs_created_idx on public.cluster_jobs (created_at desc, id desc);
create index if not exists cluster_jobs_state_created_idx on public.cluster_jobs (state, created_at desc);
create index if not exists cluster_jobs_type_created_idx on public.cluster_jobs (type, created_at desc);

-- A job's tasks, with their results and artifact references.
create table if not exists public.cluster_tasks (
  id           uuid primary key,
  job_id       uuid not null references public.cluster_jobs (id) on delete cascade,
  seq          integer not null,
  state        text not null check (state in
                 ('held', 'queued', 'leased', 'running', 'succeeded', 'failed', 'cancelled')),
  params       jsonb not null default '{}',
  cpu          smallint not null,
  mem_gb       real not null,
  cost         real not null default 0,
  node_id      text,
  attempt      integer not null default 0,
  failures     integer not null default 0,
  progress     real,
  result       jsonb,
  artifacts    text[] not null default '{}',
  error        text,
  created_at   timestamptz not null,
  leased_at    timestamptz,
  started_at   timestamptz,
  finished_at  timestamptz,
  unique (job_id, seq)
);
create index if not exists cluster_tasks_active_node_idx on public.cluster_tasks (node_id)
  where state in ('leased', 'running');

-- Schedule definitions and their next fire.
create table if not exists public.cluster_schedules (
  name        text primary key,
  cron        text,
  after       text,
  timezone    text not null,
  enabled     boolean not null,
  job_type    text not null,
  next_fire   timestamptz,
  synced_at   timestamptz not null default now()
);

-- Each schedule run (or missed run). The run's job state comes from cluster_jobs.
create table if not exists public.cluster_schedule_runs (
  name        text not null,
  fire_at     timestamptz not null,
  job_id      uuid,           -- no FK: a run can be synced before its job, and jobs age out
  note        text,
  manual      boolean not null default false,
  created_at  timestamptz not null,
  primary key (name, fire_at)
);

-- The live feed's events, with the cluster's own ids so the browser can dedupe and order.
-- A short window (the coordinator deletes older rows): a live feed, not history.
create table if not exists public.cluster_events (
  id       bigint primary key,
  ts       timestamptz not null,
  kind     text not null,
  job_id   uuid,
  task_id  uuid,
  node_id  text,
  data     jsonb not null default '{}'
);
create index if not exists cluster_events_ts_idx on public.cluster_events (ts desc);

-- ---- commands (the only thing the browser writes) ------------------------------------
-- The owner inserts a row; the coordinator picks up pending rows, carries each out, and
-- writes back status and message. The browser shows "accepted" until then.

create table if not exists public.cluster_commands (
  id             uuid primary key default gen_random_uuid(),
  requested_by   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind           text not null check (kind in
                   ('cancel_job', 'approve_job', 'drain_node', 'resume_node', 'run_schedule')),
  job_id         uuid,
  node_id        text,
  schedule_name  text,
  reason         text check (char_length(reason) <= 200),  -- CancelBody / DrainBody limit
  status         text not null default 'pending' check (status in
                   ('pending', 'accepted', 'done', 'rejected')),
  message        text,
  result         jsonb,
  created_at     timestamptz not null default now(),
  picked_up_at   timestamptz,
  finished_at    timestamptz,
  -- Exactly the target its kind needs.
  check (
    (kind in ('cancel_job', 'approve_job') and job_id is not null and node_id is null and schedule_name is null)
    or (kind in ('drain_node', 'resume_node') and node_id is not null and job_id is null and schedule_name is null)
    or (kind = 'run_schedule' and schedule_name is not null and job_id is null and node_id is null)
  )
);
create index if not exists cluster_commands_pending_idx on public.cluster_commands (created_at)
  where status = 'pending';

-- ---- row-level security ---------------------------------------------------------------

alter table public.cluster_status        enable row level security;
alter table public.cluster_nodes         enable row level security;
alter table public.cluster_jobs          enable row level security;
alter table public.cluster_tasks         enable row level security;
alter table public.cluster_schedules     enable row level security;
alter table public.cluster_schedule_runs enable row level security;
alter table public.cluster_events        enable row level security;
alter table public.cluster_commands      enable row level security;

-- Mirrors: the owner reads; nobody writes through the API. The coordinator writes as
-- cluster_sync, under its own policies (below).
create policy cluster_status_owner_read        on public.cluster_status        for select to authenticated using (public.is_cluster_owner());
create policy cluster_nodes_owner_read         on public.cluster_nodes         for select to authenticated using (public.is_cluster_owner());
create policy cluster_jobs_owner_read          on public.cluster_jobs          for select to authenticated using (public.is_cluster_owner());
create policy cluster_tasks_owner_read         on public.cluster_tasks         for select to authenticated using (public.is_cluster_owner());
create policy cluster_schedules_owner_read     on public.cluster_schedules     for select to authenticated using (public.is_cluster_owner());
create policy cluster_schedule_runs_owner_read on public.cluster_schedule_runs for select to authenticated using (public.is_cluster_owner());
create policy cluster_events_owner_read        on public.cluster_events        for select to authenticated using (public.is_cluster_owner());

-- Commands: the owner inserts pending commands as themself, and reads their own.
-- No update or delete from the browser: only the coordinator moves a command on.
create policy cluster_commands_owner_insert on public.cluster_commands
  for insert to authenticated
  with check (public.is_cluster_owner() and requested_by = auth.uid() and status = 'pending'
              and message is null and result is null and picked_up_at is null and finished_at is null);
create policy cluster_commands_owner_read on public.cluster_commands
  for select to authenticated using (public.is_cluster_owner() and requested_by = auth.uid());

-- Belt and braces on top of RLS: anon gets nothing, authenticated gets exactly the
-- verbs above (Supabase grants all on new public tables by default).
revoke all on public.cluster_owners, public.cluster_status, public.cluster_nodes,
  public.cluster_jobs, public.cluster_tasks, public.cluster_schedules,
  public.cluster_schedule_runs, public.cluster_events, public.cluster_commands
  from anon, authenticated;
grant select on public.cluster_owners, public.cluster_status, public.cluster_nodes,
  public.cluster_jobs, public.cluster_tasks, public.cluster_schedules,
  public.cluster_schedule_runs, public.cluster_events, public.cluster_commands
  to authenticated;
grant insert (kind, job_id, node_id, schedule_name, reason) on public.cluster_commands to authenticated;

-- ---- the writer ------------------------------------------------------------------------
-- The coordinator connects as cluster_sync, never as the service role: it can
-- touch the cluster_* tables and nothing else in the project. Give it a password once,
-- in the SQL editor, and keep the connection string on the server only:
--   alter role cluster_sync login password '<generated>';
-- (Through the pooler the user name is cluster_sync.<project-ref>.)
do $$
begin
  if not exists (select from pg_roles where rolname = 'cluster_sync') then
    create role cluster_sync nologin;
  end if;
end
$$;

grant usage on schema public to cluster_sync;
grant select, insert, update, delete on public.cluster_status, public.cluster_nodes,
  public.cluster_jobs, public.cluster_tasks, public.cluster_schedules,
  public.cluster_schedule_runs, public.cluster_events to cluster_sync;
-- Commands: it claims and answers them, and prunes old ones; it never creates one.
grant select, update, delete on public.cluster_commands to cluster_sync;
-- Owners: read only, to re-check every command's requester.
grant select on public.cluster_owners to cluster_sync;

create policy cluster_status_sync        on public.cluster_status        for all to cluster_sync using (true) with check (true);
create policy cluster_nodes_sync         on public.cluster_nodes         for all to cluster_sync using (true) with check (true);
create policy cluster_jobs_sync          on public.cluster_jobs          for all to cluster_sync using (true) with check (true);
create policy cluster_tasks_sync         on public.cluster_tasks         for all to cluster_sync using (true) with check (true);
create policy cluster_schedules_sync     on public.cluster_schedules     for all to cluster_sync using (true) with check (true);
create policy cluster_schedule_runs_sync on public.cluster_schedule_runs for all to cluster_sync using (true) with check (true);
create policy cluster_events_sync        on public.cluster_events        for all to cluster_sync using (true) with check (true);
create policy cluster_commands_sync      on public.cluster_commands      for all to cluster_sync using (true) with check (true);
create policy cluster_owners_sync        on public.cluster_owners        for select to cluster_sync using (true);

-- ---- realtime ---------------------------------------------------------------------------
-- The page subscribes to new events (its subscribe()) and to its commands' status changes.
-- Realtime applies the select policies above, so only the owner receives them.
alter publication supabase_realtime add table public.cluster_events, public.cluster_commands;
