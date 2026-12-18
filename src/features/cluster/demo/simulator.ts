/**
 * Advances the demo cluster and applies demo actions. Both mutate the state in place and
 * return the events they emitted, which the demo source hands to subscribers.
 *
 * Deterministic: the same state and the same sequence of step() / applyCommand() calls
 * give the same result. The scripted beats (a node drains and later resumes, a job that
 * fails after its retry) are timed from when the state was created.
 */
import type { ClusterCommand, ClusterEvent, CommandResult, Job } from "../types";
import { jobLabel as label } from "../format";
import { firesBetween } from "./cron";
import {
  DEMO_ACTOR,
  SECOND,
  type DemoState,
  type DemoTask,
  TYPE_INFO,
  activeTasksOn,
  cancelJob,
  emit,
  failTask,
  finishTask,
  fireSchedule,
  followChain,
  iso,
  isTerminal,
  leaseRound,
  submitJob,
} from "./model";

/** A draining node lets a task finish if it has less than this left; longer ones requeue. */
export const DRAIN_GRACE_MS = 10 * SECOND;
export const ARRIVAL_EVERY_MS = 50 * SECOND;

/** The scripted beats: when (after creation) and what. */
export const BEATS = {
  drain: { at: 12 * SECOND, node: "node-b", reason: "manual (phone:demo-phone)" },
  fail: { at: 20 * SECOND },
  resume: { at: 80 * SECOND, node: "node-b" },
} as const;

function since<T>(st: DemoState, fn: () => T): { value: T; events: ClusterEvent[] } {
  const mark = st.nextEventId;
  const value = fn();
  return { value, events: st.events.filter((e) => e.id >= mark) };
}

function onJobFinished(st: DemoState, j: Job | null) {
  if (j) followChain(st, j);
}

function runningDuration(st: DemoState, t: DemoTask): number {
  const node = st.nodes.find((n) => n.id === t.node_id);
  return t.duration_ms / (node?.perf ?? 1);
}

function beats(st: DemoState) {
  const elapsed = st.now - st.createdAt;
  if (elapsed >= BEATS.drain.at && !st.beatsDone.has("drain")) {
    st.beatsDone.add("drain");
    setDrain(st, BEATS.drain.node, true, BEATS.drain.reason);
  }
  if (elapsed >= BEATS.fail.at && !st.beatsDone.has("fail")) {
    st.beatsDone.add("fail");
    submitJob(st, {
      type: "system.fail",
      params: { message: "requested failure", retryable: true },
      submitted_by: "cli:laptop",
      idempotency_key: "fail-check",
      priority: 9,
      max_retries: 1,
    });
  }
  if (elapsed >= BEATS.resume.at && !st.beatsDone.has("resume")) {
    st.beatsDone.add("resume");
    setDrain(st, BEATS.resume.node, false, "");
  }
}

/** Keep the demo alive: a small job now and then, and a new sweep once the last one ends. */
function arrivals(st: DemoState) {
  const sweepActive = st.jobs.some(
    (j) => j.type === "system.sized_sweep" && (j.state === "queued" || j.state === "running"),
  );
  if (!sweepActive) {
    st.sweepVersion += 1;
    const sizes = Array.from({ length: 180 }, () => st.rng.int(20, 120));
    submitJob(st, {
      type: "system.sized_sweep",
      params: { sizes, seconds_per_unit: 0.25 },
      taskParams: sizes.map((size, i) => ({ i, size, seconds: size * 0.25 })),
      costs: sizes.map((s) => s / 3600),
      submitted_by: "cli:laptop",
      idempotency_key: `sweep-demo-v${st.sweepVersion}`,
    });
  }
  if (st.now - st.lastArrival < ARRIVAL_EVERY_MS) return;
  st.lastArrival = st.now;
  const n = st.arrivalSeq++;
  const pick = n % 3;
  if (pick === 0) {
    submitJob(st, {
      type: "system.sweep_test",
      params: { n: 24, seconds: 1 },
      taskParams: Array.from({ length: 24 }, (_, i) => ({ i, seconds: 1 })),
      submitted_by: "agent:research",
      priority: 4,
    });
  } else if (pick === 1) {
    submitJob(st, { type: "system.echo", params: { message: "hello" }, submitted_by: "cli:laptop", idempotency_key: `smoke-echo-${n}` });
  } else {
    submitJob(st, { type: "system.sleep", params: { seconds: 25 }, submitted_by: "phone:demo-phone", priority: 6 });
  }
}

function cronFires(st: DemoState, from: number) {
  for (const s of st.schedules) {
    if (!s.cron || !s.enabled) continue;
    for (const t of firesBetween(s.cron, s.timezone, from, st.now)) fireSchedule(st, s, t);
  }
}

