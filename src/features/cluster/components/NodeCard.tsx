import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ago, jobLabel, NODE_KIND_LABEL, NODE_TONE, nodeKind, nodeStatus } from "../format";
import type { ActiveTask, Node } from "../types";
import { Meter, StatusPill } from "./common";

/** One line describing what a task is doing: its job, plus the params that tell tasks apart. */
function taskWhat(t: ActiveTask): string {
  const job = jobLabel({ idempotency_key: t.job_key, type: t.job_type, id: t.job_id });
  const p = t.params;
  const bits: string[] = [];
  if (typeof p.i === "number") bits.push(`#${p.i}`);
  if (typeof p.size === "number") bits.push(`size ${p.size}`);
  if (typeof p.seconds === "number" && t.job_type === "system.sleep") bits.push(`${p.seconds}s`);
  return bits.length ? `${job} · ${bits.join(" · ")}` : job;
}

/**
 * The mockup's hover card. Tailnet name and IP are left out on purpose: Fin-Net does not
 * store them, and a public page should not show them. CPU % is replaced by slots in use
 * (real), memory % by memory reserved by running tasks (real); load is a planned column.
 */
export function NodeCard({
  node,
  tasks,
  now,
  onDrain,
  onResume,
  onOpen,
  onOpenJob,
  maxTasks = 3,
  className,
}: {
  node: Node;
  tasks: ActiveTask[];
  now: number;
  onDrain?: (n: Node) => void;
  onResume?: (n: Node) => void;
  onOpen?: (n: Node) => void;
  onOpenJob?: (jobId: string) => void;
  maxTasks?: number;
  className?: string;
}) {
  const status = nodeStatus(node);
  const tone = NODE_TONE[status];
  const kind = nodeKind(node);

  if (status === "offline") {
    return (
      <div className={cn("flex w-full flex-col gap-1.5 rounded-xl border border-border bg-popover p-4 shadow-lg sm:w-[18rem]", className)}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-muted-foreground">{node.id}</span>
          <StatusPill status={status} />
        </div>
        <p className="text-xs text-muted-foreground">
          Last heartbeat {ago(node.last_seen, now)}. Its leases ran out, so any tasks it held went back to the queue.
        </p>
        {node.draining && <p className="text-xs text-amber-400">Marked draining: stays drained when it reconnects.</p>}
        <div className="flex gap-2 pt-1">
          {onOpen && (
            <Button variant="outline" size="sm" className="flex-1" onClick={() => onOpen(node)}>
              Open node
            </Button>
          )}
        </div>
      </div>
    );
  }

  const slotPct = node.slots ? (100 * node.active_tasks) / node.slots : 0;
  const memPct = node.mem_gb ? (100 * node.mem_reserved_gb) / node.mem_gb : 0;
  const shown = tasks.slice(0, maxTasks);
  const heading = node.draining
    ? `Finishing · ${tasks.length} task${tasks.length === 1 ? "" : "s"}, no new assignments`
    : `Running tasks · ${tasks.length}${tasks.length > shown.length ? ` (${shown.length} shown)` : ""}`;

  return (
    <div className={cn("flex w-full flex-col gap-3 rounded-xl border border-border bg-popover p-4 shadow-lg sm:w-[18rem]", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.95rem] font-semibold">{node.id}</span>
        <StatusPill status={status} />
      </div>

      <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Type</dt>
        <dd>
          {NODE_KIND_LABEL[kind]}
          {node.labels.gpu === "true" && " · GPU"}
        </dd>
        <dt className="text-muted-foreground">Labels</dt>
        <dd className="break-all font-mono text-[0.7rem]">
          {Object.entries(node.labels).map(([k, v]) => `${k}=${v}`).join(", ") || "—"}
        </dd>
        <dt className="text-muted-foreground">Heartbeat</dt>
        <dd>{ago(node.last_seen, now)}</dd>
        {node.draining && node.drain_reason && (
          <>
            <dt className="text-muted-foreground">Drain</dt>
            <dd className="text-amber-400">{node.drain_reason}</dd>
          </>
        )}
      </dl>

      <div className="flex flex-col gap-2">
        <Meter label={`Slots · ${node.slots}`} value={`${node.active_tasks} used`} pct={slotPct} barClass={tone.bg} />
        <Meter
          label={`Memory · ${node.mem_gb ?? "?"} GB`}
          value={`${node.mem_reserved_gb} GB reserved`}
          pct={memPct}
          barClass="bg-muted-foreground"
        />
        {node.load_1m != null && (
          <p className="text-[0.7rem] text-muted-foreground" title="Planned: Fin-Net's heartbeat carries load, but the coordinator does not store it yet.">
            Load (1 min) <span className="tnum text-foreground">{node.load_1m.toFixed(2)}</span>
            <span className="ml-1 opacity-70">· planned</span>
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-border pt-2.5">
        <span className="text-[0.68rem] font-medium uppercase tracking-wider text-muted-foreground">{heading}</span>
        {shown.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onOpenJob?.(t.job_id)}
            className="flex flex-col gap-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex justify-between gap-2 text-xs">
              <span className="font-mono">t-{t.id.slice(0, 6)}</span>
              <span className="tnum text-muted-foreground">
                {t.state === "leased" ? "leased" : `${Math.round(t.progress ?? 0)}%`}
              </span>
            </span>
            <span className="truncate text-xs text-muted-foreground">{taskWhat(t)}</span>
            <span className="h-[3px] rounded-full bg-secondary">
              <span className={cn("block h-[3px] rounded-full", tone.bg)} style={{ width: `${t.progress ?? 0}%` }} />
            </span>
          </button>
        ))}
        {tasks.length === 0 && (
          <span className="text-xs text-muted-foreground">
            {node.draining ? "Drained: nothing running, nothing new assigned." : "Idle and ready for work."}
          </span>
        )}
      </div>

      {(onDrain || onResume || onOpen) && (
        <div className="flex gap-2">
          {node.draining
            ? onResume && (
                <Button variant="outline" size="sm" className="flex-1" onClick={() => onResume(node)}>
                  Resume
                </Button>
              )
            : onDrain && (
                <Button variant="outline" size="sm" className="flex-1" onClick={() => onDrain(node)}>
                  Drain
                </Button>
              )}
          {onOpen && (
            <Button variant="outline" size="sm" className="flex-1" onClick={() => onOpen(node)}>
              Open node
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
