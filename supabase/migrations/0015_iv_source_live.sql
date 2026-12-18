-- =====================================================================================
-- 'live' as a source of a position's IV.
--
-- When the owner refreshes while the live_snapshot row (0014) is fresh, a position's
-- iv can come from the streamed contract: iv_source = 'live', iv_updated_at = the
-- refresh. Everything else is unchanged: the other sources keep their meaning, and
-- atm_iv_at_open is still stamped only from a chain read on the opening day.
--
-- Only widens a check. Apply it before the app version that writes 'live'.
-- =====================================================================================

alter table public.trades drop constraint if exists trades_iv_source_chk;
alter table public.trades add constraint trades_iv_source_chk
  check (iv_source is null or iv_source in
         ('entry', 'contract', 'atm_skew', 'last_good', 'live'));

comment on column public.trades.iv_source is
  'How `iv` was last set: entry | contract | atm_skew | last_good | live.';

-- history_trades.iv_source has no check; it copies the trade's value at archive.
comment on column public.history_trades.iv_source is
  'Provenance of iv_at_close: entry | contract | atm_skew | last_good | live.';
