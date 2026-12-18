import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createDemoState } from "../demo/fixtures";
import { readActiveTasks, readJob, readJobs, readNodes, readRecentEvents, readSchedules, readSummary } from "../demo/queries";
import { step } from "../demo/simulator";
import { Topology, radialLayout } from "./Topology";
import { NodeCard } from "./NodeCard";
import { ClusterKpis, JobQueue, NodeList, queueOrder } from "./Panels";
import { JobsTable } from "./JobsTable";
import { JobDetailView } from "./JobDetail";
import { Schedules } from "./Schedules";
import { EventFeed, describeEvent } from "./EventFeed";
import { jobLabel } from "../format";

// Rendered to static HTML from the seeded demo state: no DOM library needed, and the
// fixed seed and clock make the output stable.
const NOW = Date.UTC(2026, 11, 18, 2, 0, 0);
const st = createDemoState(NOW);
const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Topology", () => {
  const html = renderToStaticMarkup(
    <Topology
      nodes={readNodes(st)}
      tasks={readActiveTasks(st)}
      summary={readSummary(st)}
      now={NOW}
      onDrain={noop}
      onResume={noop}
      onOpen={noop}
      onOpenJob={noop}
    />,
  );

  it("draws every node with its status line, and the coordinator", () => {
    const t = text(html);
    for (const id of ["node-a", "node-b", "gpu-box", "node-mac", "node-spare"]) expect(t).toContain(id);
    expect(t).toContain("Offline · 3h");
    expect(t).toMatch(/Busy · \d+ tasks/);
    expect(t).toContain("Coordinator");
    expect(t).toContain("Online · 23d");
  });

  it("makes each node a focusable button with a spoken label", () => {
    expect(html.match(/role="button" tabindex="0"/g)).toHaveLength(5);
    expect(html).toContain('aria-label="node-spare, Server worker, Offline · 3h"');
  });

  it("styles links by status: flowing for busy, dotted for offline", () => {
    expect(html).toContain("cl-flow");
    expect(html).toContain('stroke-dasharray="2 7"');
  });

  it("lays nodes out on a ring, starting at the top (or −135° for four)", () => {
    const five = radialLayout(5);
    expect(five.points[0]).toEqual({ x: 380, y: 230 - 165 });
    const four = radialLayout(4);
    expect(four.points[0].x).toBeLessThan(380);
    expect(four.points[0].y).toBeLessThan(230);
    expect(radialLayout(10).points).toHaveLength(10);
  });
});

describe("NodeCard", () => {
  const nodes = readNodes(st);
  it("shows slots, memory and running tasks for a busy node, with no host or address", () => {
    const n = nodes.find((x) => x.id === "gpu-box")!;
    const t = text(renderToStaticMarkup(<NodeCard node={n} tasks={readActiveTasks(st).filter((x) => x.node_id === n.id)} now={NOW} onDrain={noop} />));
    expect(t).toContain("PC worker · GPU");
    expect(t).toContain(`Slots · ${n.slots}`);
    expect(t).toMatch(/Running tasks · \d+/i);
    expect(t).toContain("Drain");
    expect(t).not.toMatch(/Tailnet|IP\b/);
  });

  it("explains an offline node", () => {
    const n = nodes.find((x) => x.id === "node-spare")!;
    expect(text(renderToStaticMarkup(<NodeCard node={n} tasks={[]} now={NOW} />))).toContain("Last heartbeat 3 h ago");
  });

  it("offers Resume for a draining node", () => {
    const n = { ...nodes[1], draining: true, drain_reason: "manual (phone:demo-phone)" };
    const t = text(renderToStaticMarkup(<NodeCard node={n} tasks={[]} now={NOW} onDrain={noop} onResume={noop} />));
    expect(t).toContain("Resume");
    expect(t).toContain("manual (phone:demo-phone)");
  });
});

