/**
 * The live_snapshot row, kept current while the tab is visible.
 *
 * Reads the row, then subscribes to its updates through Realtime. When the tab
 * is hidden it unsubscribes; when it comes back it reads the row again and
 * resubscribes. `fresh` is recomputed every few seconds, so a feed that goes
 * quiet turns stale without waiting for another update.
 */
import { useEffect, useMemo, useState } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { isFresh, toLiveMarks, type LiveMarks, type LiveSnapshotRow } from "./marks";

export const FRESH_TICK_MS = 5_000;

export async function readLiveSnapshot(client: SupabaseClient): Promise<LiveSnapshotRow | null> {
  const { data, error } = await client.from("live_snapshot").select("*").maybeSingle();
  if (error) return null;
  return (data as LiveSnapshotRow | null) ?? null;
}

/**
 * An update merged into the row. A value Realtime leaves out (a large column
 * whose value didn't change) keeps the one already held.
 */
export function mergeUpdate(
  prev: LiveSnapshotRow | null,
  next: Partial<LiveSnapshotRow>,
): LiveSnapshotRow | null {
  if (!next || typeof next.feed_state !== "string") return prev;
  const merged = { ...(prev ?? {}), ...next } as LiveSnapshotRow;
  if (!Array.isArray(next.marks)) merged.marks = prev?.marks ?? [];
  if (!Array.isArray(next.fields)) merged.fields = prev?.fields ?? [];
  return merged;
}

export function useLiveMarks(client: SupabaseClient = supabase): LiveMarks {
  const [row, setRow] = useState<LiveSnapshotRow | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let channel: RealtimeChannel | null = null;
    let alive = true;

    const start = () => {
      if (channel) return;
      void readLiveSnapshot(client).then((r) => {
        if (alive && r) setRow(r);
      });
      channel = client
        .channel("live_snapshot")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "live_snapshot" },
          (payload) => {
            setRow((prev) => mergeUpdate(prev, payload.new as Partial<LiveSnapshotRow>));
          },
        )
        .subscribe();
    };
    const stop = () => {
      if (channel) void client.removeChannel(channel);
      channel = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), FRESH_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Parsed once per row; the object changes only when the row does or `fresh` flips.
  const parsed = useMemo(() => toLiveMarks(row, Date.now()), [row]);
  const fresh = isFresh(row, now);
  return useMemo(() => ({ ...parsed, fresh }), [parsed, fresh]);
}
