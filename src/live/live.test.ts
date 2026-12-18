import { describe, expect, it, vi } from "vitest";
import type { Trade } from "@/types";
import type { TradeMetrics } from "@/engine/trade";
import { FRESH_MS, isFresh, parseMarks, toLiveMarks, type LiveMarks, type LiveSnapshotRow } from "./marks";
import { liveIv, liveUnderlying, quoteProblem, signedLegs, withLive } from "./withLive";
import { applyLive, clearMetricsCache, roundInputs } from "./applyLive";
import { mergeUpdate } from "./useLiveMarks";
import { makeLayer } from "./runtime";

const NOW = Date.parse("2026-12-18T15:00:00Z");
const TODAY = "2026-12-18";
const FIELDS = ["occ", "bid", "ask", "mid", "last", "iv", "delta", "gamma", "theta", "vega", "src_ts", "prev_close"];

function row(marks: unknown[][], over: Partial<LiveSnapshotRow> = {}): LiveSnapshotRow {
  return {
    updated_at: new Date(NOW).toISOString(),
    feed_state: "live",
    session: "regular",
    feed_level: "api",
    last_event_at: new Date(NOW - 3_000).toISOString(),
    fields: FIELDS,
    marks,
    n_symbols: marks.length,
    ...over,
  };
}

const SPY = ["SPY", 599.9, 600.1, 600, null, null, null, null, null, null, null, 594];
const SPY_P590 = ["SPY270115P00590000", 4.9, 5.1, 5.0, null, 0.18, -0.3, 0.01, -0.2, 0.5, null, null];
const SPY_P580 = ["SPY270115P00580000", 2.9, 3.1, 3.0, null, 0.2, -0.2, 0.01, -0.15, 0.4, null, null];

function trade(over: Partial<Trade> = {}): Trade {
  return {
    id: "t1",
    user_id: "u",
    portfolio_id: "p",
    trade_type: "csp",
    ticker: "SPY",
    qty: 2,
    strike: 590,
    strike_2: null,
    premium: 6,
    iv: 0.2,
    expiration: "2027-01-15",
    underlying_price: 590,
    cost_basis: null,
    sector: "ETF",
    beta: 1,
    iv_at_open: 0.2,
    atm_iv_at_open: null,
    underlying_at_open: null,
    iv_skew_ratio: null,
    iv_source: "contract",
    iv_updated_at: null,
    opened_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-18T13:00:00Z",
    ...over,
  };
}

const marksOf = (rows: unknown[][], over: Partial<LiveSnapshotRow> = {}) => toLiveMarks(row(rows, over), NOW);

describe("the row", () => {
  it("reads marks by field name, so appended or reordered fields don't matter", () => {
    const fields = ["mid", "occ", "bid", "ask", "new_thing"];
    const m = parseMarks(fields, [[1.5, "X", 1.4, 1.6, "?"]]);
    expect(m.get("X")).toMatchObject({ occ: "X", bid: 1.4, ask: 1.6, mid: 1.5, iv: null });
  });

  it("is fresh only when not down and the newest value is under a minute old", () => {
    const base = row([]);
    expect(isFresh(base, NOW)).toBe(true);
    expect(isFresh({ ...base, feed_state: "down" }, NOW)).toBe(false);
    expect(isFresh({ ...base, last_event_at: new Date(NOW - FRESH_MS).toISOString() }, NOW)).toBe(false);
    expect(isFresh({ ...base, last_event_at: null }, NOW)).toBe(false);
    // closed or stale say nothing by themselves: the age decides.
    expect(isFresh({ ...base, feed_state: "closed" }, NOW)).toBe(true);
    expect(isFresh(null, NOW)).toBe(false);
  });

  it("merges an update, keeping columns the update leaves out", () => {
    const prev = row([SPY]);
    const next = mergeUpdate(prev, { feed_state: "stale", last_event_at: prev.last_event_at });
    expect(next?.feed_state).toBe("stale");
    expect(next?.marks).toEqual([SPY]);
    expect(mergeUpdate(prev, {} as Partial<LiveSnapshotRow>)).toBe(prev);
  });
});

