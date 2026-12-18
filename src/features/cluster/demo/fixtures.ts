/**
 * The seeded starting state of the demo cluster.
 *
 * Deterministic: the same seed and `now` give the same ids, jobs, tasks and events, so
 * screenshots and tests are stable. Times are laid out relative to `now` so the page
 * reads "2 s ago", not "a year ago".
 *
 * Everything is invented. Node names are generic (node-a, gpu-box…), the one portfolio is
 * "Demo Portfolio", submitters are made-up tokens (cli:laptop, agent:research), and there
 * are no hosts, addresses, tokens, URLs or real job history.
 */
import {
  DAY,
  EVENT_RETENTION,
  HOUR,
  MINUTE,
  SECOND,
  type DemoState,
  type NodeRow,
  type ScheduleDef,
  cancelJob,
  emit,
  finishTask,
  fireSchedule,
  iso,
  leaseRound,
  recordRun,
  rollUp,
  submitJob,
} from "./model";
import { previousFires } from "./cron";
import { createRng } from "./rng";

export const DEMO_SEED = 20261217;

/** The schedules in Fin-Net's infra/coordinator/schedules.toml (no secrets in it). */
export const DEMO_SCHEDULES: ScheduleDef[] = [
  {
    name: "portfolio-snapshot",
    cron: "15 16 * * 1-5",
    after: null,
    timezone: "America/New_York",
    enabled: true,
    deadline_minutes: 300,
    job: { type: "book.portfolio_snapshot", priority: 8, max_retries: 2 },
  },
  {
    name: "portfolio-report",
    cron: null,
    after: "portfolio-snapshot",
    timezone: "America/New_York",
    enabled: true,
    deadline_minutes: 360,
    job: { type: "book.portfolio_report", priority: 7, max_retries: 1 },
  },
  {
    name: "book-pull",
    cron: null,
    after: "portfolio-snapshot",
    timezone: "America/New_York",
    enabled: true,
    deadline_minutes: 420,
    job: { type: "book.pull", priority: 6, max_retries: 2 },
  },
];

function nodes(now: number): NodeRow[] {
  const base = { drain_reason: null, agent_version: "0.4.0", draining: false };
  return [
    // The always-on worker on the coordinator's host: the only one with role=server, so
    // the only one that runs the book.* jobs.
    { ...base, id: "node-a", labels: { kind: "server", role: "server" }, slots: 12, mem_gb: 12.8, perf: 1.0, state: "online", connected_at: iso(now - 23 * DAY), last_seen: iso(now - 1 * SECOND) },
    { ...base, id: "node-b", labels: { kind: "pc" }, slots: 8, mem_gb: 12.8, perf: 1.15, state: "online", connected_at: iso(now - 2 * HOUR), last_seen: iso(now - 2 * SECOND) },
    { ...base, id: "gpu-box", labels: { kind: "pc", gpu: "true" }, slots: 16, mem_gb: 25.6, perf: 1.4, state: "online", connected_at: iso(now - 5 * HOUR), last_seen: iso(now - 2 * SECOND) },
    { ...base, id: "node-mac", labels: { kind: "mac" }, slots: 6, mem_gb: 12.8, perf: 1.2, state: "online", connected_at: iso(now - 40 * MINUTE), last_seen: iso(now - 3 * SECOND) },
    { ...base, id: "node-spare", labels: { kind: "server" }, slots: 4, mem_gb: 6.4, perf: 0.6, state: "offline", agent_version: "0.3.2", connected_at: iso(now - 2 * DAY), last_seen: iso(now - 3 * HOUR) },
  ];
}

