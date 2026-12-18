/**
 * The demo's reads: the same shapes a Supabase source returns from the mirror tables.
 * Every read returns fresh objects, so callers can never mutate the simulation.
 */
import type {
  ActiveTask,
  ClusterEvent,
  ClusterSummary,
  Job,
  JobDetail,
  JobFilter,
  JobsPage,
  Node,
  ResultsPage,
  Schedule,
  Task,
  TaskState,
} from "../types";
import { nextFire } from "./cron";
import { type DemoState, type DemoTask, activeTasksOn, iso } from "./model";

const clone = <T>(x: T): T => structuredClone(x);

function publicTask(t: DemoTask): Task {
  return {
    id: t.id,
    job_id: t.job_id,
    seq: t.seq,
    state: t.state,
    params: clone(t.params),
    cpu: t.cpu,
    mem_gb: t.mem_gb,
    cost: t.cost,
    node_id: t.node_id,
    attempt: t.attempt,
    failures: t.failures,
    progress: t.progress == null ? null : Math.round(t.progress * 10) / 10,
    error: t.error,
    created_at: t.created_at,
    leased_at: t.leased_at,
    started_at: t.started_at,
    finished_at: t.finished_at,
  };
}

export function readNodes(st: DemoState): Node[] {
  return st.nodes.map((n) => {
    const active = activeTasksOn(st, n.id);
    const online = n.state === "online";
    return {
      ...clone(n),
      active_tasks: active.length,
      mem_reserved_gb: Math.round(active.reduce((a, t) => a + t.mem_gb, 0) * 10) / 10,
      // GAP: Fin-Net drops HEARTBEAT.load today; the demo shows what the column would hold.
      load_1m: online ? Math.round((0.15 + active.length * 0.92) * 100) / 100 : null,
    };
  });
}

export function readSummary(st: DemoState): ClusterSummary {
  const nodes = readNodes(st);
  const open = nodes.filter((n) => n.state === "online" && !n.draining);
  const slots = open.reduce((a, n) => a + n.slots, 0);
  const used = open.reduce((a, n) => a + n.active_tasks, 0);
  return {
    coordinator: { started_at: iso(st.coordinatorStartedAt), last_sync_at: iso(st.now - 1000) },
    nodes_online: nodes.filter((n) => n.state === "online").length,
    nodes_total: nodes.length,
    running_tasks: st.tasks.filter((t) => t.state === "leased" || t.state === "running").length,
    queue_depth: st.tasks.filter((t) => t.state === "queued").length,
    awaiting_approval: st.jobs.filter((j) => j.state === "awaiting_approval").length,
    slot_utilization: slots ? used / slots : 0,
  };
}

export function readJobs(
  st: DemoState,
  filter: JobFilter,
  page: { before?: string | null; limit?: number } = {},
): JobsPage {
  const limit = page.limit ?? 20;
  const rows = st.jobs
    .filter(
      (j) =>
        (!filter.state || j.state === filter.state) &&
        (!filter.type || j.type === filter.type) &&
        (!page.before || j.created_at < page.before),
    )
    // GET /jobs order: created_at desc, id desc.
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    .slice(0, limit);
  return {
    jobs: rows.map(clone),
    next_before: rows.length === limit ? rows[rows.length - 1].created_at : null,
  };
}

function taskCounts(st: DemoState, jobId: string): Partial<Record<TaskState, number>> {
  const out: Partial<Record<TaskState, number>> = {};
  for (const t of st.tasks) if (t.job_id === jobId) out[t.state] = (out[t.state] ?? 0) + 1;
  return out;
}

export function readJob(
  st: DemoState,
  jobId: string,
  page: { afterSeq?: number; limit?: number } = {},
): JobDetail | null {
  const job = st.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  const limit = page.limit ?? 100;
  const tasks = st.tasks
    .filter((t) => t.job_id === jobId && t.seq > (page.afterSeq ?? -1))
    .sort((a, b) => a.seq - b.seq)
    .slice(0, limit);
  return {
    ...clone(job as Job),
    task_counts: taskCounts(st, jobId),
    tasks: tasks.map(publicTask),
    next_after_seq: limit && tasks.length === limit ? tasks[tasks.length - 1].seq : null,
  };
}

export function readResults(
  st: DemoState,
  jobId: string,
  page: { afterSeq?: number; limit?: number } = {},
): ResultsPage | null {
  const job = st.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  const limit = page.limit ?? 100;
  const tasks = st.tasks
    .filter((t) => t.job_id === jobId && t.seq > (page.afterSeq ?? -1))
    .sort((a, b) => a.seq - b.seq)
    .slice(0, limit);
  return {
    job_id: jobId,
    state: job.state,
    task_counts: taskCounts(st, jobId),
    results: tasks.map((t) => ({
      task_id: t.id,
      seq: t.seq,
      state: t.state,
      node_id: t.node_id,
      result: clone(t.result),
      artifacts: [...t.artifacts],
      error: t.error,
      finished_at: t.finished_at,
    })),
    next_after_seq: tasks.length === limit ? tasks[tasks.length - 1].seq : null,
  };
}

export function readSchedules(st: DemoState): Schedule[] {
  return st.schedules.map((s) => {
    const runs = st.runs
      .filter((r) => r.name === s.name)
      .sort((a, b) => b.fire_at.localeCompare(a.fire_at) || b.created_at.localeCompare(a.created_at))
      .slice(0, 5)
      .map((r) => {
        const j = r.job_id ? st.jobs.find((x) => x.id === r.job_id) : undefined;
        return { ...r, state: j?.state ?? null, error: j?.error ?? null, finished_at: j?.finished_at ?? null };
      });
    const next = s.cron && s.enabled ? nextFire(s.cron, s.timezone, st.now) : null;
    return {
      name: s.name,
      cron: s.cron,
      after: s.after,
      timezone: s.timezone,
      enabled: s.enabled,
      job_type: s.job.type,
      next_fire: next == null ? null : iso(next),
      runs,
    };
  });
}

export function readRecentEvents(st: DemoState, limit = 50): ClusterEvent[] {
  return st.events.slice(-limit).reverse().map(clone);
}

export function readActiveTasks(st: DemoState): ActiveTask[] {
  const jobs = new Map(st.jobs.map((j) => [j.id, j]));
  return st.tasks
    .filter((t) => t.state === "leased" || t.state === "running")
    .map((t) => ({ ...publicTask(t), job_type: t.type, job_key: jobs.get(t.job_id)?.idempotency_key ?? null }));
}
