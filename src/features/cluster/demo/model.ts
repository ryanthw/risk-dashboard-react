/**
 * The demo cluster's in-memory state and the rules that change it.
 *
 * The rules follow Fin-Net's coordinator (store.py) closely enough that the demo shows
 * what the real thing would: tasks are leased in priority order with fast nodes taking
 * the heaviest work, a job rolls up to failed / cancelled / succeeded once every task is
 * done, a handler failure retries with backoff until max_retries, a drained node stops
 * taking work and its long tasks are interrupted and requeued, and an `after` schedule
 * fires when its upstream run finishes, however it ended.
 *
 * Everything here is FAKE: invented node names, a "Demo Portfolio", no hosts, tokens or
 * URLs. Nothing is persisted and nothing leaves the browser.
 */
import type {
  ClusterEvent,
  EventKind,
  Job,
  JobState,
  Node,
  Task,
  TaskState,
} from "../types";
import type { Rng } from "./rng";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Who a demo action is attributed to (Fin-Net records e.g. approved_by = "phone:<name>"). */
export const DEMO_ACTOR = "dashboard:demo";

export type NodeRow = Omit<Node, "active_tasks" | "mem_reserved_gb" | "load_1m">;

/** A task with the columns the API does not return but the simulator needs. */
export interface DemoTask extends Task {
  type: string;
  priority: number;
  gpu: boolean;
  requires: Record<string, string>;
  max_retries: number;
  not_before: number | null;
  checkpoint: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  artifacts: string[];
  /** Simulated run time at perf 1.0. */
  duration_ms: number;
}

export interface ScheduleDef {
  name: string;
  cron: string | null;
  after: string | null;
  timezone: string;
  enabled: boolean;
  deadline_minutes: number | null;
  job: { type: string; priority: number; max_retries: number };
}

export interface RunRow {
  name: string;
  fire_at: string;
  job_id: string | null;
  note: string | null;
  manual: boolean;
  created_at: string;
}

export interface DemoState {
  rng: Rng;
  /** Simulated clock, ms. Advances only through step(). */
  now: number;
  /** When this state was created; the scripted beats are timed from it. */
  createdAt: number;
  coordinatorStartedAt: number;
  nodes: NodeRow[];
  jobs: Job[];
  tasks: DemoTask[];
  schedules: ScheduleDef[];
  runs: RunRow[];
  /** Oldest first. */
  events: ClusterEvent[];
  nextEventId: number;
  /** Events kept; the fixtures lift it while building, then trim in time order. */
  retention: number;
  beatsDone: Set<string>;
  lastArrival: number;
  arrivalSeq: number;
  sweepVersion: number;
}

export const EVENT_RETENTION = 400;

export const iso = (ms: number) => new Date(ms).toISOString();
export const ms = (s: string) => Date.parse(s);

// ---- events --------------------------------------------------------------------------

export function emit(
  st: DemoState,
  kind: EventKind,
  ids: { job_id?: string | null; task_id?: string | null; node_id?: string | null },
  data: Record<string, unknown> = {},
  at: number = st.now,
): ClusterEvent {
  const e: ClusterEvent = {
    id: st.nextEventId++,
    ts: iso(at),
    kind,
    job_id: ids.job_id ?? null,
    task_id: ids.task_id ?? null,
    node_id: ids.node_id ?? null,
    data,
  };
  st.events.push(e);
  if (st.events.length > st.retention) st.events.splice(0, st.events.length - st.retention);
  return e;
}

// ---- job types -----------------------------------------------------------------------

/** Per registered type: resources, routing and simulated run time (ms at perf 1.0). */
export const TYPE_INFO: Record<
  string,
  { cpu: number; mem_gb: number; requires: Record<string, string>; duration: (p: Record<string, unknown>) => number; checkpoints: boolean }
> = {
  "system.echo": { cpu: 1, mem_gb: 1, requires: {}, duration: () => 800, checkpoints: false },
  "system.sleep": {
    cpu: 1,
    mem_gb: 1,
    requires: {},
    duration: (p) => Number(p.seconds ?? 1) * SECOND,
    checkpoints: true,
  },
  "system.fail": { cpu: 1, mem_gb: 1, requires: {}, duration: () => 2 * SECOND, checkpoints: false },
  "system.sweep_test": {
    cpu: 1,
    mem_gb: 1,
    requires: {},
    duration: (p) => 3 * SECOND + Number(p.seconds ?? 0) * SECOND,
    checkpoints: false,
  },
  "system.sized_sweep": {
    cpu: 1,
    mem_gb: 1,
    requires: {},
    duration: (p) => Number(p.seconds ?? 1) * SECOND,
    checkpoints: false,
  },
  "book.portfolio_snapshot": { cpu: 1, mem_gb: 2, requires: { role: "server" }, duration: () => 35 * SECOND, checkpoints: false },
  "book.portfolio_report": { cpu: 1, mem_gb: 2, requires: { role: "server" }, duration: () => 20 * SECOND, checkpoints: false },
  "book.pull": { cpu: 1, mem_gb: 2, requires: { role: "server" }, duration: () => 30 * SECOND, checkpoints: false },
};

