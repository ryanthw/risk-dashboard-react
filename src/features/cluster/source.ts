import type {
  ActiveTask,
  ClusterCommand,
  ClusterEvent,
  ClusterSummary,
  CommandResult,
  JobDetail,
  JobFilter,
  JobsPage,
  Node,
  ResultsPage,
  Schedule,
} from "./types";

/**
 * The only way the cluster page gets data.
 *
 * Shaped around Supabase, not around Fin-Net's HTTP API: the browser never talks to the
 * cluster and never holds a cluster token (decision 4).
 *
 *   reads     → selects on the mirror tables in supabase/drafts/cluster.sql,
 *               scoped to the owner by row-level security
 *   subscribe → Supabase Realtime on cluster_events (postgres_changes, INSERT)
 *   actions   → an insert into cluster_commands, which the coordinator watches and
 *               answers by updating the row's status
 *
 * The demo source (./demo) implements the same contract in memory.
 */
export interface ClusterSource {
  /** "demo" shows the Demo data badge; "live" is reserved for the Supabase source. */
  readonly kind: "demo" | "live";

  // reads
  getSummary(): Promise<ClusterSummary>;
  listNodes(): Promise<Node[]>;
  /** Every leased/running task, with its job's type and key (the node cards). */
  listActiveTasks(): Promise<ActiveTask[]>;
  /** Newest first. `before` is the previous page's next_before (keyset paging). */
  listJobs(filter: JobFilter, page?: { before?: string | null; limit?: number }): Promise<JobsPage>;
  /** A job with its task counts and a page of tasks in seq order; null if unknown. */
  getJob(jobId: string, page?: { afterSeq?: number; limit?: number }): Promise<JobDetail | null>;
  getResults(jobId: string, page?: { afterSeq?: number; limit?: number }): Promise<ResultsPage | null>;
  listSchedules(): Promise<Schedule[]>;
  /** The most recent events, newest first, to seed the feed before subscribing. */
  recentEvents(limit?: number): Promise<ClusterEvent[]>;

  /**
   * Live updates. The callback receives each new event; the return value unsubscribes.
   * `kinds` are prefixes ("job.", "node."), as Fin-Net's EventFilter takes them.
   */
  subscribe(callback: (event: ClusterEvent) => void, opts?: { kinds?: string[] }): () => void;

  // actions
  send(command: ClusterCommand): Promise<CommandResult>;
}

/** Convenience wrappers so call sites read as verbs. */
export const actions = {
  cancelJob: (s: ClusterSource, job_id: string, reason?: string) =>
    s.send({ kind: "cancel_job", job_id, reason }),
  approveJob: (s: ClusterSource, job_id: string) => s.send({ kind: "approve_job", job_id }),
  drainNode: (s: ClusterSource, node_id: string, reason?: string) =>
    s.send({ kind: "drain_node", node_id, reason }),
  resumeNode: (s: ClusterSource, node_id: string) => s.send({ kind: "resume_node", node_id }),
  runSchedule: (s: ClusterSource, name: string) => s.send({ kind: "run_schedule", name }),
};

/** Kind-prefix match, as Fin-Net's EventFilter.matches. */
export function matchesKinds(kind: string, kinds?: string[]): boolean {
  return !kinds || kinds.length === 0 || kinds.some((k) => kind.startsWith(k));
}
