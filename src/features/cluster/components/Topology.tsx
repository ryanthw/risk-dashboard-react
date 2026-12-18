import { useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { NODE_KIND_LABEL, NODE_STATUS_LABEL, NODE_TONE, nodeKind, nodeStatus, span, type NodeKind } from "../format";
import type { ActiveTask, ClusterSummary, Node, NodeStatus } from "../types";
import { NodeCard } from "./NodeCard";

export interface Point {
  x: number;
  y: number;
}

/**
 * The mockup's radial layout: workers sit evenly on one ring around the coordinator,
 * θᵢ = start + i·360°/n. Start at −90° (top), or −135° for four nodes so the corners stay
 * clear for labels. Past eight nodes a second, wider ring takes the rest.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function radialLayout(n: number): { width: number; height: number; center: Point; points: Point[] } {
  const two = n > 8;
  const width = 760;
  const height = two ? 600 : 480;
  const center = { x: 380, y: two ? 300 : 230 };
  const ring = (count: number, rx: number, ry: number, offset = 0) => {
    const start = count === 4 ? -135 : -90;
    return Array.from({ length: count }, (_, i) => {
      const a = ((start + offset + (i * 360) / count) * Math.PI) / 180;
      return { x: Math.round(center.x + rx * Math.cos(a)), y: Math.round(center.y + ry * Math.sin(a)) };
    });
  };
  const points = two
    ? [...ring(8, 230, 150), ...ring(n - 8, 330, 235, 180 / (n - 8))]
    : ring(n, 265, 165);
  return { width, height, center, points };
}

const HEX = (c: Point) =>
  [
    [0, -46],
    [40, -23],
    [40, 23],
    [0, 46],
    [-40, 23],
    [-40, -23],
  ]
    .map(([dx, dy]) => `${c.x + dx},${c.y + dy}`)
    .join(" ");

/** Node-kit icons, drawn around the hexagon's centre. */
function KindIcon({ kind, c, muted }: { kind: NodeKind; c: Point; muted: boolean }) {
  const cls = cn("fill-none stroke-[1.75]", muted ? "stroke-muted-foreground" : "stroke-foreground");
  const { x, y } = c;
  if (kind === "pc")
    return (
      <g className={cls} strokeLinecap="round" strokeLinejoin="round">
        <rect x={x - 14} y={y - 12} width={28} height={18} rx={2} />
        <path d={`M${x - 6} ${y + 12}h12M${x} ${y + 6}v6`} />
      </g>
    );
  if (kind === "mac")
    return (
      <g className={cls} strokeLinecap="round" strokeLinejoin="round">
        <rect x={x - 12} y={y - 10} width={24} height={15} rx={2} />
        <path d={`M${x - 17} ${y + 9}h34`} />
      </g>
    );
  return (
    <g className={cls} strokeLinecap="round" strokeLinejoin="round">
      <rect x={x - 13} y={y - 14} width={26} height={11} rx={2} />
      <rect x={x - 13} y={y + 1} width={26} height={11} rx={2} />
    </g>
  );
}

function Link({ from, to, status }: { from: Point; to: Point; status: NodeStatus }) {
  const p = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  switch (status) {
    case "busy":
      return (
        <>
          <line {...p} className="stroke-primary" strokeOpacity={0.25} strokeWidth={2} />
          <line {...p} className="cl-flow stroke-primary" strokeWidth={2} />
        </>
      );
    case "idle":
      return <line {...p} className="stroke-gain" strokeOpacity={0.45} strokeWidth={2} />;
    case "draining":
      return <line {...p} className="stroke-amber-400" strokeOpacity={0.7} strokeWidth={2} strokeDasharray="6 6" />;
    case "offline":
      return <line {...p} className="stroke-border" strokeWidth={2} strokeDasharray="2 7" strokeLinecap="round" />;
  }
}

function nodeLine(n: Node, now: number): string {
  const s = nodeStatus(n);
  const tasks = `${n.active_tasks} task${n.active_tasks === 1 ? "" : "s"}`;
  if (s === "offline") return `Offline · ${span(n.last_seen, now)}`;
  if (s === "idle") return "Idle";
  return `${NODE_STATUS_LABEL[s]} · ${tasks}`;
}

export function Legend() {
  const items: { s: NodeStatus; label: string }[] = [
    { s: "busy", label: "Busy" },
    { s: "idle", label: "Idle" },
    { s: "draining", label: "Draining" },
    { s: "offline", label: "Offline" },
  ];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map(({ s, label }) => (
        <span key={s} className="flex items-center gap-1.5">
          {s === "offline" ? (
            <span className="h-2 w-2 rounded-full border-[1.5px] border-muted-foreground" />
          ) : (
            <span className={cn("h-2 w-2 rounded-full", NODE_TONE[s].bg)} />
          )}
          {label}
        </span>
      ))}
    </div>
  );
}

