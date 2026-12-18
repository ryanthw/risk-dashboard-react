/**
 * Cluster (Fin-Net) data shapes.
 *
 * Field names, states and event kinds are taken from Fin-Net itself, not invented:
 *   - coordinator/src/finnet_coordinator/migrations/  (jobs, tasks, nodes, events, schedule_runs)
 *   - coordinator/src/finnet_coordinator/api.py       (GET /jobs/{id}, /results, /schedules)
 *   - coordinator/src/finnet_coordinator/store.py     (the event kinds it emits)
 *
 * They are also the column names of the Supabase mirror in
 * supabase/drafts/cluster.sql, so a live source can map rows 1:1. Fields marked
 * GAP are not recorded by Fin-Net today; docs/cluster-data.md lists what it would take.
 */

// ---- states ------------------------------------------------------------------------

export const JOB_STATES = [
  "awaiting_approval",
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type JobState = (typeof JOB_STATES)[number];

export const TASK_STATES = [
  "held",
  "queued",
  "leased",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** The types registered in Fin-Net's jobs/src/finnet_jobs/types/ (system.py, book.py). */
export const REGISTERED_JOB_TYPES = [
  "system.echo",
  "system.sleep",
  "system.fail",
  "system.sweep_test",
  "system.sized_sweep",
  "book.portfolio_snapshot",
  "book.portfolio_report",
  "book.pull",
] as const;

export const TERMINAL_JOB_STATES: readonly JobState[] = ["succeeded", "failed", "cancelled"];
export const ACTIVE_TASK_STATES: readonly TaskState[] = ["leased", "running"];

/** nodes.state. Draining is a separate flag (nodes.draining), kept across reconnects. */
export type NodeConnState = "online" | "offline";

/** What the page shows for a node: derived from state, draining and active tasks. */
export type NodeStatus = "busy" | "idle" | "draining" | "offline";

// ---- rows --------------------------------------------------------------------------

/** A row of `jobs` (select * in GET /jobs). */
export interface Job {
  id: string;
  type: string;
  params: Record<string, unknown>;
  cpu: number;
  mem_gb: number;
  gpu: boolean;
  priority: number;
  idempotency_key: string | null;
  deadline: string | null;
  max_retries: number;
  submitted_by: string;
  state: JobState;
  n_tasks: number;
  n_succeeded: number;
  n_failed: number;
  n_cancelled: number;
  est_cpu_hours: number;
  approved_by: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

/** A row of `tasks`, with the columns GET /jobs/{id} returns (TASK_COLUMNS). */
export interface Task {
  id: string;
  job_id: string;
  seq: number;
  state: TaskState;
  params: Record<string, unknown>;
  cpu: number;
  mem_gb: number;
  cost: number;
  node_id: string | null;
  attempt: number;
  failures: number;
  /** 0–100, reported by the worker (PROGRESS); null until it reports. */
  progress: number | null;
  error: string | null;
  created_at: string;
  leased_at: string | null;
  started_at: string | null;
  finished_at: string | null;
}

/** A row of `nodes`, plus the counts GET /nodes adds. */
export interface Node {
  id: string;
  /** Free-form key=value labels from the worker's --labels (e.g. role=server, gpu=true). */
  labels: Record<string, string>;
  slots: number;
  /** Memory the worker offers, GB; null if the agent did not report it. */
  mem_gb: number | null;
  /** Benchmark speed score, 1.0 = reference. */
  perf: number | null;
  state: NodeConnState;
  draining: boolean;
  drain_reason: string | null;
  agent_version: string | null;
  connected_at: string | null;
  last_seen: string | null;
  /** count of the node's tasks in leased/running (store.list_nodes). */
  active_tasks: number;
  /** Sum of mem_gb over the node's active tasks. Derivable from tasks. */
  mem_reserved_gb: number;
  /** GAP: 1-minute load average from HEARTBEAT.load, which the coordinator drops today. */
  load_1m: number | null;
}

/** An entry of a schedule's `runs` (store.schedule_runs: the run joined with its job). */
export interface ScheduleRun {
  fire_at: string;
  job_id: string | null;
  /** e.g. "missed: past its deadline", "missed: the coordinator was down past the catch-up window" */
  note: string | null;
  manual: boolean;
  created_at: string;
  state: JobState | null;
  error: string | null;
  finished_at: string | null;
}

/** An element of GET /schedules (Scheduler.describe). */
export interface Schedule {
  name: string;
  cron: string | null;
  after: string | null;
  timezone: string;
  enabled: boolean;
  job_type: string;
  next_fire: string | null;
  /** Newest first. */
  runs: ScheduleRun[];
}

/** Every kind store.py emits (token.* are left out: never shown in the browser). */
export const EVENT_KINDS = [
  "job.submitted",
  "job.approved",
  "job.running",
  "job.succeeded",
  "job.failed",
  "job.cancelled",
  "task.leased",
  "task.started",
  "task.succeeded",
  "task.failed",
  "task.retry",
  "task.interrupted",
  "task.cancelled",
  "task.lease_expired",
  "task.requeued",
  "node.online",
  "node.offline",
  "node.drain",
  "node.resume",
  "schedule.fired",
  "schedule.missed",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** A row of `events` (events.to_json). */
export interface ClusterEvent {
  id: number;
  ts: string;
  kind: EventKind;
  job_id: string | null;
  task_id: string | null;
  node_id: string | null;
  data: Record<string, unknown>;
}

// ---- reads -------------------------------------------------------------------------

/** A leased or running task with its job's handle: what the topology's node card lists. */
export interface ActiveTask extends Task {
  job_type: string;
  job_key: string | null;
}

/** Coordinator liveness. GAP: Fin-Net records neither; the sync would write them. */
export interface CoordinatorStatus {
  started_at: string | null;
  /** When the coordinator last wrote to Supabase (its heartbeat, from the browser's view). */
  last_sync_at: string | null;
}

export interface ClusterSummary {
  coordinator: CoordinatorStatus;
  nodes_online: number;
  nodes_total: number;
  running_tasks: number;
  /** Tasks in state queued. */
  queue_depth: number;
  awaiting_approval: number;
  /** Active tasks / slots, over online nodes that are not draining. 0–1. */
  slot_utilization: number;
}

export interface JobFilter {
  state?: JobState;
  type?: string;
}

/** Keyset paging, newest first, as GET /jobs: pass the last row's created_at as `before`. */
export interface JobsPage {
  jobs: Job[];
  next_before: string | null;
}

export interface JobDetail extends Job {
  task_counts: Partial<Record<TaskState, number>>;
  tasks: Task[];
  next_after_seq: number | null;
}

export interface TaskResult {
  task_id: string;
  seq: number;
  state: TaskState;
  node_id: string | null;
  result: Record<string, unknown> | null;
  artifacts: string[];
  error: string | null;
  finished_at: string | null;
}

/** GET /results/{job_id}. */
export interface ResultsPage {
  job_id: string;
  state: JobState;
  task_counts: Partial<Record<TaskState, number>>;
  results: TaskResult[];
  next_after_seq: number | null;
}

// ---- actions -----------------------------------------------------------------------

export type ClusterCommand =
  | { kind: "cancel_job"; job_id: string; reason?: string }
  | { kind: "approve_job"; job_id: string }
  | { kind: "drain_node"; node_id: string; reason?: string }
  | { kind: "resume_node"; node_id: string }
  | { kind: "run_schedule"; name: string };

/**
 * What an action returns. Live, a command is a row the coordinator picks up, so the
 * outcome can be "accepted" (queued for the coordinator) before it is "done".
 */
export interface CommandResult {
  ok: boolean;
  status: "done" | "accepted" | "rejected";
  /** One line for a toast. */
  message: string;
  /** e.g. the job id a schedule run submitted. */
  job_id?: string;
}
