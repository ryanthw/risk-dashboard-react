import { ChevronRight } from "lucide-react";
import { Metric } from "@/components/ui/metric";
import { cn } from "@/lib/cn";
import {
  ago,
  jobLabel,
  runningPct,
  NODE_KIND_LABEL,
  NODE_TONE,
  nodeKind,
  nodeStatus,
  NODE_STATUS_LABEL,
} from "../format";
import type { ActiveTask, ClusterSummary, Job, JobState, Node } from "../types";
import { StateText, StatusDot } from "./common";

/** The mockup's KPI row. "Cluster CPU" becomes slot use: Fin-Net does not store CPU %. */
export function ClusterKpis({ summary }: { summary: ClusterSummary }) {
  const util = Math.round(summary.slot_utilization * 100);
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <Metric
        label="Nodes online"
        value={
          <>
            {summary.nodes_online}{" "}
            <span className="text-lg text-muted-foreground">/ {summary.nodes_total}</span>
          </>
        }
      />
      <Metric label="Running tasks" value={summary.running_tasks} accent="primary" />
      <Metric
        label="Queue depth"
        value={summary.queue_depth}
        hint={summary.awaiting_approval ? `${summary.awaiting_approval} job awaiting approval` : "tasks queued"}
      />
      <Metric
        label="Slots in use"
        value={`${util}%`}
        accent="gain"
        hint="of online, undrained nodes"
      />
    </div>
  );
}

/** Phone layout for the topology: one row per node; tap opens the node. */
export function NodeList({
  nodes,
  now,
  onOpen,
}: {
  nodes: Node[];
  now: number;
  onOpen: (n: Node) => void;
}) {
  return (
    <ul className="divide-y divide-border/60">
      {nodes.map((n) => {
        const s = nodeStatus(n);
        return (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => onOpen(n)}
              className="flex w-full items-center gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <StatusDot status={s} className="h-2.5 w-2.5" />
              <span className="min-w-0 flex-1">
                <span className={cn("block text-sm font-semibold", s === "offline" && "text-muted-foreground")}>{n.id}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {NODE_KIND_LABEL[nodeKind(n)]} ·{" "}
                  {s === "offline" ? `last seen ${ago(n.last_seen, now)}` : `${n.active_tasks}/${n.slots} slots`}
                </span>
              </span>
              <span className={cn("text-xs font-medium", NODE_TONE[s].text)}>{NODE_STATUS_LABEL[s]}</span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const QUEUE_RANK: Record<JobState, number> = {
  running: 0,
  awaiting_approval: 1,
  queued: 2,
  failed: 3,
  succeeded: 4,
  cancelled: 5,
};

/** Live work first (running, needs approval, queued), then the latest finished. */
// eslint-disable-next-line react-refresh/only-export-components
export function queueOrder(jobs: Job[], max = 6): Job[] {
  return [...jobs]
    .sort((a, b) => QUEUE_RANK[a.state] - QUEUE_RANK[b.state] || b.created_at.localeCompare(a.created_at))
    .slice(0, max);
}

function subline(j: Job, tasks: ActiveTask[]): string {
  if (j.state === "running") {
    const nodes = [...new Set(tasks.filter((t) => t.job_id === j.id).map((t) => t.node_id))];
    const where = nodes.length === 1 ? nodes[0] : `${nodes.length} nodes`;
    return `${j.type} · ${where}`;
  }
  return `${j.type} · ${j.submitted_by}`;
}

/** The mockup's job queue column. */
export function JobQueue({
  jobs,
  tasks,
  queueDepth,
  onOpenJob,
  onViewAll,
}: {
  jobs: Job[];
  tasks: ActiveTask[];
  queueDepth: number;
  onOpenJob: (id: string) => void;
  onViewAll: () => void;
}) {
  const rows = queueOrder(jobs);
  return (
    <div className="flex flex-col">
      {rows.map((j, i) => (
        <button
          key={j.id}
          type="button"
          onClick={() => onOpenJob(j.id)}
          className={cn(
            "flex items-start justify-between gap-3 py-3 text-left transition-colors duration-fast hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            i < rows.length - 1 && "border-b border-border/60",
          )}
        >
          <span className="min-w-0">
            <span className="block truncate font-mono text-[0.8rem] font-medium">{jobLabel(j)}</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{subline(j, tasks)}</span>
          </span>
          <StateText state={j.state} suffix={runningPct(j)} />
        </button>
      ))}
      {rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No jobs yet.</p>}
      <button
        type="button"
        onClick={onViewAll}
        className="mt-3 self-start text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        View all jobs ({queueDepth} tasks queued) →
      </button>
    </div>
  );
}
