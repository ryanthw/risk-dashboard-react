/**
 * The main chart's series for each window, pure. 1D and 1W come from the 5-minute
 * bars; 1M and longer from the daily snapshots. Either way the live net liquidity
 * can be appended as a head point, and the line can be shown as balance or as TWR.
 */
import { computeTwr, type LedgerEntry } from "@/engine/twr";
import { todayEt } from "@/lib/occ";
import type { Snapshot } from "@/types";
import { isRealtime, type LiveMarks, type Session } from "./marks";

export const WINDOWS = ["1D", "1W", "1M", "3M", "YTD", "1Y", "ALL"] as const;
export type ChartWindow = (typeof WINDOWS)[number];
export const DEFAULT_WINDOW: ChartWindow = "3M";

export const isIntraday = (w: ChartWindow): w is "1D" | "1W" => w === "1D" || w === "1W";

export interface Pt {
  t: number;
  v: number;
  session?: Exclude<Session, "closed">;
}

const DAY_MS = 86_400_000;

/** The first moment a daily window covers; null for ALL. */
export function windowStart(w: Exclude<ChartWindow, "1D" | "1W">, now: number): number | null {
  const d = new Date(now);
  switch (w) {
    case "1M":
      return now - 30 * DAY_MS;
    case "3M":
      return now - 91 * DAY_MS;
    case "1Y":
      return now - 365 * DAY_MS;
    case "YTD":
      return Date.UTC(d.getUTCFullYear(), 0, 1);
    case "ALL":
      return null;
  }
}

export function dailySeries(
  snapshots: Pick<Snapshot, "ts" | "net_liquidity">[],
  w: Exclude<ChartWindow, "1D" | "1W">,
  now: number,
): Pt[] {
  const start = windowStart(w, now);
  return snapshots
    .map((s) => ({ t: Date.parse(s.ts), v: Number(s.net_liquidity) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v) && (start == null || p.t >= start))
    .sort((a, b) => a.t - b.t);
}

/**
 * The line as cumulative TWR in percent, from the window's first point, so deposits
 * and withdrawals inside the window don't show as gains or losses. Null when there
 * are fewer than two points.
 */
export function twrSeries(points: Pt[], ledger: LedgerEntry[]): Pt[] | null {
  if (points.length < 2) return null;
  const snaps = points.map((p) => ({ ts: new Date(p.t).toISOString(), net_liquidity: p.v })) as Snapshot[];
  const twr = computeTwr(snaps, ledger);
  if (!twr) return null;
  return twr.index.map((x, i) => ({ t: x.ts, v: (x.value - 1) * 100, session: points[i]?.session }));
}

/** Contiguous runs of pre- or post-session points, as [first t, last t, session]. */
export function sessionRuns(points: Pt[]): [number, number, "pre" | "post"][] {
  const out: [number, number, "pre" | "post"][] = [];
  points.forEach((p, i) => {
    if (p.session !== "pre" && p.session !== "post") return;
    const last = out[out.length - 1];
    if (last && last[2] === p.session && points[i - 1]?.t === last[1]) last[1] = p.t;
    else out.push([p.t, p.t, p.session]);
  });
  return out;
}

/** The points that start a new New York day (for 1W's day marks). */
export function dayStarts(points: Pt[]): number[] {
  const out: number[] = [];
  let prev: string | null = null;
  for (const p of points) {
    const d = todayEt(new Date(p.t));
    if (prev != null && d !== prev) out.push(p.t);
    prev = d;
  }
  return out;
}

export type Freshness =
  | { kind: "live"; since: number | null }
  | { kind: "delayed" }
  | { kind: "modeled"; refreshedAt: number | null };

export function freshness(marks: LiveMarks, lastRefresh: number | null): Freshness {
  if (!marks.fresh) return { kind: "modeled", refreshedAt: lastRefresh };
  if (!isRealtime(marks.feedLevel)) return { kind: "delayed" };
  return { kind: "live", since: marks.lastEventAt };
}
