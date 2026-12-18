/**
 * The owner gate for the live layer. This file is the only live code in the main
 * bundle: everything else under src/live is loaded with import() after the gate
 * passes, so other users never download it and never request the live tables.
 *
 * The gate is the caller's own row in cluster_owners (RLS lets a user see only
 * their own, so an owner reads one row and everyone else reads none). It decides
 * what the page shows; RLS on the live tables is what keeps the data private.
 */
import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/store/auth";
import { fetchIsOwner } from "./owner";
import type { Position } from "@/engine/portfolio";
import type { LiveMarks } from "./marks";
import type { LivePosition } from "./applyLive";

export { fetchIsOwner };

/** Read once per session; false until known and on any error. */
export function useIsOwner(): boolean {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ["cluster-owner", user?.id ?? null],
    enabled: !!user,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    queryFn: () => fetchIsOwner(supabase, user!.id),
  });
  return data === true;
}

/** What the page reads. Null for everyone but the owner, and until the layer loads. */
export interface LiveLayer {
  marks: LiveMarks;
  /** The positions with live inputs; the same array back for the same input. */
  apply(positions: Position[]): LivePosition[];
}

interface LiveStore {
  layer: LiveLayer | null;
  setLayer(layer: LiveLayer | null): void;
}

export const useLiveStore = create<LiveStore>((set) => ({
  layer: null,
  setLayer: (layer) => set({ layer }),
}));

export const useLiveLayer = () => useLiveStore((s) => s.layer);

const LiveRuntime = lazy(() => import("./runtime"));

/** Mounted once in the app shell. Renders nothing; for the owner it starts the live layer. */
export function LiveGate() {
  const owner = useIsOwner();
  if (!owner) return null;
  return (
    <Suspense fallback={null}>
      <LiveRuntime />
    </Suspense>
  );
}