export const DEMO_JOB_TYPES = Object.keys(TYPE_INFO);

function steps(names: [string, string, number][]) {
  return names.map(([name, command, s]) => ({ name, command, code: 0, s }));
}

/** A result shaped like the handler's return value (jobs/src/finnet_jobs/types/*). */
export function resultFor(st: DemoState, t: DemoTask): Record<string, unknown> {
  const p = t.params;
  const commit = st.rng.hex(7);
  const day = iso(st.now).slice(0, 10);
  switch (t.type) {
    case "system.echo":
      return { message: p.message ?? "hello", attempt: t.attempt };
    case "system.sleep":
      return { slept: p.seconds, resumed_from: t.attempt > 1 ? (t.checkpoint?.done ?? null) : null };
    case "system.sweep_test":
      return { i: p.i, square: Number(p.i) * Number(p.i) };
    case "system.sized_sweep":
      return { i: p.i, size: p.size };
    case "book.portfolio_snapshot":
      return {
        commit,
        portfolios: { "Demo Portfolio": `snapshot ${day} written` },
        steps: steps([["checkout", "git checkout", 2.1], ["npm ci", "npm ci --no-audit --no-fund", 18.4], ["snapshot", "npm run snapshot", 12.7]]),
        warnings: [],
      };
    case "book.portfolio_report":
      return {
        commit,
        subject: `Demo Portfolio · daily report ${day}`,
        sent: true,
        steps: steps([["checkout", "git checkout", 1.9], ["report", "npm run report", 9.8], ["send", "python scripts/send_report.py", 2.3]]),
        warnings: [],
      };
    case "book.pull":
      return {
        commit,
        pushed: true,
        stats_applied: true,
        steps: steps([["pull", "python pull_book.py", 8.2], ["build", "python build_book.py", 6.1], ["seed", "python gen_book_stats_seed.py", 3.4], ["apply", "psql -f db/seeds/0012_book_stats.sql", 1.2]]),
        warnings: [],
      };
    default:
      return {};
  }
}

// ---- submit --------------------------------------------------------------------------

export interface SubmitSpec {
  type: string;
  /** The job's params. */
  params: Record<string, unknown>;
  /** One entry per task (a plain job has one task with the job's params). */
  taskParams?: Record<string, unknown>[];
  /** Estimated CPU-hours per task (tasks.cost). */
  costs?: number[];
  submitted_by: string;
  idempotency_key?: string | null;
  priority?: number;
  max_retries?: number;
  hold?: boolean;
  deadline?: string | null;
  at?: number;
}

export function submitJob(st: DemoState, spec: SubmitSpec): Job {
  const info = TYPE_INFO[spec.type];
  const at = spec.at ?? st.now;
  const taskParams = spec.taskParams ?? [spec.params];
  const costs = spec.costs ?? taskParams.map(() => 0.01);
  const state: JobState = spec.hold ? "awaiting_approval" : "queued";
  const job: Job = {
    id: st.rng.uuid(),
    type: spec.type,
    params: spec.params,
    cpu: info.cpu,
    mem_gb: info.mem_gb,
    gpu: false,
    priority: spec.priority ?? 5,
    idempotency_key: spec.idempotency_key ?? null,
    deadline: spec.deadline ?? null,
    max_retries: spec.max_retries ?? 3,
    submitted_by: spec.submitted_by,
    state,
    n_tasks: taskParams.length,
    n_succeeded: 0,
    n_failed: 0,
    n_cancelled: 0,
    est_cpu_hours: Math.round(costs.reduce((a, b) => a + b, 0) * 100) / 100,
    approved_by: null,
    error: null,
    created_at: iso(at),
    started_at: null,
    finished_at: null,
  };
  st.jobs.push(job);
  taskParams.forEach((params, seq) => {
    st.tasks.push({
      id: st.rng.uuid(),
      job_id: job.id,
      seq,
      state: spec.hold ? "held" : "queued",
      params,
      cpu: info.cpu,
      mem_gb: info.mem_gb,
      cost: costs[seq],
      node_id: null,
      attempt: 0,
      failures: 0,
      progress: null,
      error: null,
      created_at: iso(at),
      leased_at: null,
      started_at: null,
      finished_at: null,
      type: spec.type,
      priority: job.priority,
      gpu: false,
      requires: info.requires,
      max_retries: job.max_retries,
      not_before: null,
      checkpoint: null,
      result: null,
      artifacts: [],
      duration_ms: info.duration(params),
    });
  });
  emit(st, "job.submitted", { job_id: job.id }, { state, n_tasks: job.n_tasks, by: job.submitted_by }, at);
  return job;
}

