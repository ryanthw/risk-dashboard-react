import type { Job, JobState, Node, NodeStatus, TaskState } from "./types";

/**
 * What the page calls a job. Fin-Net jobs have no name; the idempotency key is the
 * human handle (design.md's example key is "sweep-diag-qqq-v3"). A scheduler key,
 * "schedule:<name>:[manual:]<fire time>", reads better as "<name> · manual".
 */
export function jobLabel(j: Pick<Job, "idempotency_key" | "type" | "id">): string {
  const key = j.idempotency_key;
  if (key?.startsWith("schedule:")) {
    const [, name, rest] = key.match(/^schedule:([^:]+):(.*)$/) ?? [];
    if (name) {
      const manual = rest?.startsWith("manual:");
      const t = Date.parse(manual ? rest.slice("manual:".length) : rest);
      const day = Number.isNaN(t) ? "" : ` · ${new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
      return `${name}${day}${manual ? " · manual" : ""}`;
    }
  }
  return key ?? `${j.type.split(".").pop()}-${j.id.slice(0, 8)}`;
}

/** Busy / idle / draining / offline: the four node states the mockup's node kit draws. */
export function nodeStatus(n: Pick<Node, "state" | "draining" | "active_tasks">): NodeStatus {
  if (n.state === "offline") return "offline";
  if (n.draining) return "draining";
  return n.active_tasks > 0 ? "busy" : "idle";
}

export type NodeKind = "server" | "pc" | "mac";

/**
 * The node type icon. Fin-Net has no node type, so it comes from a `kind` label
 * (--labels kind=pc), falling back to role=server; GAP documented in docs/cluster-data.md.
 */
export function nodeKind(n: Pick<Node, "labels">): NodeKind {
  const k = n.labels.kind?.toLowerCase();
  if (k === "pc" || k === "mac" || k === "server") return k;
  return "server";
}

export const NODE_KIND_LABEL: Record<NodeKind, string> = {
  server: "Server worker",
  pc: "PC worker",
  mac: "Mac worker",
};

export const NODE_STATUS_LABEL: Record<NodeStatus, string> = {
  busy: "Busy",
  idle: "Idle",
  draining: "Draining",
  offline: "Offline",
};

/** Tailwind classes per node status: the mockup's colours, mapped onto this app's tokens. */
// Written out in full: Tailwind only generates class names that appear literally.
export const NODE_TONE: Record<NodeStatus, { text: string; bg: string; stroke: string; fill: string; dot: string }> = {
  busy: { text: "text-primary", bg: "bg-primary", stroke: "stroke-primary", fill: "fill-primary/10", dot: "fill-primary" },
  idle: { text: "text-gain", bg: "bg-gain", stroke: "stroke-gain", fill: "fill-gain/10", dot: "fill-gain" },
  draining: { text: "text-amber-400", bg: "bg-amber-400", stroke: "stroke-amber-400", fill: "fill-amber-400/10", dot: "fill-amber-400" },
  offline: { text: "text-muted-foreground", bg: "bg-muted-foreground", stroke: "stroke-muted-foreground", fill: "fill-card", dot: "fill-card" },
};

export const JOB_STATE_LABEL: Record<JobState, string> = {
  awaiting_approval: "Needs approval",
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const TASK_STATE_LABEL: Record<TaskState, string> = {
  held: "Held",
  queued: "Queued",
  leased: "Leased",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

export type Tone = "primary" | "gain" | "loss" | "warn" | "muted";

export const STATE_TONE: Record<JobState | TaskState, Tone> = {
  awaiting_approval: "warn",
  held: "warn",
  queued: "muted",
  leased: "primary",
  running: "primary",
  succeeded: "gain",
  failed: "loss",
  cancelled: "muted",
};

export const TONE_TEXT: Record<Tone, string> = {
  primary: "text-primary",
  gain: "text-gain",
  loss: "text-loss",
  warn: "text-amber-400",
  muted: "text-muted-foreground",
};

/** Share of a job's tasks that are done (succeeded, failed or cancelled), 0–100. */
export function jobProgress(j: Pick<Job, "n_tasks" | "n_succeeded" | "n_failed" | "n_cancelled">): number {
  if (!j.n_tasks) return 0;
  return Math.round((100 * (j.n_succeeded + j.n_failed + j.n_cancelled)) / j.n_tasks);
}

/**
 * "72%" beside a running job, as in the mockup's queue. Only for multi-task jobs: a job's
 * progress counts finished tasks, so a one-task job would read 0% until it is done.
 */
export function runningPct(j: Pick<Job, "state" | "n_tasks" | "n_succeeded" | "n_failed" | "n_cancelled">): string | undefined {
  return j.state === "running" && j.n_tasks > 1 ? `${jobProgress(j)}%` : undefined;
}

/** "2 s ago", "4 min ago", "3 h ago", "6 d ago". */
export function ago(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** "23d", "5h", "40m": how long since `iso`, for uptime. */
export function span(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—";
  const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

/** A timestamp in the viewer's zone: "Dec 17, 16:15". */
export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** A duration between two timestamps: "38 s", "4 min", "1 h 5 min". */
export function duration(from: string | null, to: string | null, now: number = Date.now()): string {
  if (!from) return "—";
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1000));
  if (s < 90) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** A schedule's trigger in words: "15 16 * * 1-5 (America/New_York)" or "after portfolio-snapshot". */
export function scheduleTrigger(s: { cron: string | null; after: string | null; timezone: string }): string {
  if (s.after) return `after ${s.after}`;
  if (s.cron === "15 16 * * 1-5") return `Weekdays 16:15 · ${s.timezone}`;
  return `${s.cron} · ${s.timezone}`;
}
