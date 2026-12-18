import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mean, simulatePayoff, stdDev } from "@/engine/monteCarlo";
import { netLiquidity } from "@/engine/portfolio";
import type { TradeMetrics } from "@/engine/trade";
import { fakeSupabase } from "@/test/fakeSupabase";
import type { HistoryTrade, Trade } from "@/types";
import { expectedProfit, msToNextBar, valueBar, valueBars, parseBar, type LiveBarRow } from "./bars";
import { etDayStart, readBars } from "./useLiveBars";

const FIELDS = ["occ", "bid", "ask", "mid", "last", "iv", "delta", "gamma", "theta", "vega", "src_ts", "prev_close"];
const BAR_AT = "2026-12-18T15:00:00Z"; // 10:00 New York
const PUT = "SPY270115P00590000";
const LONG = "SPY270115P00580000";

function trade(over: Partial<Trade> = {}): Trade {
  return {
    id: "t1", user_id: "u", portfolio_id: "p", trade_type: "csp", ticker: "SPY", qty: 2,
    strike: 590, strike_2: null, premium: 6, iv: 0.2, expiration: "2027-01-15",
    underlying_price: 590, cost_basis: null, sector: "ETF", beta: 1, iv_at_open: 0.2,
    atm_iv_at_open: null, underlying_at_open: null, iv_skew_ratio: null, iv_source: "contract",
    iv_updated_at: null, opened_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-18T13:00:00Z",
    ...over,
  };
}

function bar(marks: unknown[][], book: [string, number][], at = BAR_AT): LiveBarRow {
  return { bar_at: at, session: "regular", fields: FIELDS, marks, book, n_symbols: marks.length };
}

const SPY = ["SPY", 599.9, 600.1, 600, null, null, null, null, null, null, null, 594];
const PUTM = [PUT, 4.9, 5.1, 5, null, 0.18, null, null, null, null, null, null];
const LONGM = [LONG, 2.9, 3.1, 3, null, 0.2, null, null, null, null, null, null];

describe("the closed-form expectation", () => {
  it("matches the Monte Carlo the page uses", () => {
    for (const t of [
      trade(),
      trade({ trade_type: "pcs", strike: 590, strike_2: 580, premium: 2 }),
      trade({ trade_type: "long_call", strike: 610, premium: 4 }),
      trade({ trade_type: "cds", strike: 600, strike_2: 620, premium: 5 }),
    ]) {
      const T = 28 / 365;
      const sims = 400_000;
      const pnl = simulatePayoff({ ...t, underlying_price: 600, iv: 0.2 }, T, sims);
      const cf = expectedProfit(t, 600, 0.2, T);
      // Within five standard errors of the simulation's mean.
      expect(Math.abs(cf - mean(pnl))).toBeLessThan((5 * stdDev(pnl)) / Math.sqrt(sims));
    }
  });
});

describe("valueBar", () => {
  const ctx = { trades: [trade()], closed: [], cash: 10_000, flows: [] };

  it("agrees with the page's net liquidity on the same inputs", () => {
    const b = parseBar(bar([SPY, PUTM], [[PUT, -2]]));
    const t = trade({ underlying_price: 600, iv: 0.18 });
    const T = (Date.parse("2027-01-15T00:00:00") - Date.parse(BAR_AT)) / (365 * 86_400_000);
    const metrics = { value: 6 * 200, expectedProfit: mean(simulatePayoff(t, T, 400_000)) };
    const viaModel = netLiquidity([{ trade: t, metrics: metrics as TradeMetrics }], 10_000);
    expect(Math.abs(valueBar(b, ctx) - viaModel)).toBeLessThan(15);
  });

  it("values only what the bar's book holds", () => {
    const empty = parseBar(bar([SPY, PUTM], []));
    expect(valueBar(empty, ctx)).toBe(10_000);
  });

  it("takes cash back to the bar through the ledger", () => {
    const b = parseBar(bar([], []));
    const flows = [
      { ts: "2026-12-18T14:00:00Z", amount: 500 }, // before the bar: already in it
      { ts: "2026-12-18T16:00:00Z", amount: 1_000 }, // after: not yet
    ];
    expect(valueBar(b, { ...ctx, trades: [], flows })).toBe(9_000);
  });

  it("values a position closed since, rebuilt from its history row", () => {
    const closed = {
      trade_type: "pcs", ticker: "SPY", qty: 1, strike: 590, strike_2: 580, premium: 2,
      expiration: "2027-01-15", underlying_at_close: 605, iv_at_close: 0.2, iv_at_open: 0.2,
    } as unknown as HistoryTrade;
    const b = parseBar(bar([SPY, PUTM, LONGM], [[PUT, -1], [LONG, 1]]));
    const v = valueBar(b, { trades: [], closed: [closed], cash: 0, flows: [] });
    expect(v).toBeLessThan(0); // a credit spread is a cost to close
    expect(v).toBeGreaterThan(-1_000);
  });

  it("values shares at the bar's mid", () => {
    const sh = trade({ trade_type: "shares", qty: 10, strike: null, expiration: null });
    const b = parseBar(bar([SPY], [["SPY", 10]]));
    expect(valueBar(b, { trades: [sh], closed: [], cash: 0, flows: [] })).toBe(6_000);
  });

  it("sorts bars and drops bad ones", () => {
    const pts = valueBars(
      [bar([], [], "2026-12-18T15:05:00Z"), bar([], [], "nope"), bar([], [], BAR_AT)],
      { trades: [], closed: [], cash: 1, flows: [] },
    );
    expect(pts.map((p) => new Date(p.t).toISOString())).toEqual(["2026-12-18T15:00:00.000Z", "2026-12-18T15:05:00.000Z"]);
  });
});

describe("reading the bars", () => {
  it("finds the New York day's start in winter and summer", () => {
    expect(new Date(etDayStart(Date.parse("2026-12-18T20:00:00Z"))).toISOString()).toBe("2026-12-18T05:00:00.000Z");
    expect(new Date(etDayStart(Date.parse("2026-07-01T02:00:00Z"))).toISOString()).toBe("2026-06-30T04:00:00.000Z");
  });

  it("re-reads just after the next boundary", () => {
    expect(msToNextBar(Date.parse("2026-12-18T15:03:00Z"))).toBe(2 * 60_000 + 20_000);
  });

  it("reads 1D from the latest day that has bars", async () => {
    const fake = fakeSupabase({ live_bars: [{ bar_at: "2026-12-18T20:55:00Z" }] });
    await readBars(fake.client as unknown as SupabaseClient, "1D");
    expect(fake.calls.from).toEqual(["live_bars", "live_bars"]);
  });
});