/** Advance the simulated clock by `dtMs` and apply one round of cluster activity. */
export function step(st: DemoState, dtMs: number = SECOND): ClusterEvent[] {
  return since(st, () => {
    const from = st.now;
    st.now += dtMs;
    for (const n of st.nodes) if (n.state === "online") n.last_seen = iso(st.now - st.rng.int(0, 2) * SECOND);

    beats(st);
    cronFires(st, from);

    // Draining nodes: long tasks checkpoint (if their type can) and go back to the queue.
    for (const n of st.nodes.filter((x) => x.draining)) {
      for (const t of activeTasksOn(st, n.id)) {
        const remaining = runningDuration(st, t) * (1 - (t.progress ?? 0) / 100);
        if (t.state === "running" && remaining <= DRAIN_GRACE_MS) continue;
        const pct = Math.round(t.progress ?? 0);
        const checkpoints = TYPE_INFO[t.type]?.checkpoints;
        emit(st, "task.interrupted", { job_id: t.job_id, task_id: t.id, node_id: n.id }, {
          message: checkpoints ? `stopped at ${pct}% (checkpointed)` : `stopped at ${pct}% for drain`,
        });
        t.checkpoint = checkpoints ? { done: pct } : t.checkpoint;
        t.state = "queued";
        t.node_id = null;
        t.progress = null;
        t.not_before = null;
      }
    }

    // Leased → running; running tasks make progress and finish.
    for (const t of st.tasks) {
      if (t.state === "leased" && t.leased_at && Date.parse(t.leased_at) < st.now) {
        t.state = "running";
        t.started_at = iso(st.now);
        t.progress = (t.checkpoint?.done as number | undefined) ?? 0;
        emit(st, "task.started", { job_id: t.job_id, task_id: t.id, node_id: t.node_id });
        continue;
      }
      if (t.state !== "running") continue;
      t.progress = Math.min(100, (t.progress ?? 0) + (100 * dtMs) / runningDuration(st, t));
      if (t.progress < 100) continue;
      if (t.type === "system.fail") {
        t.progress = 100;
        onJobFinished(st, failTask(st, t, `RuntimeError: ${String(t.params.message ?? "requested failure")}`));
      } else {
        onJobFinished(st, finishTask(st, t));
      }
    }

    arrivals(st);
    leaseRound(st);
  }).events;
}

function setDrain(st: DemoState, nodeId: string, draining: boolean, reason: string): boolean {
  const n = st.nodes.find((x) => x.id === nodeId);
  if (!n) return false;
  n.draining = draining;
  n.drain_reason = draining ? reason || null : null;
  emit(st, draining ? "node.drain" : "node.resume", { node_id: nodeId }, reason ? { reason } : {});
  return true;
}

const reject = (message: string): CommandResult => ({ ok: false, status: "rejected", message });

/** Apply a demo action. Messages follow the API's own wording where it has one. */
export function applyCommand(
  st: DemoState,
  cmd: ClusterCommand,
): { result: CommandResult; events: ClusterEvent[] } {
  const { value, events } = since(st, (): CommandResult => {
    switch (cmd.kind) {
      case "cancel_job": {
        const j = st.jobs.find((x) => x.id === cmd.job_id);
        if (!j) return reject("no such job");
        if (isTerminal(j.state)) return reject(`job is ${j.state}; nothing to cancel`);
        const reason = cmd.reason ? `${cmd.reason} (${DEMO_ACTOR})` : `by ${DEMO_ACTOR}`;
        cancelJob(st, j, reason);
        followChain(st, j);
        return { ok: true, status: "done", message: `Cancelled ${label(j)}` };
      }
      case "approve_job": {
        const j = st.jobs.find((x) => x.id === cmd.job_id);
        if (!j) return reject("no such job");
        if (j.state !== "awaiting_approval") return reject(`job is ${j.state}, not awaiting approval`);
        for (const t of st.tasks) if (t.job_id === j.id && t.state === "held") t.state = "queued";
        j.state = "queued";
        j.approved_by = DEMO_ACTOR;
        emit(st, "job.approved", { job_id: j.id }, { by: DEMO_ACTOR });
        leaseRound(st);
        return { ok: true, status: "done", message: `Approved ${label(j)}; ${j.n_tasks} tasks queued` };
      }
      case "drain_node":
      case "resume_node": {
        const draining = cmd.kind === "drain_node";
        const reason = draining ? (cmd.reason ? cmd.reason : `manual (${DEMO_ACTOR})`) : "";
        const n = st.nodes.find((x) => x.id === cmd.node_id);
        if (!n) return reject("no such node");
        if (n.draining === draining) return reject(`${n.id} is already ${draining ? "draining" : "accepting work"}`);
        setDrain(st, n.id, draining, reason);
        if (!draining) leaseRound(st);
        const offline = n.state === "offline" ? " (offline: applies when it reconnects)" : "";
        return { ok: true, status: "done", message: `${draining ? "Draining" : "Resumed"} ${n.id}${offline}` };
      }
      case "run_schedule": {
        const s = st.schedules.find((x) => x.name === cmd.name);
        if (!s) return reject("no such schedule");
        if (!s.enabled) return reject("schedule is disabled");
        const j = fireSchedule(st, s, st.now, { manual: true });
        if (!j) return reject("the run was recorded missed");
        leaseRound(st);
        return { ok: true, status: "done", message: `Started ${s.name}`, job_id: j.id };
      }
    }
  });
  return { result: value, events };
}
