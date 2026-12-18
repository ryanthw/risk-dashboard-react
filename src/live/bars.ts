/**
 * The live_bars rows (supabase/migrations/0016_live_bars.sql), valued as net liquidity.
 *
 * Each bar is valued with the dashboard's own model, so the 1D and 1W lines meet the
 * daily snapshots without a jump: cash, plus shares at the price, less the cost to
 * close short options, plus the value of long ones, where an option's value is its
 * entry premium plus or minus its expected profit.
 *
 * The expected profit is the model's, in closed form. The Monte Carlo behind the
 * position metrics simulates zero-drift GBM, and under zero drift the expected payoff
 * of an option is its Black-Scholes price at r = 0, so this is the same expectation
 * without the sampling noise, and cheap enough for 156 bars of a whole book.
 *
 * The positions valued at a bar are the ones in its `book`: open trades first, then
 * trades closed since, each matched by its symbols and quantity.
 */
import { bsPrice } from "@/engine/blackScholes";
import { spreadLegs } from "@/engine/spread";
import { legs as occLegs, tickerSymbol, todayEt } from "@/lib/occ";
import { CREDIT_TYPES, type CashFlow, type HistoryTrade, type Trade, type TradeType } from "@/types";
import { parseMarks, type Mark, type Session } from "./marks";
import { liveIv, liveUnderlying } from "./withLive";

export interface LiveBarRow {
  bar_at: string;
  session: Exclude<Session, "closed">;
  fields: string[];
  marks: unknown[][];
  book: [string, number][];
  n_symbols: number;
}

export interface Bar {
  t: number;
  session: Exclude<Session, "closed">;
  bySymbol: Map<string, Mark>;
  book: Map<string, number>;
}

export interface BarPoint {
  t: number;
  session: Exclude<Session, "closed">;
  netLiq: number;
}

export const BAR_MS = 5 * 60_000;
const MS_PER_YEAR = 365 * 86_400_000;

export function parseBar(r: LiveBarRow): Bar {
  const book = new Map<string, number>();
  for (const e of Array.isArray(r.book) ? r.book : []) {
    if (Array.isArray(e) && typeof e[0] === "string" && Number.isFinite(Number(e[1]))) {
      book.set(e[0], (book.get(e[0]) ?? 0) + Number(e[1]));
    }
  }
  return {
    t: Date.parse(r.bar_at),
    session: r.session,
    bySymbol: parseMarks(r.fields ?? [], (r.marks ?? []) as unknown[][]),
    book,
  };
}

/** What the valuation needs of a position: a trade, or a closed one rebuilt as one. */
type Valued = Pick<
  Trade,
  "trade_type" | "ticker" | "qty" | "strike" | "strike_2" | "premium" | "expiration" | "underlying_price" | "iv" | "iv_skew_ratio"
>;

export function fromClosed(h: HistoryTrade): Valued | null {
  if (h.qty == null || h.trade_type == null) return null;
  return {
    trade_type: h.trade_type,
    ticker: h.ticker,
    qty: h.qty,
    strike: h.strike,
    strike_2: h.strike_2,
    premium: h.premium,
    expiration: h.expiration,
    underlying_price: h.underlying_at_close,
    iv: h.iv_at_close || h.iv_at_open || 0,
    iv_skew_ratio: null,
  };
}

/** The model's expected P&L for a position, in closed form (zero drift). */
export function expectedProfit(t: Valued, S: number, iv: number, T: number): number {
  const mult = 100 * t.qty;
  const prem = t.premium ?? 0;
  const K = t.strike ?? 0;
  const call = (k: number) => bsPrice(S, k, T, iv, 0, "call");
  const put = (k: number) => bsPrice(S, k, T, iv, 0, "put");
  switch (t.trade_type) {
    case "shares":
      return 0;
    case "long_call":
      return (call(K) - prem) * mult;
    case "long_put":
      return (put(K) - prem) * mult;
    case "short_call":
    case "cc":
      return (prem - call(K)) * mult;
    case "short_put":
    case "csp":
      return (prem - put(K)) * mult;
    default: {
      const sp = spreadLegs(t.trade_type, t.strike, t.strike_2);
      if (!sp) return 0;
      const price = sp.kind === "call" ? call : put;
      const credit = t.trade_type === "pcs" || t.trade_type === "ccs";
      const net = (credit ? 1 : -1) * Math.abs(prem) * mult;
      return (sp.long == null ? 0 : price(sp.long) * mult) - (sp.short == null ? 0 : price(sp.short) * mult) + net;
    }
  }
}

