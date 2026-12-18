import { useEffect, useState, type ReactNode } from "react";
import { FlaskConical, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import {
  JOB_STATE_LABEL,
  NODE_STATUS_LABEL,
  NODE_TONE,
  STATE_TONE,
  TASK_STATE_LABEL,
  TONE_TEXT,
} from "../format";
import type { JobState, NodeStatus, TaskState } from "../types";

/** Re-renders every `ms` so relative times ("2 s ago") stay current. */
// eslint-disable-next-line react-refresh/only-export-components
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** A job or task state as coloured text, as in the mockup's job queue ("Running 72%"). */
export function StateText({
  state,
  suffix,
  className,
}: {
  state: JobState | TaskState;
  suffix?: ReactNode;
  className?: string;
}) {
  const label =
    (JOB_STATE_LABEL as Record<string, string>)[state] ?? TASK_STATE_LABEL[state as TaskState];
  return (
    <span className={cn("whitespace-nowrap text-xs font-medium", TONE_TEXT[STATE_TONE[state]], className)}>
      {label}
      {suffix != null && <> {suffix}</>}
    </span>
  );
}

/** The node kit's status dot: filled for busy/idle/draining, a ring for offline. */
export function StatusDot({ status, className }: { status: NodeStatus; className?: string }) {
  return status === "offline" ? (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full border-[1.5px] border-muted-foreground", className)}
      aria-hidden
    />
  ) : (
    <span className={cn("inline-block h-2 w-2 shrink-0 rounded-full", NODE_TONE[status].bg, className)} aria-hidden />
  );
}

/** "● Busy" pill, as on the mockup's hover card. */
export function StatusPill({ status }: { status: NodeStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
      <StatusDot status={status} />
      {NODE_STATUS_LABEL[status]}
    </span>
  );
}

export function DemoBadge() {
  return (
    <Badge
      variant="outline"
      className="gap-1 border-amber-400/40 bg-amber-400/10 text-amber-300"
      title="Seeded, simulated data. No real nodes, jobs or portfolios. Actions change only this browser's copy and are gone on reload."
    >
      <FlaskConical className="h-3 w-3" aria-hidden />
      Demo data
    </Badge>
  );
}

/** A thin labelled bar (the hover card's CPU / memory rows). */
export function Meter({
  label,
  value,
  pct,
  barClass,
}: {
  label: ReactNode;
  value: ReactNode;
  pct: number;
  barClass: string;
}) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="text-xs">
      <div className="flex justify-between text-muted-foreground">
        <span>{label}</span>
        <span className="tnum text-foreground">{value}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-secondary" role="presentation">
        <div className={cn("h-1.5 rounded-full transition-[width] duration-base ease-out", barClass)} style={{ width: `${w}%` }} />
      </div>
    </div>
  );
}

export interface ConfirmSpec {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  variant?: ButtonProps["variant"];
  onConfirm: () => Promise<unknown> | void;
}

/** One confirmation dialog for every cluster action. */
export function ConfirmDialog({
  spec,
  onClose,
}: {
  spec: ConfirmSpec | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!spec} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
        {spec && (
          <>
            <DialogHeader>
              <DialogTitle>{spec.title}</DialogTitle>
              <DialogDescription asChild>
                <div>{spec.description}</div>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Keep as is
              </Button>
              <Button
                variant={spec.variant ?? "default"}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await spec.onConfirm();
                  } finally {
                    setBusy(false);
                    onClose();
                  }
                }}
              >
                {busy && <Loader2 className="animate-spin" />}
                {spec.confirmLabel}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Panel chrome matching the mockup's sections: card, uppercase title, optional action. */
export function Panel({
  title,
  action,
  children,
  className,
  id,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn("min-w-0 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5", className)}>
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
