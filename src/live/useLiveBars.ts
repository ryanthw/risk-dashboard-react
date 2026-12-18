/**
 * The bars for the 1D or 1W window, re-read just after each bar boundary while the
 * tab is visible. 1D is the latest day that has bars (so a weekend shows Friday);
 * 1W is the last seven days.
 */
import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { todayEt } from "@/lib/occ";
import { msToNextBar, type LiveBarRow } from "./bars";

export type BarWindow = "1D" | "1W";

const DAY_MS = 86_400_000;

/** Midnight in New York at the start of the day `t` falls on, as epoch ms. */
export function etDayStart(t: number): number {
  const day = todayEt(new Date(t));
  // New York is UTC-4 or UTC-5: try both offsets and keep the one that lands on `day`.
  for (const off of [4, 5]) {
    const guess = Date.parse(`${day}T${String(off).padStart(2, "0")}:00:00Z`);
    if (todayEt(new Date(guess)) === day && todayEt(new Date(guess - 1)) !== day) return guess;
  }
  return Date.parse(`${day}T05:00:00Z`);
}

export async function readBars(
  client: SupabaseClient,
  window: BarWindow,
  now = Date.now(),
): Promise<LiveBarRow[]> {
  let since: number;
  if (window === "1W") {
    since = now - 7 * DAY_MS;
  } else {
    const { data, error } = await client
      .from("live_bars")
      .select("bar_at")
      .order("bar_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return [];
    since = etDayStart(Date.parse((data as { bar_at: string }).bar_at));
  }
  const { data, error } = await client
    .from("live_bars")
    .select("*")
    .gte("bar_at", new Date(since).toISOString())
    .order("bar_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as LiveBarRow[];
}

export function useLiveBars(window: BarWindow | null, client: SupabaseClient = supabase) {
  return useQuery({
    queryKey: ["live_bars", window],
    enabled: window != null,
    queryFn: () => readBars(client, window!),
    refetchInterval: () => msToNextBar(Date.now()),
    staleTime: 60_000,
  });
}
