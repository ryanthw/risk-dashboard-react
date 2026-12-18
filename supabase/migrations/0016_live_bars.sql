-- =====================================================================================
-- Five-minute bars of the owner's live marks, for the Dashboard's 1D and 1W charts.
--
-- The cluster's live-data writer (role live_sync, 0014) inserts one row at each
-- 5-minute boundary while the feed streams (pre, regular and post sessions; never
-- while it is down), and once a day deletes rows older than 8 days. At most 156 bars a
-- day of a few KB each, so about 6 MB for 8 days.
--
-- Each bar holds the marks at the bar's close, in the layout of live_snapshot (0014),
-- and the book held at that moment, so an earlier bar is valued with the positions of
-- its time. The page reads the bars for a window and re-reads at each bar boundary:
-- there is no Realtime on this table.
--
-- Owner-only, like live_snapshot: RLS lets only is_cluster_owner() read it.
-- This migration only adds.
-- =====================================================================================

create table if not exists public.live_bars (
  -- The bar's start, on a 5-minute boundary.
  bar_at     timestamptz primary key
             check (extract(epoch from bar_at)::bigint % 300 = 0
                    and extract(epoch from bar_at) = floor(extract(epoch from bar_at))),
  -- The session the bar belongs to, for the 1D chart's shading.
  session    text not null check (session in ('pre', 'regular', 'post')),
  -- As in live_snapshot: the name of each position in a mark, and one array per symbol.
  -- Read positions by name: fields may be appended later.
  fields     text[] not null default '{}',
  marks      jsonb not null default '[]',
  -- The positions held at the bar: [[symbol, signed quantity], ...], with symbols as in
  -- marks. Shares are the ticker and a share count; an option is the OCC symbol and a
  -- contract count. Short positions are negative.
  book       jsonb not null default '[]',
  n_symbols  integer not null default 0
);

alter table public.live_bars enable row level security;

create policy live_bars_owner_read on public.live_bars
  for select to authenticated using (public.is_cluster_owner());

revoke all on public.live_bars from anon, authenticated;
grant select on public.live_bars to authenticated;

-- ---- the writer ------------------------------------------------------------------------
-- Insert the bars and delete old ones. Select only because a delete's where clause reads
-- bar_at.
grant select, insert, delete on public.live_bars to live_sync;
create policy live_bars_sync_read   on public.live_bars for select to live_sync using (true);
create policy live_bars_sync_insert on public.live_bars for insert to live_sync with check (true);
create policy live_bars_sync_delete on public.live_bars for delete to live_sync using (true);
