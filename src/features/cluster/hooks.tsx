import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/toast";
import type { ClusterSource } from "./source";
import type { ClusterCommand, ClusterEvent, JobFilter } from "./types";

const SourceContext = createContext<ClusterSource | null>(null);

export function ClusterSourceProvider({
  source,
  children,
}: {
  source: ClusterSource;
  children: ReactNode;
}) {
  return <SourceContext.Provider value={source}>{children}</SourceContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useClusterSource(): ClusterSource {
  const s = useContext(SourceContext);
  if (!s) throw new Error("useClusterSource must be used within ClusterSourceProvider");
  return s;
}

/**
 * Query keys carry the source kind, so the demo's cache can never be read as live data
 * (or the reverse) once the owner seam is filled in.
 */
const key = (s: ClusterSource, ...rest: unknown[]) => ["cluster", s.kind, ...rest];

// Events, not timers, keep the data fresh: there is no polling.
const LIVE = { staleTime: Infinity, refetchOnWindowFocus: false } as const;

export function useClusterSummary() {
  const s = useClusterSource();
  return useQuery({ queryKey: key(s, "summary"), queryFn: () => s.getSummary(), ...LIVE });
}

export function useClusterNodes() {
  const s = useClusterSource();
  return useQuery({ queryKey: key(s, "nodes"), queryFn: () => s.listNodes(), ...LIVE });
}

export function useClusterActiveTasks() {
  const s = useClusterSource();
  return useQuery({ queryKey: key(s, "active-tasks"), queryFn: () => s.listActiveTasks(), ...LIVE });
}

export function useClusterJobs(filter: JobFilter, before: string | null, limit = 15) {
  const s = useClusterSource();
  return useQuery({
    queryKey: key(s, "jobs", filter, before, limit),
    queryFn: () => s.listJobs(filter, { before, limit }),
    placeholderData: keepPreviousData,
    ...LIVE,
  });
}

export function useClusterJob(jobId: string | null) {
  const s = useClusterSource();
  return useQuery({
    queryKey: key(s, "job", jobId),
    queryFn: () => s.getJob(jobId!, { limit: 200 }),
    enabled: !!jobId,
    ...LIVE,
  });
}

export function useClusterResults(jobId: string | null, enabled: boolean) {
  const s = useClusterSource();
  return useQuery({
    queryKey: key(s, "results", jobId),
    queryFn: () => s.getResults(jobId!, { limit: 50 }),
    enabled: !!jobId && enabled,
    ...LIVE,
  });
}

export function useClusterSchedules() {
  const s = useClusterSource();
  return useQuery({ queryKey: key(s, "schedules"), queryFn: () => s.listSchedules(), ...LIVE });
}

/**
 * Subscribes once for the page and refreshes every cluster query when events arrive,
 * at most once a second (a busy sweep emits dozens of events per second).
 * Returns the live event feed, newest first.
 */
export function useClusterLive(max = 400): { events: ClusterEvent[]; connected: boolean } {
  const s = useClusterSource();
  const qc = useQueryClient();
  const [events, setEvents] = useState<ClusterEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    const buffer: ClusterEvent[] = [];
    const flush = () => {
      pending.current = null;
      if (!alive) return;
      const fresh = buffer.splice(0).reverse();
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        return [...fresh.filter((e) => !seen.has(e.id)), ...prev].slice(0, max);
      });
      void qc.invalidateQueries({ queryKey: ["cluster", s.kind] });
    };
    s.recentEvents(max).then((initial) => {
      if (alive) setEvents((prev) => (prev.length ? prev : initial));
    });
    const unsubscribe = s.subscribe((e) => {
      buffer.push(e);
      pending.current ??= setTimeout(flush, 1000);
    });
    setConnected(true);
    return () => {
      alive = false;
      unsubscribe();
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
      setConnected(false);
    };
  }, [s, qc, max]);

  return { events, connected };
}

/** Run an action, toast its outcome, and refresh. */
export function useClusterAction() {
  const s = useClusterSource();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cmd: ClusterCommand) => s.send(cmd),
    onSuccess: (r) => {
      if (r.ok) toast.success(r.message, s.kind === "demo" ? "Demo data: nothing left your browser." : undefined);
      else toast.error("Not done", r.message);
      void qc.invalidateQueries({ queryKey: ["cluster", s.kind] });
    },
    onError: (e) => toast.error("Action failed", e instanceof Error ? e.message : String(e)),
  });
}