// ---- leasing -------------------------------------------------------------------------

export function isSchedulable(n: NodeRow) {
  return n.state === "online" && !n.draining;
}

function nodeHasGpu(n: NodeRow) {
  return ["1", "true", "yes"].includes(String(n.labels.gpu ?? "").toLowerCase());
}

export function activeTasksOn(st: DemoState, nodeId: string) {
  return st.tasks.filter((t) => t.node_id === nodeId && (t.state === "leased" || t.state === "running"));
}

/** One PULL round for every schedulable node: up to 4 tasks each that fit its free slots. */
export function leaseRound(st: DemoState, at: number = st.now): number {
  const jobsById = new Map(st.jobs.map((j) => [j.id, j]));
  const queued = st.tasks.filter((t) => {
    if (t.state !== "queued" || (t.not_before != null && t.not_before > at)) return false;
    const j = jobsById.get(t.job_id);
    return j != null && (j.state === "queued" || j.state === "running");
  });
  if (queued.length === 0) return 0;
  let leased = 0;
  const nodes = st.nodes.filter(isSchedulable).sort((a, b) => (b.perf ?? 1) - (a.perf ?? 1));
  for (const n of nodes) {
    const active = activeTasksOn(st, n.id);
    let free = n.slots - active.reduce((a, t) => a + t.cpu, 0);
    let mem = (n.mem_gb ?? Infinity) - active.reduce((a, t) => a + t.mem_gb, 0);
    if (free <= 0) continue;
    // store.py: within a priority, fast nodes take the heaviest tasks, slow the lightest.
    const heavyFirst = (n.perf ?? 1) > 1;
    const candidates = queued
      .filter(
        (t) =>
          t.state === "queued" &&
          Object.entries(t.requires).every(([k, v]) => n.labels[k] === v) &&
          (!t.gpu || nodeHasGpu(n)),
      )
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          (heavyFirst ? b.cost - a.cost : a.cost - b.cost) ||
          ms(a.created_at) - ms(b.created_at) ||
          a.seq - b.seq,
      );
    let pulled = 0;
    for (const t of candidates) {
      if (pulled >= 4 || free <= 0) break;
      if (t.cpu > free || t.mem_gb > mem) continue;
      t.state = "leased";
      t.node_id = n.id;
      t.attempt += 1;
      t.leased_at = iso(at);
      t.started_at = null;
      t.progress = null;
      free -= t.cpu;
      mem -= t.mem_gb;
      pulled++;
      leased++;
      const j = jobsById.get(t.job_id)!;
      if (j.state === "queued") {
        j.state = "running";
        j.started_at = j.started_at ?? iso(at);
        emit(st, "job.running", { job_id: j.id }, {}, at);
      }
      emit(st, "task.leased", { job_id: t.job_id, task_id: t.id, node_id: n.id }, { attempt: t.attempt }, at);
    }
  }
  return leased;
}

// ---- finishing -----------------------------------------------------------------------

const TERMINAL: readonly JobState[] = ["succeeded", "failed", "cancelled"];
export const isTerminal = (s: JobState) => TERMINAL.includes(s);

/** store._roll_up: count a finished task and finish the job once every task is done. */
export function rollUp(
  st: DemoState,
  jobId: string,
  outcome: "succeeded" | "failed" | "cancelled",
  error: string | null = null,
  at: number = st.now,
): Job | null {
  const j = st.jobs.find((x) => x.id === jobId);
  if (!j) return null;
  if (outcome === "succeeded") j.n_succeeded++;
  else if (outcome === "failed") j.n_failed++;
  else j.n_cancelled++;
  if (error && !j.error) j.error = error;
  if (isTerminal(j.state)) return null;
  if (j.n_succeeded + j.n_failed + j.n_cancelled < j.n_tasks) return null;
  j.state = j.n_failed ? "failed" : j.n_cancelled ? "cancelled" : "succeeded";
  j.finished_at = iso(at);
  emit(
    st,
    `job.${j.state}` as EventKind,
    { job_id: j.id },
    { succeeded: j.n_succeeded, failed: j.n_failed, cancelled: j.n_cancelled },
    at,
  );
  return j;
}

