/**
 * The live_snapshot row (supabase/migrations/0014_live_snapshot.sql), parsed.
 *
 * Free of React and of the browser client: the page's hook (useLiveMarks.ts) and
 * the Refresh live tier (refreshTier.ts) both build on it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type FeedState = "live" | "stale" | "down" | "closed";
export type Session = "pre" | "regular" | "post" | "closed";

export interface LiveSnapshotRow {
  updated_at: string;
  feed_state: FeedState;
  session: Session;
  feed_level: string | null;
  last_event_at: string | null;
  fields: string[];
  marks: unknown[][];
  n_symbols: number;
}

/** One symbol's latest values. Missing values are null. */
export interface Mark {
  occ: string;
  bid: number | null;
  ask: number | null;
  mid: number | null;
  last: number | null;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  prevClose: number | null;
}

export interface LiveMarks {
  /** No row yet (still loading, or none readable). */
  state: FeedState | "none";
  session: Session | null;
  /** The quote level; real time when it is "api". */
  feedLevel: string | null;
  lastEventAt: number | null;
  /** Fresh: the feed isn't down and the newest value is under FRESH_MS old. */
  fresh: boolean;
  bySymbol: Map<string, Mark>;
}

/** A row whose newest value is older than this is not used (the table's contract). */
export const FRESH_MS = 60_000;

export const NO_MARKS: LiveMarks = {
  state: "none",
  session: null,
  feedLevel: null,
  lastEventAt: null,
  fresh: false,
  bySymbol: new Map(),
};

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Reads each mark by the position of its name in `fields`, so appended fields are harmless. */
export function parseMarks(fields: string[], marks: unknown[][]): Map<string, Mark> {
  const at = (name: string) => fields.indexOf(name);
  const pos = {
    occ: at("occ"),
    bid: at("bid"),
    ask: at("ask"),
    mid: at("mid"),
    last: at("last"),
    iv: at("iv"),
    delta: at("delta"),
    gamma: at("gamma"),
    theta: at("theta"),
    vega: at("vega"),
    prevClose: at("prev_close"),
  };
  const get = (m: unknown[], i: number) => (i < 0 ? null : num(m[i]));
  const out = new Map<string, Mark>();
  if (pos.occ < 0) return out;
  for (const m of marks) {
    if (!Array.isArray(m)) continue;
    const occ = m[pos.occ];
    if (typeof occ !== "string") continue;
    out.set(occ, {
      occ,
      bid: get(m, pos.bid),
      ask: get(m, pos.ask),
      mid: get(m, pos.mid),
      last: get(m, pos.last),
      iv: get(m, pos.iv),
      delta: get(m, pos.delta),
      gamma: get(m, pos.gamma),
      theta: get(m, pos.theta),
      vega: get(m, pos.vega),
      prevClose: get(m, pos.prevClose),
    });
  }
  return out;
}

export function isFresh(
  row: Pick<LiveSnapshotRow, "feed_state" | "last_event_at"> | null,
  now: number,
): boolean {
  if (!row || row.feed_state === "down" || !row.last_event_at) return false;
  const t = Date.parse(row.last_event_at);
  return Number.isFinite(t) && now - t < FRESH_MS;
}

export function toLiveMarks(row: LiveSnapshotRow | null, now: number): LiveMarks {
  if (!row) return NO_MARKS;
  const t = row.last_event_at ? Date.parse(row.last_event_at) : NaN;
  return {
    state: row.feed_state,
    session: row.session,
    feedLevel: row.feed_level,
    lastEventAt: Number.isFinite(t) ? t : null,
    fresh: isFresh(row, now),
    bySymbol: parseMarks(row.fields ?? [], (row.marks ?? []) as unknown[][]),
  };
}

/** Real time when the level is the broker's real-time code. */
export function isRealtime(feedLevel: string | null): boolean {
  return feedLevel === "api" || feedLevel === "realtime";
}

/** The row, or null if there is none the caller may read. */
export async function readLiveSnapshot(client: SupabaseClient): Promise<LiveSnapshotRow | null> {
  const { data, error } = await client.from("live_snapshot").select("*").maybeSingle();
  if (error) return null;
  return (data as LiveSnapshotRow | null) ?? null;
}
