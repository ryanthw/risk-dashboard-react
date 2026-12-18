/**
 * The live tier of Refresh: the streamed values that pass the guards, read once.
 *
 * Loaded with import() from refreshPortfolio only when the caller is the owner,
 * and used only when the live_snapshot row is fresh. Per value, Refresh then
 * falls through to the edge functions: live → quote API (underlyings) or chain
 * (IV) → held and announced.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { tickerSymbol, todayEt } from "@/lib/occ";
import type { Trade } from "@/types";
import { readLiveSnapshot, toLiveMarks, type LiveSnapshotRow } from "./marks";
import { liveIv, liveUnderlying, signedLegs } from "./withLive";

export interface LiveTier {
  /** Ticker (as the trades spell it) → live price that passed the guards. */
  prices: Map<string, number>;
  /** Trade id → the strike leg's live IV that passed the guards. */
  ivs: Map<string, number>;
  /** Values that streamed but were dropped, with the reason. */
  dropped: { ticker: string; what: "price" | "IV"; reason: string }[];
}

/** The usable live values, or null when the row isn't fresh. */
export function liveTier(row: LiveSnapshotRow | null, trades: Trade[], now: Date): LiveTier | null {
  const marks = toLiveMarks(row, now.getTime());
  if (!marks.fresh) return null;
  const today = todayEt(now);
  const tier: LiveTier = { prices: new Map(), ivs: new Map(), dropped: [] };

  for (const tk of new Set(trades.map((t) => t.ticker))) {
    const stored = trades.find((t) => t.ticker === tk)?.underlying_price ?? null;
    const u = liveUnderlying(marks.bySymbol.get(tickerSymbol(tk)), stored);
    if (u.tier === "live" && u.value != null) tier.prices.set(tk, u.value);
    else if (u.reason !== "not streaming") tier.dropped.push({ ticker: tk, what: "price", reason: u.reason ?? "" });
  }

  for (const t of trades) {
    if (t.trade_type === "shares") continue;
    const legs = signedLegs(t, today);
    if (!legs.length) continue;
    const r = liveIv(marks.bySymbol.get(legs[0].occ), t);
    if (r.tier === "live" && r.value != null) tier.ivs.set(t.id, r.value);
    else if (r.reason !== "not streaming") tier.dropped.push({ ticker: t.ticker, what: "IV", reason: r.reason ?? "" });
  }
  return tier;
}

export async function readLiveTier(
  client: SupabaseClient,
  trades: Trade[],
  now: Date,
): Promise<LiveTier | null> {
  return liveTier(await readLiveSnapshot(client), trades, now);
}
