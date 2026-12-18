import { useState } from "react";
import { cn } from "@/lib/cn";
import type { ClusterEvent } from "../types";

const GROUPS = [
  { prefix: "job.", label: "Jobs" },
  { prefix: "node.", label: "Nodes" },
  { prefix: "schedule.", label: "Schedules" },
  { prefix: "task.", label: "Tasks" },
] as const;

const KIND_TONE: Record<string, string> = {
  "job.succeeded": "text-gain",
  "task.succeeded": "text-gain",
  "job.failed": "text-loss",
  "task.failed": "text-loss",
  "task.retry": "text-amber-400",
  "task.interrupted": "text-amber-400",
  "task.lease_expired": "text-amber-400",
  "task.requeued": "text-amber-400",
  "node.drain": "text-amber-400",
  "node.offline": "text-muted-foreground",
  "schedule.missed": "text-amber-400",
  "job.cancelled": "text-muted-foreground",
  "task.cancelled": "text-muted-foreground",
};

const short = (id: string | null) => (id ? id.slice(0, 8) : "");

/** One line per event, from the fields Fin-Net puts in each kind's `data`. */
// eslint-disable-next-line react-refresh/only-export-components
export function describeEvent(e: ClusterEvent): string {
  const d = e.data as Record<string, unknown>;
  switch (e.kind) {
    case "job.submitted":
      return `${d.n_tasks} task${d.n_tasks === 1 ? "" : "s"} by ${d.by}${d.state === "awaiting_approval" ? ", awaiting approval" : ""}`;
    case "job.approved":
      return `by ${d.by}`;
    case "job.succeeded":
    case "job.failed":
      return `${d.succeeded} ok · ${d.failed} failed · ${d.cancelled} cancelled`;
    case "job.cancelled":
      return `${d.reason}${d.running ? ` · ${d.running} running stopped` : ""}`;
    case "task.leased":
      return `to ${e.node_id} · attempt ${d.attempt}`;
    case "task.started":
    case "task.succeeded":
    case "task.lease_expired":
    case "task.requeued":
      return `on ${e.node_id}`;
    case "task.failed":
      return String(d.error);
    case "task.retry":
      return `retry in ${d.delay_s}s (${d.failures} failure${d.failures === 1 ? "" : "s"})`;
    case "task.interrupted":
    case "task.cancelled":
      return `${e.node_id ? `${e.node_id}: ` : ""}${d.message}`;
    case "node.online":
      return `${d.slots} slots${d.draining ? ", still draining" : ""}`;
    case "node.drain":
      return d.reason ? String(d.reason) : "draining";
    case "node.resume":
      return "accepting work";
    case "node.offline":
      return "disconnected";
    case "schedule.fired":
      return `${d.name}${d.manual ? " (manual)" : ""}`;
    case "schedule.missed":
      return `${d.name}: ${d.note ?? "missed"}`;
    default:
      return "";
  }
}

function subject(e: ClusterEvent): string {
  if (e.kind.startsWith("node.")) return e.node_id ?? "";
  if (e.kind.startsWith("task.")) return `t-${short(e.task_id).slice(0, 6)}`;
  return e.job_id ? `job ${short(e.job_id)}` : "";
}

export function EventFeed({
  events,
  onOpenJob,
  maxHeight = 420,
}: {
  events: ClusterEvent[];
  onOpenJob: (id: string) => void;
  maxHeight?: number;
}) {
  // Task events are many and small; they start hidden.
  const [shown, setShown] = useState<Set<string>>(() => new Set(["job.", "node.", "schedule."]));
  const visible = events.filter((e) => [...shown].some((p) => e.kind.startsWith(p))).slice(0, 100);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Event types">
        {GROUPS.map((g) => {
          const on = shown.has(g.prefix);
          return (
            <button
              key={g.prefix}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setShown((s) => {
                  const n = new Set(s);
                  if (on) n.delete(g.prefix);
                  else n.add(g.prefix);
                  return n;
                })
              }
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {g.label}
            </button>
          );
        })}
      </div>
      <ol className="overflow-y-auto scrollbar-thin" style={{ maxHeight }} aria-live="polite" aria-relevant="additions">
        {visible.map((e) => (
          <li key={e.id} className="animate-fade-in border-b border-border/40 py-2 last:border-0">
            <div className="flex items-baseline gap-2 text-xs">
              <time className="tnum shrink-0 text-muted-foreground" dateTime={e.ts}>
                {new Date(e.ts).toLocaleTimeString("en-US", { hour12: false })}
              </time>
              <span className={cn("shrink-0 font-mono font-medium", KIND_TONE[e.kind] ?? "text-primary")}>{e.kind}</span>
              {e.job_id && !e.kind.startsWith("node.") ? (
                <button
                  type="button"
                  className="truncate font-mono text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => onOpenJob(e.job_id!)}
                >
                  {subject(e)}
                </button>
              ) : (
                <span className="truncate font-mono text-muted-foreground">{subject(e)}</span>
              )}
            </div>
            <p className="mt-0.5 break-words pl-[4.6rem] text-xs text-muted-foreground">{describeEvent(e)}</p>
          </li>
        ))}
        {visible.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No events yet.</li>}
      </ol>
    </div>
  );
}