/** Run a whole job to the end in the past, on one node, without a simulation. */
function completeInPast(
  st: DemoState,
  jobId: string,
  nodeId: string,
  startAt: number,
  perTaskMs: number,
  failWith?: { message: string; failures: number },
) {
  const job = st.jobs.find((j) => j.id === jobId)!;
  const tasks = st.tasks.filter((t) => t.job_id === jobId);
  job.state = "running";
  job.started_at = iso(startAt);
  emit(st, "job.running", { job_id: jobId }, {}, startAt);
  let t0 = startAt;
  for (const t of tasks) {
    t.node_id = nodeId;
    t.attempt = failWith ? failWith.failures : 1;
    t.leased_at = iso(t0);
    t.started_at = iso(t0);
    const end = t0 + perTaskMs;
    if (failWith) {
      const error = `handler: ${failWith.message}`;
      t.state = "failed";
      t.failures = failWith.failures;
      t.error = error;
      t.progress = 35;
      t.finished_at = iso(end);
      emit(st, "task.failed", { job_id: jobId, task_id: t.id, node_id: nodeId }, { error }, end);
      rollUp(st, jobId, "failed", error, end);
    } else {
      st.now = end; // resultFor stamps the day from st.now
      finishTask(st, t, end);
    }
    t0 = end;
  }
}

