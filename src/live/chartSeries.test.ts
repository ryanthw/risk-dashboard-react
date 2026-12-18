import { describe, expect, it } from "vitest";
import type { LedgerEntry } from "@/engine/twr";
import { dailySeries, dayStarts, freshness, sessionRuns, twrSeries, windowStart, type Pt } from "./chartSeries";
import { NO_MARKS, type LiveMarks } from "./marks";
import { buildOption } from "./ui/LiveEquity";

const NOW = Date.parse("2026-12-18T20:00:00Z");
const DAY = 86_400_000;

describe("windows", () => {
  it("starts each daily window where it should", () => {
    expect(windowStart("1M", NOW)).toBe(NOW - 30 * DAY);
    expect(new Date(windowStart("YTD", NOW)!).toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(windowStart("ALL", NOW)).toBeNull();
  });

  it("keeps the window's snapshots, sorted", () => {
    const snaps = [
      { ts: new Date(NOW - DAY).toISOString(), net_liquidity: 2 },
      { ts: new Date(NOW - 40 * DAY).toISOString(), net_liquidity: 1 },
      { ts: new Date(NOW - 2 * DAY).toISOString(), net_liquidity: 3 },
    ];
    expect(dailySeries(snaps, "1M", NOW).map((p) => p.v)).toEqual([3, 2]);
    expect(dailySeries(snaps, "ALL", NOW).map((p) => p.v)).toEqual([1, 3, 2]);
  });
});

describe("TWR %", () => {
  it("takes a deposit out instead of showing it as a gain", () => {
    const pts: Pt[] = [
      { t: NOW - 2 * DAY, v: 10_000 },
      { t: NOW - DAY, v: 15_100 }, // +5,000 deposited, +100 earned
      { t: NOW, v: 15_100 },
    ];
    const ledger: LedgerEntry[] = [{ ts: new Date(NOW - DAY - 1000).toISOString(), amount: 5_000, kind: "deposit" }];
    const s = twrSeries(pts, ledger)!;
    expect(s[0].v).toBe(0);
    expect(s[2].v).toBeCloseTo(1, 1); // about +1 %, not +51 %
  });

  it("needs two points", () => {
    expect(twrSeries([{ t: NOW, v: 1 }], [])).toBeNull();
  });
});

describe("sessions and days", () => {
  const bar = (iso: string, session: Pt["session"]): Pt => ({ t: Date.parse(iso), v: 1, session });
  const pts = [
    bar("2026-12-17T20:55:00Z", "regular"),
    bar("2026-12-17T21:00:00Z", "post"),
    bar("2026-12-17T21:05:00Z", "post"),
    bar("2026-12-18T09:00:00Z", "pre"),
    bar("2026-12-18T14:30:00Z", "regular"),
  ];

  it("groups pre and post runs", () => {
    expect(sessionRuns(pts)).toEqual([
      [pts[1].t, pts[2].t, "post"],
      [pts[3].t, pts[3].t, "pre"],
    ]);
  });

  it("marks where a New York day begins", () => {
    expect(dayStarts(pts)).toEqual([pts[3].t]);
  });

  it("shades 1D and marks days on 1W", () => {
    const d1 = buildOption({ points: pts, head: 2, now: NOW, intraday: true, window: "1D", mode: "balance", highWaterMark: null });
    const series = d1.series as { name: string; markArea?: { data: unknown[] }; markLine?: { data: unknown[] } }[];
    expect(series[0].markArea?.data).toHaveLength(2);
    expect(series.map((s) => s.name)).toEqual(["Net Liquidity", "Live", "Live now"]);
    const w1 = buildOption({ points: pts, head: null, now: NOW, intraday: true, window: "1W", mode: "balance", highWaterMark: null });
    const s1 = w1.series as { name: string; markArea?: unknown; markLine?: { data: unknown[] } }[];
    expect(s1).toHaveLength(1); // no head point when not fresh
    expect(s1[0].markArea).toBeUndefined();
    expect(s1[0].markLine?.data).toHaveLength(1);
  });
});

describe("freshness", () => {
  const fresh: LiveMarks = { ...NO_MARKS, state: "live", fresh: true, feedLevel: "api", lastEventAt: NOW - 3000 };
  it("is live, delayed or modeled", () => {
    expect(freshness(fresh, null)).toEqual({ kind: "live", since: NOW - 3000 });
    expect(freshness({ ...fresh, feedLevel: "delayed" }, null)).toEqual({ kind: "delayed" });
    expect(freshness({ ...fresh, fresh: false }, NOW - 7_200_000)).toEqual({ kind: "modeled", refreshedAt: NOW - 7_200_000 });
  });
});
