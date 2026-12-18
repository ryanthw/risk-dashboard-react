import { describe, expect, it } from "vitest";
import { createDemoState, DEMO_SEED } from "./fixtures";
import { applyCommand, BEATS, step } from "./simulator";
import { readJob, readJobs, readNodes, readSchedules, readSummary } from "./queries";
import { createDemoSource } from "./demoSource";
import { firesBetween, nextFire } from "./cron";
import { SECOND, type DemoState } from "./model";
import { EVENT_KINDS, JOB_STATES, TASK_STATES } from "../types";

// A fixed "now" (Thu Dec 17 2026, 21:00 New York), so every assertion is stable.
const NOW = Date.UTC(2026, 11, 18, 2, 0, 0);

const fresh = () => createDemoState(NOW);
const run = (st: DemoState, seconds: number) => {
  const events = [];
  for (let i = 0; i < seconds; i++) events.push(...step(st, SECOND));
  return events;
};
const job = (st: DemoState, key: string) => st.jobs.find((j) => j.idempotency_key === key)!;

describe("demo fixtures", () => {
  it("are deterministic for a seed", () => {
    const a = fresh();
    const b = fresh();
    expect(a.jobs.map((j) => j.id)).toEqual(b.jobs.map((j) => j.id));
    expect(a.events).toEqual(b.events);
    expect(createDemoState(NOW, DEMO_SEED + 1).jobs[0].id).not.toEqual(a.jobs[0].id);
  });

  it("use only Fin-Net's states and event kinds", () => {
    const st = fresh();
    run(st, 120);
    for (const j of st.jobs) expect(JOB_STATES).toContain(j.state);
    for (const t of st.tasks) expect(TASK_STATES).toContain(t.state);
    for (const e of st.events) expect(EVENT_KINDS).toContain(e.kind);
  });

  it("use only registered job types", () => {
    const st = fresh();
    run(st, 120);
    for (const j of st.jobs) expect(j.type).toMatch(/^(system|book)\./);
  });

  it("carry nothing that looks like real infrastructure", () => {
    const text = JSON.stringify(fresh());
    expect(text).not.toMatch(/ts\.net|tailscale|https?:\/\/|@[a-z0-9-]+\.[a-z]/i);
    expect(text).not.toMatch(/\b100\.\d+\.\d+\.\d+\b/); // tailnet addresses
    expect(text).not.toMatch(/\bfin-(pc|mac|server|gpu|spare|mini)/);
  });

  it("start with the cases the page has to show", () => {
    const st = fresh();
    const nodes = readNodes(st);
    expect(nodes.map((n) => n.id)).toEqual(["node-a", "node-b", "gpu-box", "node-mac", "node-spare"]);
    expect(nodes.find((n) => n.id === "node-spare")!.state).toBe("offline");
    expect(nodes.filter((n) => n.active_tasks > 0).length).toBeGreaterThanOrEqual(3);

    expect(job(st, "agent-sweep-wide").state).toBe("awaiting_approval");
    expect(job(st, "agent-sweep-wide").est_cpu_hours).toBeGreaterThan(2);
    expect(st.tasks.filter((t) => t.job_id === job(st, "agent-sweep-wide").id).every((t) => t.state === "held")).toBe(true);

    const failed = st.jobs.filter((j) => j.state === "failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].type).toBe("book.pull");
    expect(failed[0].error).toMatch(/^handler: /);

    const s = readSummary(st);
    expect(s.queue_depth).toBeGreaterThan(50);
    expect(s.awaiting_approval).toBe(1);
    expect(s.nodes_online).toBe(4);
  });

  it("seed the schedule history, including a missed run", () => {
    const [snap, report, pull] = readSchedules(fresh());
    expect(snap.next_fire).not.toBeNull();
    expect(report.after).toBe("portfolio-snapshot");
    expect(snap.runs[0].manual).toBe(true); // today's run, started by hand
    expect(snap.runs[0].state).toBe("running");
    expect(snap.runs.some((r) => r.note?.startsWith("missed:"))).toBe(true);
    expect(pull.runs.some((r) => r.state === "failed")).toBe(true);
    // Chain runs share their upstream's fire time.
    expect(report.runs[0].fire_at).toBe(pull.runs[0].fire_at);
  });
});

describe("demo simulator", () => {
  it("progresses running tasks to success and rolls jobs up", () => {
    const st = fresh();
    const before = readSummary(st);
    const doneBefore = st.tasks.filter((t) => t.state === "succeeded").length;
    run(st, 30);
    expect(st.tasks.filter((t) => t.state === "succeeded").length).toBeGreaterThan(doneBefore + 20);
    expect(readSummary(st).queue_depth).toBeLessThan(before.queue_depth);
    const echo = st.jobs.find((j) => j.type === "system.echo" && j.state !== "succeeded");
    expect(echo).toBeUndefined();
  });

  it("drains node-b on cue: no new work, long tasks requeue, then resumes", () => {
    const st = fresh();
    const events = run(st, BEATS.drain.at / SECOND + 2);
    expect(events.some((e) => e.kind === "node.drain" && e.node_id === "node-b")).toBe(true);
    expect(events.some((e) => e.kind === "task.interrupted" && e.node_id === "node-b")).toBe(true);
    const interrupted = events.filter((e) => e.kind === "task.interrupted").map((e) => e.task_id);
    // Leases after the drain never go to node-b.
    const drainAt = events.find((e) => e.kind === "node.drain")!.id;
    expect(events.some((e) => e.kind === "task.leased" && e.node_id === "node-b" && e.id > drainAt)).toBe(false);
    // An interrupted task is picked up again elsewhere.
    run(st, 10);
    const moved = st.tasks.filter((t) => interrupted.includes(t.id) && t.node_id && t.node_id !== "node-b");
    expect(moved.length).toBeGreaterThan(0);
    // Within the 60 s drain target the node is empty.
    run(st, 40);
    expect(readNodes(st).find((n) => n.id === "node-b")!.active_tasks).toBe(0);
    // And later resumes.
    const later = run(st, BEATS.resume.at / SECOND);
    expect(later.some((e) => e.kind === "node.resume" && e.node_id === "node-b")).toBe(true);
  });

  it("runs the schedule chain: snapshot, then report and book pull", () => {
    const st = fresh();
    const events = run(st, 60);
    const fired = events.filter((e) => e.kind === "schedule.fired").map((e) => e.data.name);
    expect(fired).toEqual(expect.arrayContaining(["portfolio-report", "book-pull"]));
    const [snap, report, pull] = readSchedules(st);
    expect(snap.runs[0].state).toBe("succeeded");
    expect(report.runs[0].manual).toBe(true);
    expect(report.runs[0].fire_at).toBe(snap.runs[0].fire_at);
    // Book jobs only ever run on the role=server node.
    run(st, 60);
    const book = st.tasks.filter((t) => t.type.startsWith("book.") && t.node_id);
    expect(book.every((t) => t.node_id === "node-a")).toBe(true);
    expect(pull.job_type).toBe("book.pull");
  });

  it("fails a job after its retries, with a retry event first", () => {
    const st = fresh();
    const events = run(st, 60);
    const fail = job(st, "fail-check");
    expect(fail.state).toBe("failed");
    expect(fail.error).toBe("handler: RuntimeError: requested failure");
    expect(events.some((e) => e.kind === "task.retry" && e.job_id === fail.id)).toBe(true);
    expect(events.some((e) => e.kind === "job.failed" && e.job_id === fail.id)).toBe(true);
  });

  it("is deterministic step by step", () => {
    const a = fresh();
    const b = fresh();
    run(a, 45);
    run(b, 45);
    expect(a.events.at(-1)).toEqual(b.events.at(-1));
    expect(readSummary(a)).toEqual(readSummary(b));
  });

  it("fires a cron schedule when the clock passes its time", () => {
    // 16:14:30 New York on a Friday.
    const st = createDemoState(Date.UTC(2026, 11, 18, 21, 14, 30));
    const events = run(st, 40);
    expect(events.some((e) => e.kind === "schedule.fired" && e.data.name === "portfolio-snapshot" && !e.data.manual)).toBe(true);
  });
});

describe("demo actions", () => {
  it("approve releases held tasks into the queue", () => {
    const st = fresh();
    const j = job(st, "agent-sweep-wide");
    const { result, events } = applyCommand(st, { kind: "approve_job", job_id: j.id });
    expect(result).toMatchObject({ ok: true, status: "done" });
    expect(j.approved_by).toBe("dashboard:demo");
    expect(events.map((e) => e.kind)).toContain("job.approved");
    expect(st.tasks.filter((t) => t.job_id === j.id && t.state === "held")).toHaveLength(0);
    // Approving twice is refused with the API's wording.
    expect(applyCommand(st, { kind: "approve_job", job_id: j.id }).result.message).toMatch(/not awaiting approval/);
  });

  it("cancel stops a running job and every unfinished task", () => {
    const st = fresh();
    const j = job(st, "sweep-demo-v3");
    const { result } = applyCommand(st, { kind: "cancel_job", job_id: j.id });
    expect(result.ok).toBe(true);
    expect(j.state).toBe("cancelled");
    const tasks = st.tasks.filter((t) => t.job_id === j.id);
    expect(tasks.every((t) => ["succeeded", "cancelled"].includes(t.state))).toBe(true);
    expect(applyCommand(st, { kind: "cancel_job", job_id: j.id }).result.ok).toBe(false);
  });

  it("drain and resume a node; unknown targets are rejected", () => {
    const st = fresh();
    expect(applyCommand(st, { kind: "drain_node", node_id: "gpu-box" }).result.ok).toBe(true);
    expect(st.nodes.find((n) => n.id === "gpu-box")!.drain_reason).toBe("manual (dashboard:demo)");
    run(st, 20);
    expect(readNodes(st).find((n) => n.id === "gpu-box")!.active_tasks).toBe(0);
    expect(applyCommand(st, { kind: "resume_node", node_id: "gpu-box" }).result.ok).toBe(true);
    expect(applyCommand(st, { kind: "drain_node", node_id: "nope" }).result).toMatchObject({ ok: false, message: "no such node" });
  });

  it("run a schedule now: manual run, then its chain follows", () => {
    const st = fresh();
    run(st, 60); // let today's chain finish
    const { result } = applyCommand(st, { kind: "run_schedule", name: "portfolio-snapshot" });
    expect(result.ok).toBe(true);
    expect(result.job_id).toBeTruthy();
    const events = run(st, 60);
    expect(events.filter((e) => e.kind === "schedule.fired").map((e) => e.data.name)).toEqual(
      expect.arrayContaining(["portfolio-report", "book-pull"]),
    );
    expect(applyCommand(st, { kind: "run_schedule", name: "nope" }).result.ok).toBe(false);
  });
});

describe("demo reads", () => {
  it("page jobs newest first with a keyset cursor", () => {
    const st = fresh();
    const p1 = readJobs(st, {}, { limit: 5 });
    const p2 = readJobs(st, {}, { before: p1.next_before, limit: 5 });
    expect(p1.jobs).toHaveLength(5);
    expect(p1.jobs[0].created_at >= p1.jobs[4].created_at).toBe(true);
    expect(p2.jobs[0].created_at < p1.jobs[4].created_at).toBe(true);
    expect(new Set([...p1.jobs, ...p2.jobs].map((j) => j.id)).size).toBe(10);
  });

  it("filter jobs by state and type", () => {
    const st = fresh();
    expect(readJobs(st, { state: "failed" }).jobs.map((j) => j.type)).toEqual(["book.pull"]);
    expect(readJobs(st, { type: "book.portfolio_snapshot" }, { limit: 50 }).jobs.every((j) => j.type === "book.portfolio_snapshot")).toBe(true);
  });

  it("return a job with its task counts", () => {
    const st = fresh();
    const d = readJob(st, job(st, "sweep-demo-v3").id)!;
    const counted = Object.values(d.task_counts).reduce((a, b) => a + (b ?? 0), 0);
    expect(counted).toBe(d.n_tasks);
    expect(d.tasks[0].seq).toBe(0);
    expect(d.next_after_seq).toBe(99); // 240 tasks, first page of 100
  });

  it("hand out copies, never the live state", () => {
    const st = fresh();
    readNodes(st)[0].slots = 999;
    expect(st.nodes[0].slots).not.toBe(999);
  });
});

describe("demo source", () => {
  it("publishes events to subscribers by kind prefix, and actions too", async () => {
    const src = createDemoSource({ now: NOW, tickMs: 0 });
    const nodeEvents: string[] = [];
    const off = src.subscribe((e) => nodeEvents.push(e.kind), { kinds: ["node."] });
    for (let i = 0; i < 14; i++) src.advance(SECOND);
    expect(nodeEvents).toContain("node.drain");
    expect(nodeEvents.every((k) => k.startsWith("node."))).toBe(true);
    await src.send({ kind: "drain_node", node_id: "node-mac" });
    expect(nodeEvents.filter((k) => k === "node.drain")).toHaveLength(2);
    off();
  });
});

describe("cron helper", () => {
  it("places weekday 16:15 New York fires across DST", () => {
    const tz = "America/New_York";
    // Winter: 16:15 EST = 21:15 UTC. Summer: 16:15 EDT = 20:15 UTC.
    expect(new Date(nextFire("15 16 * * 1-5", tz, Date.UTC(2026, 11, 17, 12))!).toISOString()).toBe("2026-12-17T21:15:00.000Z");
    expect(new Date(nextFire("15 16 * * 1-5", tz, Date.UTC(2026, 6, 1, 12))!).toISOString()).toBe("2026-07-01T20:15:00.000Z");
    // Friday evening → Monday.
    expect(new Date(nextFire("15 16 * * 1-5", tz, Date.UTC(2026, 11, 18, 23))!).toISOString()).toBe("2026-12-21T21:15:00.000Z");
    expect(firesBetween("15 16 * * 1-5", tz, Date.UTC(2026, 11, 12), Date.UTC(2026, 11, 19))).toHaveLength(5);
  });
});
