-- =====================================================================================
-- Live marks for the owner's open positions (the cluster → Supabase → this dashboard).
--
-- One row, live_snapshot, holds the latest bid/ask/mid and Greeks of every symbol in the
-- book. The cluster's live-data writer (role live_sync) rewrites it in place: about every
-- 15 s while values change, at least once a minute during market hours as a heartbeat,
-- and once with feed_state 'closed' when the session ends. The page reads the row on load
-- and subscribes to it through Realtime while the tab is visible.
--
-- Owner-only, like the cluster_* tables (0013): RLS lets only is_cluster_owner() read it.
-- live_sync can read the owner's open trades (only the columns needed to name the
-- contracts) and write this row; nothing else. This migration only adds: the existing
-- policies on trades are unchanged.
-- =====================================================================================

create table if not exists public.live_snapshot (
  id             boolean primary key default true check (id),  -- one row
  -- When the writer wrote the row.
  updated_at     timestamptz not null default now(),
  -- live: streaming. stale: market open but no new value for 60 s. down: the feed is
  -- unavailable. closed: outside market hours; the marks are the last values.
  feed_state     text not null check (feed_state in ('live', 'stale', 'down', 'closed')),
  session        text not null check (session in ('pre', 'regular', 'post', 'closed')),
  -- 'api' is real time; any other value means delayed data.
  feed_level     text,
  -- The newest value's arrival time among the marks. The page shows the data's age
  -- from this and treats the row as stale 60 s after it, whatever feed_state says.
  last_event_at  timestamptz,
  -- The name of each position in a mark, e.g. {occ,bid,ask,mid,last,iv,delta,...}.
  -- Read positions by name: fields may be appended later.
  fields         text[] not null default '{}',
  -- One array per symbol, in the order of fields. Symbols are OCC without padding: an
  -- equity or index is its ticker (SPY); an option is root, yymmdd, C or P, and the
  -- strike x 1000 in 8 digits (SPY261218C00600000). Missing values are null; src_ts
  -- is the exchange's time in epoch milliseconds.
  marks          jsonb not null default '[]',
  n_symbols      integer not null default 0
);

alter table public.live_snapshot enable row level security;

create policy live_snapshot_owner_read on public.live_snapshot
  for select to authenticated using (public.is_cluster_owner());

-- Belt and braces on top of RLS (Supabase grants all on new public tables by default).
revoke all on public.live_snapshot from anon, authenticated;
grant select on public.live_snapshot to authenticated;

-- ---- the writer ------------------------------------------------------------------------
-- The writer connects as live_sync, never as the service role. Give it a password once,
-- in the SQL editor, and keep the connection string on the cluster only:
--   alter role live_sync login password '<generated>';
-- (Through the pooler the user name is live_sync.<project-ref>.)
do $$
begin
  if not exists (select from pg_roles where rolname = 'live_sync') then
    create role live_sync nologin;
  end if;
end
$$;

grant usage on schema public to live_sync;

-- The row.
grant select, insert, update on public.live_snapshot to live_sync;
create policy live_snapshot_sync_read   on public.live_snapshot for select to live_sync using (true);
create policy live_snapshot_sync_insert on public.live_snapshot for insert to live_sync with check (true);
create policy live_snapshot_sync_update on public.live_snapshot for update to live_sync using (true) with check (true);

-- The owner's open trades, read only, and only the columns that name a contract.
grant select (user_id, ticker, trade_type, strike, strike_2, expiration, qty)
  on public.trades to live_sync;
create policy trades_live_sync_read on public.trades
  for select to live_sync
  using (user_id in (select user_id from public.cluster_owners));
grant select on public.cluster_owners to live_sync;
create policy cluster_owners_live_sync on public.cluster_owners
  for select to live_sync using (true);
-- The existing "trades owner" policy applies to every role, so reading trades also calls
-- auth.uid() (null for live_sync: that policy matches nothing). Grant it only if the
-- role can't already call it, and never fail the migration over it.
do $$
begin
  if not has_function_privilege('live_sync', 'auth.uid()', 'execute') then
    grant execute on function auth.uid() to live_sync;
  end if;
exception when insufficient_privilege then
  raise warning 'live_sync cannot call auth.uid(): grant execute on function auth.uid() to live_sync';
end
$$;

-- ---- realtime ---------------------------------------------------------------------------
-- The page subscribes to the row's updates. Realtime applies the select policy above, so
-- only the owner receives them.
alter publication supabase_realtime add table public.live_snapshot;
