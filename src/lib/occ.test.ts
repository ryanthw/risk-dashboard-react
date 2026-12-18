import { describe, expect, it } from "vitest";
import type { TradeType } from "@/types";
import { legs, optionRoot, tickerSymbol, todayEt, underlyingOf, type OccTrade } from "./occ";

// The same vectors as the writer's tests: keep the two in step.
const TODAY = "2026-12-18";
const EXP = "2027-01-15"; // a third Friday
const WEEKLY = "2027-01-08";

function t(
  kind: TradeType,
  ticker = "SPY",
  strike: number | null = null,
  strike_2: number | null = null,
  expiration: string | null = EXP,
): OccTrade {
  return { ticker, trade_type: kind, strike, strike_2, expiration };
}

describe("legs", () => {
  it("names single legs and spreads", () => {
    expect(legs(t("shares", "SPY", null, null, null), TODAY)).toEqual([]);
    for (const k of ["csp", "short_put", "long_put"] as const) {
      expect(legs(t(k, "SPY", 590), TODAY)).toEqual(["SPY270115P00590000"]);
    }
    for (const k of ["cc", "short_call", "long_call"] as const) {
      expect(legs(t(k, "SPY", 600.5), TODAY)).toEqual(["SPY270115C00600500"]);
    }
    for (const [k, right] of [["pcs", "P"], ["pds", "P"], ["ccs", "C"], ["cds", "C"]] as const) {
      expect(legs(t(k, "SPY", 600, 595), TODAY)).toEqual([
        `SPY270115${right}00600000`,
        `SPY270115${right}00595000`,
      ]);
    }
  });

  it("leaves out expired, missing and bad legs", () => {
    expect(legs(t("csp", "SPY", 590, null, "2026-12-17"), TODAY)).toEqual([]);
    expect(legs(t("csp", "SPY", 590, null, TODAY), TODAY)).toEqual(["SPY261218P00590000"]);
    expect(legs(t("csp", "SPY", null), TODAY)).toEqual([]);
    expect(legs(t("pcs", "SPY", 600, null), TODAY)).toEqual([]);
    expect(legs(t("csp", "SPY", 0.0001), TODAY)).toEqual([]); // not 1/1000ths
  });

  it("spells tickers and index roots", () => {
    expect(tickerSymbol(" brk-b ")).toBe("BRK.B");
    expect(tickerSymbol("BRK/B")).toBe("BRK.B");
    expect(optionRoot("SPX", EXP)).toBe("SPX");
    expect(optionRoot("SPX", WEEKLY)).toBe("SPXW");
    expect(optionRoot("NDX", WEEKLY)).toBe("NDXP");
    expect(optionRoot("QQQ", WEEKLY)).toBe("QQQ");
    expect(legs(t("csp", "SPX", 5800, null, WEEKLY), TODAY)).toEqual(["SPXW270108P05800000"]);
  });

  it("accepts expirations with a time part, and odd strikes", () => {
    expect(legs(t("csp", "SPY", 7.5, null, "2027-01-15T00:00:00"), TODAY)).toEqual([
      "SPY270115P00007500",
    ]);
    expect(legs(t("csp", "SPY", 1234.567), TODAY)).toEqual(["SPY270115P01234567"]);
  });
});

describe("underlyingOf", () => {
  it("maps weekly index roots back to the index", () => {
    expect(underlyingOf("SPXW270108P05800000")).toBe("SPX");
    expect(underlyingOf("SPY270115P00590000")).toBe("SPY");
    expect(underlyingOf("AAPL")).toBe("AAPL");
  });
});

describe("todayEt", () => {
  it("is the New York date, not UTC", () => {
    // 03:00 UTC on the 19th is still the 18th in New York.
    expect(todayEt(new Date("2026-12-19T03:00:00Z"))).toBe("2026-12-18");
  });
});