describe("guards", () => {
  it("drops crossed, one-sided and wide quotes", () => {
    expect(quoteProblem({ bid: 1, ask: 1.1, mid: 1.05 })).toBeNull();
    expect(quoteProblem({ bid: 0, ask: 0.1, mid: 0.05 })).toBe("zero bid or ask");
    expect(quoteProblem({ bid: 1.2, ask: 1.1, mid: 1.15 })).toBe("crossed quote");
    expect(quoteProblem({ bid: 1, ask: 1.5, mid: 1.25 })).toBe("spread 40%");
  });

  it("takes the underlying's mid, else last, and drops big moves", () => {
    const m = parseMarks(FIELDS, [SPY]).get("SPY")!;
    expect(liveUnderlying(m, 590)).toMatchObject({ value: 600, tier: "live" });
    expect(liveUnderlying({ ...m, mid: null, bid: null, ask: null, last: 601 }, 590)).toMatchObject({ value: 601, tier: "live" });
    expect(liveUnderlying(m, 400)).toMatchObject({ value: 400, tier: "stored", reason: "move 50% vs stored" });
    expect(liveUnderlying(undefined, 590)).toMatchObject({ value: 590, tier: "stored", reason: "not streaming" });
  });

  it("keeps the IV inside the skew band around the stored mark", () => {
    const m = parseMarks(FIELDS, [SPY_P590]).get(SPY_P590[0] as string)!;
    expect(liveIv(m, { iv: 0.2, iv_skew_ratio: 1.1 })).toMatchObject({ value: 0.18, tier: "live" });
    // stored ATM is 0.2 / 2 = 0.1; 0.18 / 0.1 = 1.8x, in band
    expect(liveIv(m, { iv: 0.2, iv_skew_ratio: 2 })).toMatchObject({ tier: "live" });
    // stored ATM is 0.2 / 0.04 = 5; 0.18 / 5 is far below the band
    expect(liveIv(m, { iv: 0.2, iv_skew_ratio: 0.04 })).toMatchObject({ value: 0.2, tier: "stored", reason: "IV 0.0x ATM" });
    expect(liveIv({ ...m, iv: null }, { iv: 0.2, iv_skew_ratio: null })).toMatchObject({ reason: "no IV" });
  });
});

