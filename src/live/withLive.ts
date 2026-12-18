/**
 * The merge of a stored trade and the live marks. Pure, and never mutates the trade.
 *
 * The model keeps its inputs (underlying_price and iv); live marks only improve
 * them. Each input comes from the stream when its mark is good, and otherwise
 * stays at the stored value with the reason it was dropped:
 *
 * - underlying_price: the underlying's mid (last if there's no mid);
 * - iv (options): the IV of the leg at `strike` (the short leg of a credit spread).
 *
 * A value is dropped when its quote is crossed or has a zero side, when the
 * spread is wider than MAX_REL_SPREAD of the mid, when the price moved more than
 * MAX_QUOTE_MOVE_PCT from the stored one, or when the IV is outside the skew band
 * around the stored mark. Bid, ask and mid, the market value and the feed's
 * Greeks are for display only.
 */
import { spreadLegs } from "@/engine/spread";
import { MAX_QUOTE_MOVE_PCT } from "@/lib/refreshPortfolio";
import { legs as occLegs, tickerSymbol, todayEt } from "@/lib/occ";
import type { Trade, TradeType } from "@/types";
import type { LiveMarks, Mark } from "./marks";

/** The widest bid-ask spread, as a fraction of the mid, a value is taken from. */
export const MAX_REL_SPREAD = 0.3;
/** A live IV outside this multiple of the ATM IV implied by the stored mark is dropped. */
export const SKEW_BAND_LO = 0.4;
export const SKEW_BAND_HI = 3.0;

export type Tier = "live" | "stored";
export type Provenance = "live" | "refreshed" | "model";

export interface Input {
  value: number | null;
  tier: Tier;
  /** Why the live value wasn't used; null when it was. */
  reason: string | null;
}

export interface LegQuote {
  occ: string;
  /** +1 long, -1 short. */
  sign: 1 | -1;
  bid: number | null;
  ask: number | null;
  mid: number | null;
  iv: number | null;
  streaming: boolean;
}

export interface LiveTrade {
  tradeId: string;
  /** The trade with the effective inputs: what the model runs on. Never written back. */
  effective: Trade;
  underlying: Input & { live: number | null; prevClose: number | null; dayChangePct: number | null };
  /** Null for shares, whose iv is realized vol. */
  iv: Input | null;
  legs: LegQuote[];
  /** Signed: long positive, short negative. Null when a quote is missing. */
  market: { mid: number; natural: number; spreadCost: number } | null;
  /** The position's Greeks from the feed, in the model's units. Null when a leg has none. */
  feedGreeks: { delta: number; theta: number; vega: number } | null;
  provenance: Provenance;
  /** The first reason a value fell back, for the chip's tooltip. */
  reason: string | null;
}

const SHORT_SINGLE = new Set<TradeType>(["csp", "short_put", "cc", "short_call"]);

const pct = (x: number) => `${Math.round(x * 100)}%`;
const cents = (x: number) => Math.round(x * 100) / 100;
const marketOf = (mid: number, natural: number) => ({
  mid: cents(mid),
  natural: cents(natural),
  spreadCost: cents(mid - natural),
});

/** Why a quote can't be used, or null if it can. */
export function quoteProblem(m: Pick<Mark, "bid" | "ask" | "mid">): string | null {
  const { bid, ask } = m;
  if (bid == null || ask == null) return null; // nothing to judge it by
  if (bid <= 0 || ask <= 0) return "zero bid or ask";
  if (bid > ask) return "crossed quote";
  const mid = m.mid ?? (bid + ask) / 2;
  if (mid > 0 && (ask - bid) / mid > MAX_REL_SPREAD) return `spread ${pct((ask - bid) / mid)}`;
  return null;
}

export function liveUnderlying(m: Mark | undefined, stored: number | null): Input & { live: number | null } {
  const held = (reason: string): Input & { live: number | null } => ({
    value: stored,
    tier: "stored",
    reason,
    live: m ? (m.mid ?? m.last) : null,
  });
  if (!m) return held("not streaming");
  const price = m.mid ?? m.last;
  if (price == null || !(price > 0)) return held("no quote");
  const q = m.mid != null ? quoteProblem(m) : null;
  if (q) return held(q);
  if (stored != null && stored > 0) {
    const move = Math.abs(price / stored - 1) * 100;
    if (move > MAX_QUOTE_MOVE_PCT) return held(`move ${Math.round(move)}% vs stored`);
  }
  return { value: price, tier: "live", reason: null, live: price };
}