export function Topology({
  nodes,
  tasks,
  summary,
  now,
  onDrain,
  onResume,
  onOpen,
  onOpenJob,
}: {
  nodes: Node[];
  tasks: ActiveTask[];
  summary: ClusterSummary | undefined;
  now: number;
  onDrain: (n: Node) => void;
  onResume: (n: Node) => void;
  onOpen: (n: Node) => void;
  onOpenJob: (jobId: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const { width, height, center, points } = radialLayout(nodes.length);
  const activeId = pinned ?? hovered;
  const activeIdx = nodes.findIndex((n) => n.id === activeId);
  const active = activeIdx >= 0 ? nodes[activeIdx] : null;

  const coordStale =
    !summary?.coordinator.last_sync_at || now - Date.parse(summary.coordinator.last_sync_at) > 60_000;

  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setPinned((p) => (p === id ? null : id));
    } else if (e.key === "Escape") {
      setPinned(null);
      setHovered(null);
    }
  };

  return (
    <div
      className="relative mx-auto w-full max-w-[760px]"
      onMouseLeave={() => setHovered(null)}
      onKeyDown={(e) => e.key === "Escape" && (setPinned(null), setHovered(null))}
    >
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="group" aria-label="Cluster topology">
        <style>{`
          .cl-flow{stroke-dasharray:4 10;animation:cl-flow 1.4s linear infinite}
          @keyframes cl-flow{to{stroke-dashoffset:-28}}
          .cl-pulse{transform-box:fill-box;transform-origin:center;animation:cl-pulse 2s ease-out infinite}
          @keyframes cl-pulse{from{transform:scale(1);opacity:.6}to{transform:scale(2.4);opacity:0}}
          @media (prefers-reduced-motion: reduce){.cl-flow,.cl-pulse{animation:none}}
        `}</style>

        {nodes.map((n, i) => (
          <Link key={n.id} from={center} to={points[i]} status={nodeStatus(n)} />
        ))}

        {nodes.map((n, i) => {
          const c = points[i];
          const s = nodeStatus(n);
          const tone = NODE_TONE[s];
          const kind = nodeKind(n);
          const dot = { x: c.x + 32, y: c.y - 34 };
          return (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={`${n.id}, ${NODE_KIND_LABEL[kind]}, ${nodeLine(n, now)}`}
              aria-expanded={activeId === n.id}
              className="cursor-pointer outline-none [&:focus-visible>polygon]:stroke-ring [&:focus-visible>polygon]:[stroke-width:3]"
              onMouseEnter={() => setHovered(n.id)}
              onFocus={() => setHovered(n.id)}
              onClick={() => setPinned((p) => (p === n.id ? null : n.id))}
              onKeyDown={(e) => onKey(e, n.id)}
            >
              {/* An opaque base, so links stop at the node's edge as in the mockup. */}
              <polygon points={HEX(c)} className="fill-card" />
              <polygon
                points={HEX(c)}
                className={cn(tone.stroke, s === "offline" ? "fill-card" : tone.fill)}
                strokeWidth={2}
                strokeDasharray={s === "offline" ? "4 4" : undefined}
              />
              <KindIcon kind={kind} c={c} muted={s === "offline"} />
              {s === "busy" && <circle className={cn("cl-pulse", tone.dot)} cx={dot.x} cy={dot.y} r={7} />}
              {s === "offline" ? (
                <circle cx={dot.x} cy={dot.y} r={6} className="fill-card stroke-muted-foreground" strokeWidth={2} />
              ) : (
                <circle cx={dot.x} cy={dot.y} r={7} className={cn(tone.dot, "stroke-card")} strokeWidth={3} />
              )}
              <text x={c.x} y={c.y + 68} textAnchor="middle" className={cn("text-[13px] font-semibold", s === "offline" ? "fill-muted-foreground" : "fill-foreground")}>
                {n.id}
              </text>
              <text x={c.x} y={c.y + 85} textAnchor="middle" className="fill-muted-foreground text-[13px]">
                {nodeLine(n, now)}
              </text>
            </g>
          );
        })}

        {/* The coordinator: the always-on hub, with the glow ring. */}
        <g>
          <rect x={center.x - 74} y={center.y - 58} width={148} height={116} rx={12} className="fill-popover stroke-primary" strokeWidth={1.5} style={{ filter: "drop-shadow(0 6px 14px hsl(var(--primary) / 0.35))" }} />
          <g className="fill-none stroke-primary" strokeWidth={1.75} strokeLinecap="round">
            <rect x={center.x - 11} y={center.y - 40} width={22} height={8.5} rx={2} />
            <rect x={center.x - 11} y={center.y - 27} width={22} height={8.5} rx={2} />
          </g>
          <text x={center.x} y={center.y + 2} textAnchor="middle" className="fill-foreground text-[14px] font-semibold">
            Coordinator
          </text>
          <text x={center.x} y={center.y + 20} textAnchor="middle" className="fill-muted-foreground font-mono text-[12px]">
            {summary ? `${summary.nodes_online}/${summary.nodes_total} workers` : "—"}
          </text>
          <text x={center.x} y={center.y + 38} textAnchor="middle" className={cn("text-[12px]", coordStale ? "fill-amber-400" : "fill-gain")}>
            {coordStale ? "● No recent sync" : `● Online · ${span(summary?.coordinator.started_at, now)}`}
          </text>
        </g>
      </svg>

      {active && (
        // Two layers: the fade-in animation sets `transform`, which would override the
        // offset that places the card beside its node.
        <div
          role="status"
          className="pointer-events-auto absolute z-10"
          style={{
            left: `${(points[activeIdx].x / width) * 100}%`,
            top: `${(points[activeIdx].y / height) * 100}%`,
            transform: `translate(${points[activeIdx].x < center.x ? "56px" : "calc(-100% - 56px)"}, ${points[activeIdx].y > center.y ? "-80%" : "-12%"})`,
          }}
        >
          <div key={active.id} className="animate-fade-in">
            <NodeCard
              node={active}
              tasks={tasks.filter((t) => t.node_id === active.id)}
              now={now}
              onDrain={onDrain}
              onResume={onResume}
              onOpen={onOpen}
              onOpenJob={onOpenJob}
            />
          </div>
        </div>
      )}
    </div>
  );
}