describe("withLive", () => {
  it("does nothing when the marks aren't fresh", () => {
    const stale = marksOf([SPY, SPY_P590], { last_event_at: new Date(NOW - 120_000).toISOString() });
    expect(withLive(trade(), stale, TODAY)).toBeNull();
  });

  it("uses the live mid and the leg's IV, and never mutates the trade", () => {
    const t = trade();
    const before = structuredClone(t);
    const lt = withLive(t, marksOf([SPY, SPY_P590]), TODAY)!;
    expect(t).toEqual(before);
    expect(lt.effective.underlying_price).toBe(600);
    expect(lt.effective.iv).toBe(0.18);
    expect(lt.provenance).toBe("live");
    expect(lt.reason).toBeNull();
    expect(lt.underlying.dayChangePct).toBeCloseTo((600 / 594 - 1) * 100, 6);
    // Short 2 puts: market value -5.00 x 200, closing at the ask 5.10.
    expect(lt.market).toEqual({ mid: -1000, natural: -1020, spreadCost: 20 });
    expect(lt.feedGreeks?.delta).toBeCloseTo(0.3 * 200, 6);
  });

  it("falls back per value and says why", () => {
    const wide = ["SPY270115P00590000", 4, 6, 5, null, 0.18, null, null, null, null, null, null];
    const lt = withLive(trade(), marksOf([SPY, wide]), TODAY)!;
    expect(lt.effective.underlying_price).toBe(600);
    expect(lt.effective.iv).toBe(0.2);
    expect(lt.provenance).toBe("live");
    expect(lt.reason).toBe("IV: spread 40%");
  });

  it("shows MODEL for a row that isn't streaming, REFRESHED when every value was dropped", () => {
    expect(withLive(trade({ ticker: "QQQ" }), marksOf([SPY]), TODAY)).toMatchObject({
      provenance: "model",
      reason: "not streaming",
    });
    const crossed = ["SPY", 601, 600, 600.5, null, null, null, null, null, null, null, null];
    const lt = withLive(trade(), marksOf([crossed]), TODAY)!;
    expect(lt.provenance).toBe("refreshed");
    expect(lt.reason).toBe("price: crossed quote · IV: not streaming");
  });

  it("signs spread legs by role, whatever column each strike was entered in", () => {
    const pcs = trade({ trade_type: "pcs", strike: 590, strike_2: 580, premium: 2 });
    expect(signedLegs(pcs, TODAY)).toEqual([
      { occ: "SPY270115P00590000", sign: -1 },
      { occ: "SPY270115P00580000", sign: 1 },
    ]);
    const pds = trade({ trade_type: "pds", strike: 580, strike_2: 590 });
    expect(signedLegs(pds, TODAY).map((l) => l.sign)).toEqual([-1, 1]);
    const lt = withLive(pcs, marksOf([SPY, SPY_P590, SPY_P580]), TODAY)!;
    // Short 590 at 5.00, long 580 at 3.00, two contracts.
    expect(lt.market?.mid).toBeCloseTo(-400, 6);
    expect(lt.market?.natural).toBeCloseTo((-5.1 + 2.9) * 200, 6);
  });

  it("values shares at the mid and leaves their IV alone", () => {
    const sh = trade({ trade_type: "shares", qty: 10, strike: null, expiration: null, iv: 0.25 });
    const lt = withLive(sh, marksOf([SPY]), TODAY)!;
    expect(lt.iv).toBeNull();
    expect(lt.effective.iv).toBe(0.25);
    expect(lt.market).toEqual({ mid: 6000, natural: 5999, spreadCost: 1 });
  });
});

describe("applyLive", () => {
  const fakeMetrics = (t: Trade): TradeMetrics =>
    ({ value: 0, expectedProfit: t.underlying_price ?? 0, greeks: { delta: 0, theta: 0, vega: 0 } }) as unknown as TradeMetrics;

  it("leaves stale positions untouched", () => {
    const pos = { trade: trade(), metrics: fakeMetrics(trade()) };
    const stale: LiveMarks = { ...marksOf([SPY]), fresh: false };
    const [out] = applyLive([pos], stale, { today: TODAY });
    expect(out.trade).toBe(pos.trade);
    expect(out.metrics).toBe(pos.metrics);
    expect(out.live).toBeNull();
  });

  it("reruns the model once per rounded input, keeping the stored row for edits", () => {
    clearMetricsCache();
    const compute = vi.fn(fakeMetrics);
    const pos = { trade: trade(), metrics: fakeMetrics(trade()) };
    const a = applyLive([pos], marksOf([SPY, SPY_P590]), { today: TODAY, compute });
    const tick = ["SPY", 599.92, 600.12, 600.02, null, null, null, null, null, null, null, 594];
    const b = applyLive([pos], marksOf([tick, SPY_P590]), { today: TODAY, compute });
    expect(compute).toHaveBeenCalledTimes(1);
    expect(a[0].stored).toBe(pos.trade);
    expect(a[0].trade.underlying_price).toBe(600);
    expect(b[0].metrics).toBe(a[0].metrics);
  });

  it("rounds options to four figures and shares to the cent", () => {
    expect(roundInputs(trade({ underlying_price: 600.02, iv: 0.18123 }))).toEqual({ underlying_price: 600, iv: 0.181 });
    expect(roundInputs(trade({ trade_type: "shares", underlying_price: 600.023 })).underlying_price).toBe(600.02);
  });

  it("returns the same array for the same positions", () => {
    const layer = makeLayer(marksOf([SPY]));
    const ps = [{ trade: trade({ ticker: "QQQ" }), metrics: fakeMetrics(trade()) }];
    expect(layer.apply(ps)).toBe(layer.apply(ps));
  });
});
