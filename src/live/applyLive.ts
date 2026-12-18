/**
 * Positions with live inputs: the model rerun on the effective inputs, memoized.
 *
 * deriveTradeMetrics runs 50k simulations per trade, so a tick every 15 s can't
 * rerun it for every row. Live inputs are rounded (the underlying to four
 * significant figures for options, to the cent for shares; IV to 0.05 vol
 * points) and the metrics cached by (trade, its last edit, rounded inputs), so a
 * row reruns only when its inputs move past that grain.
 */
import { deriveTradeMetrics, type TradeMetrics } from "@/engine/trade";
import type { Position } from "@/engine/portfolio";
import type { Trade } from "@/types";
import type { LiveMarks } from "./marks";
import { withLive, type LiveTrade } from "./withLive";

export interface LivePosition extends Position {
  /** The row as stored: what edits, closes and archives act on. */
  stored: Trade;
  /** Null when the marks aren't fresh. */
  live: LiveTrade | null;
}

const MAX_CACHE = 400;
const cache = new Map<string, TradeMetrics>();

function sig4(x: number): number {
  if (!(x > 0)) return x;
  const step = 10 ** (Math.floor(Math.log10(x)) - 3);
  return Math.round(x / step) * step;
}

/** The live inputs at the grain the model is rerun at. */
export function roundInputs(t: Trade): { underlying_price: number | null; iv: number } {
  const S = t.underlying_price;
  if (t.trade_type === "shares") {
    return { underlying_price: S == null ? S : Math.round(S * 100) / 100, iv: t.iv };
  }
  return {
    underlying_price: S == null ? S : Number(sig4(S).toPrecision(6)),
    iv: Math.round(t.iv * 2000) / 2000,
  };
}

export function metricsFor(
  t: Trade,
  compute: (t: Trade) => TradeMetrics = deriveTradeMetrics,
): TradeMetrics {
  const key = `${t.id}|${t.updated_at}|${t.underlying_price}|${t.iv}`;
  const hit = cache.get(key);
  if (hit) {
    // Refresh its place so the eviction below drops the least recently used.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const m = compute(t);
  cache.set(key, m);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  return m;
}

export function clearMetricsCache() {
  cache.clear();
}

export function applyLive(
  positions: Position[],
  live: LiveMarks,
  opts: { today?: string; compute?: (t: Trade) => TradeMetrics } = {},
): LivePosition[] {
  return positions.map((pos) => {
    const lt = withLive(pos.trade, live, opts.today);
    if (!lt) return { ...pos, stored: pos.trade, live: null };
    const eff: Trade = { ...lt.effective, ...roundInputs(lt.effective) };
    const same = eff.underlying_price === pos.trade.underlying_price && eff.iv === pos.trade.iv;
    if (same) return { trade: pos.trade, metrics: pos.metrics, stored: pos.trade, live: lt };
    const metrics = metricsFor(eff, opts.compute);
    if (pos.trade.trade_type !== "shares") {
      return { trade: eff, metrics, stored: pos.trade, live: lt };
    }
    // Shares are valued at the exact price, not the rounded one.
    const value = (lt.effective.underlying_price ?? 0) * lt.effective.qty;
    return {
      trade: lt.effective,
      metrics: { ...metrics, value, maxLoss: value, maxGain: value * 0.5 },
      stored: pos.trade,
      live: lt,
    };
  });
}
