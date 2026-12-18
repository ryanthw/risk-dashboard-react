/** Plain test data for the live layer: no app imports, so mock factories can use it. */
export const USER_ID = "u-1";

/** An expiry a month out, and the put's OCC symbol for it. */
const EXP = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
export const PUT_OCC = `SPY${EXP.slice(2, 4)}${EXP.slice(5, 7)}${EXP.slice(8, 10)}P00590000`;
export const LIVE_TABLES = ["live_snapshot", "live_bars"];

export function bookTables(): Record<string, unknown[]> {
  return {
    portfolios: [{ id: "p1", user_id: USER_ID, name: "Main", cash: "10000", created_at: "2026-01-01" }],
    trades: [
      {
        id: "t1",
        user_id: USER_ID,
        portfolio_id: "p1",
        trade_type: "csp",
        ticker: "SPY",
        qty: 1,
        strike: "590",
        strike_2: null,
        premium: "6",
        iv: "0.2",
        expiration: EXP,
        underlying_price: "590",
        cost_basis: null,
        sector: "ETF",
        beta: "1",
        iv_source: "contract",
        opened_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-18T13:00:00Z",
      },
    ],
    history_snapshots: [],
    history_trades: [],
    cash_flows: [],
  };
}

export function liveRow(now = Date.now()) {
  return {
    updated_at: new Date(now).toISOString(),
    feed_state: "live",
    session: "regular",
    feed_level: "api",
    last_event_at: new Date(now - 2_000).toISOString(),
    fields: ["occ", "bid", "ask", "mid", "last", "iv", "delta", "gamma", "theta", "vega", "src_ts", "prev_close"],
    marks: [
      ["SPY", 599.9, 600.1, 600, null, null, null, null, null, null, null, 594],
      [PUT_OCC, 4.9, 5.1, 5, null, 0.18, -0.3, 0.01, -0.2, 0.5, null, null],
    ],
    n_symbols: 2,
  };
}