describe("panels", () => {
  it("KPIs show nodes online and queue depth", () => {
    const s = readSummary(st);
    const t = text(renderToStaticMarkup(<ClusterKpis summary={s} />));
    expect(t).toContain(`${s.nodes_online} / ${s.nodes_total}`);
    expect(t).toContain(String(s.queue_depth));
    expect(t).toContain("1 job awaiting approval");
  });

  it("the job queue lists running, then needs approval, then queued", () => {
    const jobs = readJobs(st, {}, { limit: 50 }).jobs;
    const order = queueOrder(jobs).map((j) => j.state);
    expect(order.indexOf("running")).toBeLessThan(order.indexOf("awaiting_approval"));
    expect(order.indexOf("awaiting_approval")).toBeLessThan(order.indexOf("queued"));
    const t = text(renderToStaticMarkup(<JobQueue jobs={jobs} tasks={readActiveTasks(st)} queueDepth={10} onOpenJob={noop} onViewAll={noop} />));
    expect(t).toContain("Needs approval");
    expect(t).toMatch(/sweep-demo-v3 system\.sized_sweep · \d nodes Running \d+%/);
  });

  it("the phone node list shows each node and its slots", () => {
    const t = text(renderToStaticMarkup(<NodeList nodes={readNodes(st)} now={NOW} onOpen={noop} />));
    expect(t).toMatch(/node-a Server worker · \d+\/12 slots/);
    expect(t).toContain("last seen 3 h ago");
  });

  it("the jobs table shows one row per job, and an empty state when filtered to nothing", () => {
    const page = readJobs(st, {}, { limit: 15 });
    const html = renderToStaticMarkup(
      <JobsTable jobs={page.jobs} loading={false} now={NOW} page={0} hasOlder onOlder={noop} onNewer={noop} onOpenJob={noop} />,
    );
    expect(html.match(/<tr/g)!.length).toBe(16); // header + 15
    expect(text(html)).toContain("Page 1");
    const empty = renderToStaticMarkup(<JobsTable jobs={[]} loading={false} now={NOW} page={0} hasOlder={false} onOlder={noop} onNewer={noop} onOpenJob={noop} />);
    expect(text(empty)).toContain("No jobs match");
  });
});

describe("job detail", () => {
  const byKey = (k: string) => st.jobs.find((j) => j.idempotency_key === k)!;

  it("a job awaiting approval explains why and offers Approve", () => {
    const j = readJob(st, byKey("agent-sweep-wide").id)!;
    const t = text(renderToStaticMarkup(<JobDetailView job={j} results={null} resultsLoading={false} now={NOW} onApprove={noop} onCancel={noop} />));
    expect(t).toContain("Approve");
    expect(t).toContain("over the agent approval threshold");
    expect(t).toContain("Held 120");
  });

  it("a failed job shows its error and no Cancel", () => {
    const failed = st.jobs.find((j) => j.state === "failed")!;
    const t = text(renderToStaticMarkup(<JobDetailView job={readJob(st, failed.id)!} results={null} resultsLoading={false} now={NOW} onCancel={noop} />));
    expect(t).toContain("handler: CommandFailed");
    expect(t).not.toContain("Cancel job");
  });

  it("labels scheduled jobs by schedule, fire day and manual", () => {
    const manual = st.jobs.find((j) => j.idempotency_key?.includes(":manual:"))!;
    expect(jobLabel(manual)).toMatch(/^portfolio-snapshot · [A-Z][a-z]{2} \d+ · manual$/);
  });
});

describe("schedules and events", () => {
  it("schedules show the chain, a missed run's note, and Run now", () => {
    const t = text(renderToStaticMarkup(<Schedules schedules={readSchedules(st)} now={NOW} onRun={noop} onOpenJob={noop} />));
    expect(t).toContain("portfolio-snapshot");
    expect(t).toContain("after portfolio-snapshot");
    expect(t).toContain("Missed");
    expect(t).toContain("missed: the coordinator was down past the catch-up window");
    expect(t.match(/Run now/g)).toHaveLength(3);
  });

  it("the feed describes each kind from its data, and hides task events by default", () => {
    const s2 = createDemoState(NOW);
    for (let i = 0; i < 25; i++) step(s2);
    const events = readRecentEvents(s2, 400);
    const drain = events.find((e) => e.kind === "node.drain")!;
    expect(describeEvent(drain)).toBe("manual (phone:demo-phone)");
    const retry = events.find((e) => e.kind === "task.retry");
    if (retry) expect(describeEvent(retry)).toMatch(/^retry in \d+s/);
    const html = renderToStaticMarkup(<EventFeed events={events} onOpenJob={noop} />);
    expect(text(html)).toContain("node.drain");
    expect(text(html)).not.toContain("task.leased");
  });
});