export function finishTask(st: DemoState, t: DemoTask, at: number = st.now): Job | null {
  t.state = "succeeded";
  t.progress = 100;
  t.finished_at = iso(at);
  t.result = resultFor(st, t);
  const node = t.node_id;
  emit(st, "task.succeeded", { job_id: t.job_id, task_id: t.id, node_id: node }, {}, at);
  return rollUp(st, t.job_id, "succeeded", null, at);
}

/** A handler failure: retry with backoff, or fail the task (and so the job) for good. */
export function failTask(st: DemoState, t: DemoTask, message: string, at: number = st.now): Job | null {
  const ids = { job_id: t.job_id, task_id: t.id, node_id: t.node_id };
  t.failures += 1;
  const error = `handler: ${message}`;
  t.error = error;
  if (t.failures > t.max_retries) {
    t.state = "failed";
    t.finished_at = iso(at);
    emit(st, "task.failed", ids, { error }, at);
    return rollUp(st, t.job_id, "failed", error, at);
  }
  const delay = Math.min(60, 5 * 2 ** (t.failures - 1));
  t.state = "queued";
  t.node_id = null;
  t.not_before = at + delay * SECOND;
  emit(st, "task.retry", ids, { error, failures: t.failures, delay_s: delay }, at);
  return null;
}

/** Live and cancellable task states. */
export const UNFINISHED: readonly TaskState[] = ["held", "queued", "leased", "running"];

export function cancelJob(st: DemoState, j: Job, reason: string, at: number = st.now): boolean {
  if (isTerminal(j.state)) return false;
  const tasks = st.tasks.filter((t) => t.job_id === j.id && UNFINISHED.includes(t.state));
  const running = tasks.filter((t) => t.state === "leased" || t.state === "running").length;
  for (const t of tasks) {
    t.state = "cancelled";
    t.error = reason;
    t.finished_at = iso(at);
  }
  j.state = "cancelled";
  j.error = j.error ?? reason;
  j.finished_at = iso(at);
  j.n_cancelled = st.tasks.filter((t) => t.job_id === j.id && t.state === "cancelled").length;
  emit(st, "job.cancelled", { job_id: j.id }, { reason, tasks: tasks.length, running }, at);
  return true;
}

// ---- schedules -----------------------------------------------------------------------

export function fireSchedule(
  st: DemoState,
  s: ScheduleDef,
  fireAt: number,
  opts: { manual?: boolean; at?: number } = {},
): Job | null {
  const at = opts.at ?? st.now;
  const manual = opts.manual ?? false;
  if (s.deadline_minutes && fireAt + s.deadline_minutes * MINUTE <= at) {
    recordRun(st, s.name, fireAt, null, "missed: past its deadline", manual, at);
    return null;
  }
  const key = `schedule:${s.name}:${manual ? "manual:" : ""}${iso(fireAt)}`;
  const job = submitJob(st, {
    type: s.job.type,
    params: { branch: "main" },
    submitted_by: `schedule:${s.name}`,
    idempotency_key: key,
    priority: s.job.priority,
    max_retries: s.job.max_retries,
    costs: [0.05],
    deadline: s.deadline_minutes ? iso(fireAt + s.deadline_minutes * MINUTE) : null,
    at,
  });
  recordRun(st, s.name, fireAt, job.id, null, manual, at);
  return job;
}

export function recordRun(
  st: DemoState,
  name: string,
  fireAt: number,
  jobId: string | null,
  note: string | null,
  manual: boolean,
  at: number = st.now,
) {
  st.runs.push({ name, fire_at: iso(fireAt), job_id: jobId, note, manual, created_at: iso(at) });
  emit(
    st,
    jobId ? "schedule.fired" : "schedule.missed",
    { job_id: jobId },
    { name, fire_at: iso(fireAt), note, manual },
    at,
  );
}

/** A scheduled job finished: fire every schedule that runs `after` it, with its fire time. */
export function followChain(st: DemoState, finished: Job, at: number = st.now): Job[] {
  if (!finished.submitted_by.startsWith("schedule:")) return [];
  const upstream = finished.submitted_by.slice("schedule:".length);
  const run = st.runs.find((r) => r.job_id === finished.id);
  if (!run) return [];
  const out: Job[] = [];
  for (const s of st.schedules) {
    if (s.after !== upstream || !s.enabled) continue;
    const j = fireSchedule(st, s, ms(run.fire_at), { manual: run.manual, at });
    if (j) out.push(j);
  }
  return out;
}
