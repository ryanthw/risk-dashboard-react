import { CornerDownRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { ago, scheduleTrigger, when } from "../format";
import type { Schedule, ScheduleRun } from "../types";
import { StateText } from "./common";

function RunRow({ run, now, onOpenJob }: { run: ScheduleRun; now: number; onOpenJob: (id: string) => void }) {
  const body = (
    <>
      <span className="tnum text-xs">{when(run.fire_at)}</span>
      {run.manual && (
        <Badge variant="muted" className="px-1.5 py-0 text-[0.65rem]">
          manual
        </Badge>
      )}
      <span className="ml-auto text-right">
        {run.job_id && run.state ? (
          <StateText state={run.state} />
        ) : (
          <span className="text-xs text-amber-400">Missed</span>
        )}
      </span>
    </>
  );
  return (
    <li>
      {run.job_id ? (
        <button
          type="button"
          onClick={() => onOpenJob(run.job_id!)}
          className="flex w-full items-center gap-2 rounded px-1 py-1.5 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={run.error ?? (run.finished_at ? `finished ${ago(run.finished_at, now)}` : undefined)}
        >
          {body}
        </button>
      ) : (
        <div className="flex w-full items-center gap-2 px-1 py-1.5">{body}</div>
      )}
      {run.note && <p className="px-1 pb-1 text-[0.7rem] leading-snug text-muted-foreground">{run.note}</p>}
      {run.error && <p className="truncate px-1 pb-1 font-mono text-[0.68rem] text-loss" title={run.error}>{run.error}</p>}
    </li>
  );
}

/** Schedules and their recent runs; an `after` schedule is drawn under the one it follows. */
export function Schedules({
  schedules,
  now,
  onRun,
  onOpenJob,
}: {
  schedules: Schedule[];
  now: number;
  onRun: (s: Schedule) => void;
  onOpenJob: (id: string) => void;
}) {
  if (schedules.length === 0)
    return <EmptyState title="No schedules" hint="The coordinator has no schedules file loaded." />;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {schedules.map((s) => (
        <div key={s.name} className={cn("flex min-w-0 flex-col rounded-lg border border-border bg-background/40 p-3", !s.enabled && "opacity-60")}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate font-mono text-sm font-medium">
                {s.after && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                {s.name}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{scheduleTrigger(s)}</p>
              <p className="truncate font-mono text-[0.7rem] text-muted-foreground">{s.job_type}</p>
            </div>
            <Button variant="outline" size="sm" disabled={!s.enabled} onClick={() => onRun(s)} aria-label={`Run ${s.name} now`}>
              <Play /> Run now
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {s.next_fire ? (
              <>
                Next <span className="text-foreground">{when(s.next_fire)}</span>
              </>
            ) : s.after ? (
              <>Fires when {s.after} finishes, however it ended</>
            ) : (
              "Disabled"
            )}
          </p>
          <ul className="mt-2 divide-y divide-border/50 border-t border-border/60 pt-1">
            {s.runs.map((r) => (
              <RunRow key={`${r.fire_at}-${r.created_at}`} run={r} now={now} onOpenJob={onOpenJob} />
            ))}
            {s.runs.length === 0 && <li className="py-2 text-xs text-muted-foreground">No runs yet.</li>}
          </ul>
        </div>
      ))}
    </div>
  );
}