const isCredit = (t: TradeType) => CREDIT_TYPES.includes(t);

/** The position's contribution to net liquidity, as netLiquidity() counts it. */
export function contribution(t: Valued, S: number, iv: number, T: number): number {
  if (t.trade_type === "shares") return S * t.qty;
  const value = Math.abs(t.premium ?? 0) * 100 * t.qty;
  const ep = expectedProfit(t, S, iv, T);
  return isCredit(t.trade_type) ? -(value - ep) : value + ep;
}

/** The symbols a position is held under at a bar, and how many of each. */
function holding(t: Valued, today: string): [string, number][] {
  if (t.trade_type === "shares") return [[tickerSymbol(t.ticker), Math.abs(t.qty)]];
  const syms = occLegs(t, today);
  // A position whose legs don't all have symbols can't be matched against the book.
  const want = t.strike_2 != null && ["pcs", "ccs", "cds", "pds"].includes(t.trade_type) ? 2 : 1;
  if (syms.length !== want) return [];
  return syms.map((s) => [s, Math.abs(t.qty)]);
}

function expiryMs(expiration: string | null): number | null {
  if (!expiration) return null;
  // As the position metrics count it: midnight at the start of the expiration date.
  const t = new Date(`${expiration.slice(0, 10)}T00:00:00`).getTime();
  return Number.isFinite(t) ? t : null;
}

export interface BookContext {
  trades: Trade[];
  closed: HistoryTrade[];
  /** The portfolio's cash now. */
  cash: number;
  /** The cash ledger: a bar's cash is today's less the flows after it. */
  flows: Pick<CashFlow, "ts" | "amount">[];
}

export function valueBar(bar: Bar, ctx: BookContext): number {
  const today = todayEt(new Date(bar.t));
  const left = new Map(bar.book);
  let netLiq = ctx.cash;
  for (const f of ctx.flows) if (Date.parse(f.ts) > bar.t) netLiq -= Number(f.amount);

  const candidates: Valued[] = [
    ...ctx.trades,
    ...ctx.closed.map(fromClosed).filter((t): t is Valued => t != null),
  ];
  for (const t of candidates) {
    const h = holding(t, today);
    if (!h.length || !h.every(([s, q]) => Math.abs(left.get(s) ?? 0) >= q - 1e-9)) continue;
    for (const [s, q] of h) {
      const v = left.get(s)!;
      left.set(s, v - Math.sign(v) * q);
    }
    const u = liveUnderlying(bar.bySymbol.get(tickerSymbol(t.ticker)), t.underlying_price);
    const S = u.value ?? 0;
    let iv = t.iv;
    if (t.trade_type !== "shares") {
      const leg = h[0][0];
      const r = liveIv(bar.bySymbol.get(leg), t);
      iv = r.value ?? t.iv;
    }
    const exp = expiryMs(t.expiration);
    const T = exp == null ? 0 : Math.max(exp - bar.t, 0) / MS_PER_YEAR;
    netLiq += contribution(t, S, iv, T);
  }
  return netLiq;
}

export function valueBars(rows: LiveBarRow[], ctx: BookContext): BarPoint[] {
  return rows
    .map(parseBar)
    .filter((b) => Number.isFinite(b.t))
    .sort((a, b) => a.t - b.t)
    .map((b) => ({ t: b.t, session: b.session, netLiq: valueBar(b, ctx) }));
}

/** Milliseconds until a bar written at the next boundary should be readable. */
export function msToNextBar(now: number, settleMs = 20_000): number {
  return BAR_MS - (now % BAR_MS) + settleMs;
}