export function createDemoState(now: number, seed: number = DEMO_SEED): DemoState {
  const rng = createRng(seed);
  const st: DemoState = {
    rng,
    now,
    createdAt: now,
    coordinatorStartedAt: now - 23 * DAY,
    nodes: nodes(now),
    jobs: [],
    tasks: [],
    schedules: DEMO_SCHEDULES.map((s) => ({ ...s, job: { ...s.job } })),
    runs: [],
    events: [],
    nextEventId: 1,
    retention: Infinity,
    beatsDone: new Set(),
    lastArrival: now,
    arrivalSeq: 0,
    sweepVersion: 3,
  };

  for (const n of st.nodes) {
    emit(st, "node.online", { node_id: n.id }, { slots: n.slots, labels: n.labels, draining: false }, Date.parse(n.connected_at!));
  }
  emit(st, "node.offline", { node_id: "node-spare" }, {}, now - 3 * HOUR);

  // ---- the daily chain, last six weekday fires -----------------------------------------
  const [snap, report, pull] = st.schedules;
  const fires = previousFires(snap.cron!, snap.timezone, now - 10 * MINUTE, 6).reverse(); // oldest first
  fires.forEach((fireAt, i) => {
    const age = fires.length - 1 - i; // 0 = most recent
    if (age === 3) {
      recordRun(st, snap.name, fireAt, null, "missed: the coordinator was down past the catch-up window", false, fireAt + 4 * HOUR + 30 * MINUTE);
      return;
    }
    const s = fireSchedule(st, snap, fireAt, { at: fireAt + 2 * SECOND })!;
    completeInPast(st, s.id, "node-a", fireAt + 4 * SECOND, 38 * SECOND);
    const after = fireAt + 50 * SECOND;
    const r = fireSchedule(st, report, fireAt, { at: after })!;
    completeInPast(st, r.id, "node-a", after + 2 * SECOND, 21 * SECOND);
    const p = fireSchedule(st, pull, fireAt, { at: after })!;
    if (age === 1) {
      // The failure: yesterday's book pull ran out of retries (max_retries 2 → 3 attempts).
      completeInPast(st, p.id, "node-a", after + 25 * SECOND, 9 * MINUTE, {
        message: "CommandFailed: git push exited with code 1 (book/raw rejected: remote moved)",
        failures: 3,
      });
    } else {
      completeInPast(st, p.id, "node-a", after + 25 * SECOND, 31 * SECOND);
    }
  });

  // ---- other history -----------------------------------------------------------------
  const sizes = (n: number, lo: number, hi: number) => Array.from({ length: n }, () => rng.int(lo, hi));
  const sized = (szs: number[], perUnit = 0.25) => ({
    taskParams: szs.map((size, i) => ({ i, size, seconds: size * perUnit })),
    costs: szs.map((size) => size / 3600),
  });

  const v2s = sizes(160, 20, 120);
  const v2 = submitJob(st, {
    type: "system.sized_sweep",
    params: { sizes: v2s, seconds_per_unit: 0.25 },
    ...sized(v2s),
    submitted_by: "cli:laptop",
    idempotency_key: "sweep-demo-v2",
    at: now - 26 * HOUR,
  });
  completeInPast(st, v2.id, "gpu-box", now - 26 * HOUR + 10 * SECOND, 18 * SECOND);

  const echo = submitJob(st, { type: "system.echo", params: { message: "hello" }, submitted_by: "cli:laptop", idempotency_key: "smoke-echo", at: now - 3 * HOUR });
  completeInPast(st, echo.id, "node-mac", now - 3 * HOUR + 1 * SECOND, 1 * SECOND);

  const sleep = submitJob(st, { type: "system.sleep", params: { seconds: 600 }, submitted_by: "phone:demo-phone", idempotency_key: "drain-check", at: now - 2 * HOUR - 5 * MINUTE });
  cancelJob(st, sleep, "by phone:demo-phone", now - 2 * HOUR);

  const st30 = submitJob(st, {
    type: "system.sweep_test",
    params: { n: 30, seconds: 0 },
    taskParams: Array.from({ length: 30 }, (_, i) => ({ i, seconds: 0 })),
    submitted_by: "agent:research",
    at: now - 50 * MINUTE,
  });
  completeInPast(st, st30.id, "node-b", now - 50 * MINUTE + 2 * SECOND, 3 * SECOND);

  st.now = now;

  // ---- live work ---------------------------------------------------------------------
  // Today's snapshot, run by hand a moment ago (as the "Run now" button would): its
  // report and book pull follow when it finishes.
  fireSchedule(st, snap, now - 40 * SECOND, { manual: true, at: now - 40 * SECOND });

  const v3s = sizes(240, 20, 120);
  const v3 = submitJob(st, {
    type: "system.sized_sweep",
    params: { sizes: v3s, seconds_per_unit: 0.25 },
    ...sized(v3s),
    submitted_by: "cli:laptop",
    idempotency_key: "sweep-demo-v3",
    at: now - 4 * MINUTE,
  });

  // The job waiting for approval: an agent's sweep over the 2 CPU-hour threshold.
  const wide = sizes(120, 80, 200);
  submitJob(st, {
    type: "system.sized_sweep",
    params: { sizes: wide, seconds_per_unit: 0.25 },
    ...sized(wide),
    submitted_by: "agent:research",
    idempotency_key: "agent-sweep-wide",
    hold: true,
    at: now - 7 * MINUTE,
  });

  // The first 70 sweep tasks are done; the rest are leased below or wait in the queue.
  const v3tasks = st.tasks.filter((t) => t.job_id === v3.id);
  v3.state = "running";
  v3.started_at = iso(now - 4 * MINUTE + 3 * SECOND);
  emit(st, "job.running", { job_id: v3.id }, {}, Date.parse(v3.started_at));
  const nodeCycle = ["gpu-box", "node-b", "node-a", "node-mac"];
  v3tasks.slice(0, 70).forEach((t, i) => {
    const end = now - 4 * MINUTE + (i + 1) * 3 * SECOND;
    t.node_id = nodeCycle[i % nodeCycle.length];
    t.attempt = 1;
    t.leased_at = iso(end - t.duration_ms);
    t.started_at = iso(end - t.duration_ms);
    finishTask(st, t, end);
  });
  st.now = now;

  submitJob(st, {
    type: "system.sweep_test",
    params: { n: 40, seconds: 2 },
    taskParams: Array.from({ length: 40 }, (_, i) => ({ i, seconds: 2 })),
    submitted_by: "cli:laptop",
    idempotency_key: "sweep-test-40",
    priority: 3,
    at: now - 1 * MINUTE,
  });

  // Fill the workers, then start what was leased, part-way through.
  leaseRound(st, now - 30 * SECOND);
  leaseRound(st, now - 25 * SECOND);
  leaseRound(st, now - 20 * SECOND);
  leaseRound(st, now - 15 * SECOND);
  for (const t of st.tasks) {
    if (t.state !== "leased") continue;
    t.state = "running";
    t.started_at = iso(Date.parse(t.leased_at!) + 200);
    t.progress = t.type.startsWith("book.") ? 55 : rng.int(5, 80);
    emit(st, "task.started", { job_id: t.job_id, task_id: t.id, node_id: t.node_id }, {}, Date.parse(t.started_at));
  }

  // Events were written in build order; the feed wants them in time order.
  st.events.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || a.id - b.id);
  st.events.splice(0, Math.max(0, st.events.length - EVENT_RETENTION));
  st.events.forEach((e, i) => (e.id = i + 1));
  st.retention = EVENT_RETENTION;
  st.nextEventId = st.events.length + 1;
  return st;
}