export function liveIv(
  m: Mark | undefined,
  stored: Pick<Trade, "iv" | "iv_skew_ratio">,
): Input {
  const held = (reason: string): Input => ({ value: stored.iv, tier: "stored", reason });
  if (!m) return held("not streaming");
  if (m.iv == null || !(m.iv > 0) || m.iv > 5) return held("no IV");
  const q = quoteProblem(m);
  if (q) return held(q);
  // The ATM IV the stored mark implies; the live IV must sit in the same band
  // around it that the chain read uses.
  const ratio = stored.iv_skew_ratio;
  if (ratio != null && ratio > 0 && stored.iv > 0) {
    const atm = stored.iv / ratio;
    const r = m.iv / atm;
    if (r < SKEW_BAND_LO || r > SKEW_BAND_HI) return held(`IV ${r.toFixed(1)}x ATM`);
  }
  return { value: m.iv, tier: "live", reason: null };
}

/** The trade's option legs with their signs, in the order strike, strike_2. */
export function signedLegs(trade: Trade, today: string): { occ: string; sign: 1 | -1 }[] {
  const syms = occLegs(trade, today);
  if (syms.length === 0) return [];
  const sp = spreadLegs(trade.trade_type, trade.strike, trade.strike_2);
  if (sp) {
    const strikes = [trade.strike, trade.strike_2];
    return syms.map((occ, i) => ({ occ, sign: strikes[i] === sp.short ? -1 : 1 }));
  }
  return syms.map((occ) => ({ occ, sign: SHORT_SINGLE.has(trade.trade_type) ? -1 : 1 }));
}

/**
 * The trade with live inputs where they pass, or null when the marks aren't fresh
 * (the page then behaves exactly as it does without them).
 */
export function withLive(trade: Trade, live: LiveMarks, today = todayEt()): LiveTrade | null {
  if (!live.fresh) return null;
  const ticker = tickerSymbol(trade.ticker);
  const um = live.bySymbol.get(ticker);
  const u = liveUnderlying(um, trade.underlying_price);
  const prevClose = um?.prevClose ?? null;
  const dayChangePct =
    u.live != null && prevClose != null && prevClose > 0 ? (u.live / prevClose - 1) * 100 : null;

  const isShares = trade.trade_type === "shares";
  const sl = isShares ? [] : signedLegs(trade, today);
  const legs: LegQuote[] = sl.map(({ occ, sign }) => {
    const m = live.bySymbol.get(occ);
    return {
      occ,
      sign,
      bid: m?.bid ?? null,
      ask: m?.ask ?? null,
      mid: m?.mid ?? null,
      iv: m?.iv ?? null,
      streaming: !!m,
    };
  });

  let iv: Input | null = null;
  if (!isShares) {
    iv = sl.length ? liveIv(live.bySymbol.get(sl[0].occ), trade) : { value: trade.iv, tier: "stored", reason: "not streaming" };
  }

  const effective: Trade = {
    ...trade,
    underlying_price: u.tier === "live" ? u.value : trade.underlying_price,
    iv: iv && iv.tier === "live" && iv.value != null ? iv.value : trade.iv,
  };

  const mult = isShares ? trade.qty : 100 * trade.qty;
  let market: LiveTrade["market"] = null;
  let feedGreeks: LiveTrade["feedGreeks"] = null;
  if (isShares) {
    if (um?.mid != null && um.bid != null) {
      market = marketOf(um.mid * mult, um.bid * mult);
    }
    feedGreeks = { delta: trade.qty, theta: 0, vega: 0 };
  } else if (legs.length && legs.every((l) => l.mid != null && l.bid != null && l.ask != null)) {
    let mid = 0;
    let natural = 0;
    for (const l of legs) {
      mid += l.sign * l.mid! * mult;
      // Closing at the worse side: sell longs at the bid, buy shorts back at the ask.
      natural += l.sign * (l.sign > 0 ? l.bid! : l.ask!) * mult;
    }
    market = marketOf(mid, natural);
  }
  if (!isShares && legs.length) {
    const ms = legs.map((l) => live.bySymbol.get(l.occ));
    if (ms.every((m) => m && m.delta != null && m.theta != null && m.vega != null)) {
      feedGreeks = { delta: 0, theta: 0, vega: 0 };
      legs.forEach((l, i) => {
        feedGreeks!.delta += l.sign * ms[i]!.delta! * mult;
        feedGreeks!.theta += l.sign * ms[i]!.theta! * mult;
        feedGreeks!.vega += l.sign * ms[i]!.vega! * mult;
      });
    }
  }

  const anyLive = u.tier === "live" || iv?.tier === "live";
  const notStreaming = !um && legs.every((l) => !l.streaming);
  const provenance: Provenance = anyLive ? "live" : notStreaming ? "model" : "refreshed";
  const dropped = [
    u.tier === "stored" ? `price: ${u.reason}` : null,
    iv?.tier === "stored" ? `IV: ${iv.reason}` : null,
  ].filter((r): r is string => r != null);
  const reason = provenance === "model" ? "not streaming" : dropped.join(" · ") || null;

  return {
    tradeId: trade.id,
    effective,
    underlying: { ...u, prevClose, dayChangePct },
    iv,
    legs,
    market,
    feedGreeks,
    provenance,
    reason,
  };
}
