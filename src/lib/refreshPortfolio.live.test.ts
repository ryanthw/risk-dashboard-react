import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeSupabase } from "@/test/fakeSupabase";
import type { Portfolio, Trade } from "@/types";
import { liveSummary, refreshPortfolio } from "./refreshPortfolio";

const NOW = new Date();
const EXP = new Date(NOW.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
const yymmdd = `${EXP.slice(2, 4)}${EXP.slice(5, 7)}${EXP.slice(8, 10)}`;
const SPY_PUT = `SPY${yymmdd}P00590000`;
const FIELDS = ["occ", "bid", "ask", "mid", "last", "iv", "delta", "gamma", "theta", "vega", "src_ts", "prev_close"];

const portfolio: Portfolio = { id: "p1", user_id: "u", name: "Main", cash: 10_000, created_at: "2026-01-01" };

function trade(over: Partial<Trade>): Trade {
  return {
    id: "t",
    user_id: "u",
    portfolio_id: "p1",
    trade_type: "csp",
    ticker: "SPY",
    qty: 1,
    strike: 590,
    strike_2: null,
    premium: 6,
    iv: 0.2,
    expiration: EXP,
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
    opened_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...over,
  };
}

const csp = trade({ id: "t1" });
const shares = trade({ id: "t2", trade_type: "shares", ticker: "AAPL", qty: 10, strike: null, expiration: null, iv: 0.3, underlying_price: 250 });

function liveRow(marks: unknown[][], ageMs = 2_000) {
  return {
    updated_at: NOW.toISOString(),
    feed_state: "live",
    session: "regular",
    feed_level: "api",
    last_event_at: new Date(NOW.getTime() - ageMs).toISOString(),
    fields: FIELDS,
    marks,
    n_symbols: marks.length,
  };
}

const SPY = ["SPY", 599.9, 600.1, 600, null, null, null, null, null, null, null, 594];
const AAPL = ["AAPL", 254.9, 255.1, 255, null, null, null, null, null, null, null, 250];
const PUT = [SPY_PUT, 4.9, 5.1, 5, null, 0.18, -0.3, 0.01, -0.2, 0.5, null, null];

function setup(live: object | null, quoteFails: string[] = []) {
  return fakeSupabase(
    { live_snapshot: live ? [live] : [], history_snapshots: [] },
    {
      "market-data": (body: { ticker: string }) =>
        quoteFails.includes(body.ticker)
          ? { error: "down" }
          : { ticker: body.ticker, price: body.ticker === "SPY" ? 601 : 256, sector: "Tech", beta: 1.1, hv: 0.28 },
      "position-iv": (body: { positions: { id: string }[] }) => ({
        results: body.positions.map((p) => ({ id: p.id, iv: 0.22, source: "contract", atm_iv: 0.2, skew_ratio: 1.1, reason: null })),
        failedGroups: [],
      }),
    },
  );
}

const run = (fake: ReturnType<typeof setup>, trades: Trade[], liveTier: boolean) =>
  refreshPortfolio(fake.client as unknown as SupabaseClient, "u", portfolio, trades, { now: NOW, liveTier });

const patchFor = (fake: ReturnType<typeof setup>, id: string) =>
  fake.calls.writes.find((w) => w.table === "trades" && JSON.stringify(w.eq).includes(id))?.value as Record<string, unknown>;

describe("Refresh without the live tier", () => {
  it("runs today's path and never reads the live row", async () => {
    const fake = setup(liveRow([SPY, PUT]));
    const report = await run(fake, [csp], false);
    expect(fake.calls.from).not.toContain("live_snapshot");
    expect(fake.calls.invoke.map((c) => c.name).sort()).toEqual(["market-data", "position-iv"]);
    expect(report.live).toBeNull();
    expect(liveSummary(report)).toBeNull();
    expect(patchFor(fake, "t1")).toMatchObject({ underlying_price: 601, iv: 0.22, iv_source: "contract" });
  });
});

describe("Refresh with the live tier", () => {
  it("stores streamed values and skips the edge functions they cover", async () => {
    const fake = setup(liveRow([SPY, PUT]));
    const report = await run(fake, [csp], true);
    expect(fake.calls.invoke).toEqual([]);
    const patch = patchFor(fake, "t1");
    expect(patch).toMatchObject({ underlying_price: 600, iv: 0.18, iv_source: "live", iv_updated_at: NOW.toISOString() });
    expect(patch).not.toHaveProperty("atm_iv_at_open");
    expect(report.live).toEqual({ prices: 1, ivs: 1, quoteApi: 0, dropped: [] });
    expect(liveSummary(report)).toBe("2 live");
    expect(report.snapshotLogged).toBe(true);
  });

  it("falls through to the old path when the row isn't fresh", async () => {
    const fake = setup(liveRow([SPY, PUT], 120_000));
    const report = await run(fake, [csp], true);
    expect(fake.calls.from).toContain("live_snapshot");
    expect(fake.calls.invoke.map((c) => c.name).sort()).toEqual(["market-data", "position-iv"]);
    expect(report.live).toBeNull();
  });

  it("asks the chain only for a leg the guards dropped, and says why", async () => {
    const wide = [SPY_PUT, 4, 6, 5, null, 0.18, null, null, null, null, null, null];
    const fake = setup(liveRow([SPY, wide]));
    const report = await run(fake, [csp], true);
    expect(fake.calls.invoke.map((c) => c.name)).toEqual(["position-iv"]);
    expect(patchFor(fake, "t1")).toMatchObject({ underlying_price: 600, iv: 0.22, iv_source: "contract" });
    expect(report.live?.dropped).toEqual([{ ticker: "SPY", what: "IV", reason: "spread 40%" }]);
    expect(liveSummary(report)).toBe("1 live · 1 chain");
  });

  it("still calls the quote API for shares, for their realized vol; its failure isn't degraded", async () => {
    const fake = setup(liveRow([AAPL]), ["AAPL"]);
    const report = await run(fake, [shares], true);
    expect(fake.calls.invoke.map((c) => c.name)).toEqual(["market-data"]);
    expect(report.failed).toEqual([]);
    expect(patchFor(fake, "t2")).toEqual({ underlying_price: 255 });
  });

  it("announces what was held", async () => {
    const fake = setup(liveRow([]), ["SPY"]);
    const report = await run(fake, [csp], true);
    expect(liveSummary(report)).toBe("0 live · 1 chain · 1 held: SPY quote failed");
  });
});
