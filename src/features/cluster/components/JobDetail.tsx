import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { EmptyState, LoadingState } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableWrap } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import { useClusterJob, useClusterResults } from "../hooks";
import { duration, jobLabel, jobProgress, runningPct, STATE_TONE, TASK_STATE_LABEL, TONE_TEXT, when } from "../format";
import { TASK_STATES, TERMINAL_JOB_STATES, type Job, type JobDetail as JobDetailT, type ResultsPage } from "../types";
import { StateText } from "./common";

function Field({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.68rem] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 truncate text-sm", mono && "font-mono text-xs")}>{children}</dd>
    </div>
  );
}

const Json = ({ value }: { value: unknown }) => (
  <pre className="max-h-64 overflow-auto rounded-md border border-border bg-background/60 p-3 font-mono text-[0.7rem] leading-relaxed scrollbar-thin">
    {JSON.stringify(value, null, 2)}
  </pre>
);

export function JobDetailView({
  job,
  results,
  resultsLoading,
  now,
  onTab,
  onCancel,
  onApprove,
}: {
  job: JobDetailT;
  results: ResultsPage | null | undefined;
  resultsLoading: boolean;
  now: number;
  onTab?: (tab: string) => void;
  onCancel?: (j: Job) => void;
  onApprove?: (j: Job) => void;
}) {
  const terminal = TERMINAL_JOB_STATES.includes(job.state);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StateText state={job.state} className="text-sm" suffix={runningPct(job)} />
        <span className="font-mono text-xs text-muted-foreground">{job.type}</span>
        <div className="ml-auto flex gap-2">
          {job.state === "awaiting_approval" && onApprove && (
            <Button size="sm" onClick={() => onApprove(job)}>
              Approve
            </Button>
          )}
          {!terminal && onCancel && (
            <Button size="sm" variant="outline" className="hover:border-loss/50 hover:text-loss" onClick={() => onCancel(job)}>
              Cancel job
            </Button>
          )}
        </div>
      </div>

      {job.state === "awaiting_approval" && (
        <p className="rounded-md border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
          Estimated {job.est_cpu_hours.toFixed(2)} CPU-hours, over the agent approval threshold. Its {job.n_tasks} tasks are
          held until someone approves it.
        </p>
      )}
      {job.error && (
        <p className="flex gap-2 rounded-md border border-loss/30 bg-loss/10 px-3 py-2 font-mono text-xs text-loss">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="break-words">{job.error}</span>
        </p>
      )}

      <div>
        <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
          <span>
            {job.n_succeeded} succeeded · {job.n_failed} failed · {job.n_cancelled} cancelled
          </span>
          <span className="tnum">
            {job.n_succeeded + job.n_failed + job.n_cancelled}/{job.n_tasks}
          </span>
        </div>
        <Progress value={jobProgress(job)} indicatorClassName={job.n_failed ? "bg-loss" : undefined} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {TASK_STATES.filter((s) => job.task_counts[s]).map((s) => (
            <span key={s} className={cn("rounded-md bg-secondary px-2 py-0.5 text-[0.7rem] font-medium", TONE_TEXT[STATE_TONE[s]])}>
              {TASK_STATE_LABEL[s]} {job.task_counts[s]}
            </span>
          ))}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Field label="Submitted by" mono>{job.submitted_by}</Field>
        <Field label="Approved by" mono>{job.approved_by ?? "—"}</Field>
        <Field label="Priority">{job.priority}</Field>
        <Field label="Resources">
          {job.cpu} CPU · {job.mem_gb} GB{job.gpu ? " · GPU" : ""}
        </Field>
        <Field label="Est. CPU-hours">{job.est_cpu_hours.toFixed(2)}</Field>
        <Field label="Max retries">{job.max_retries}</Field>
        <Field label="Created">{when(job.created_at)}</Field>
        <Field label="Started">{when(job.started_at)}</Field>
        <Field label={job.finished_at ? "Took" : "Running for"}>
          {job.started_at ? duration(job.started_at, job.finished_at, now) : "—"}
        </Field>
        <Field label="Deadline">{when(job.deadline)}</Field>
        <Field label="Idempotency key" mono>{job.idempotency_key ?? "—"}</Field>
        <Field label="Job id" mono>{job.id}</Field>
      </dl>

      <Tabs defaultValue="tasks" onValueChange={onTab}>
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="results">Results</TabsTrigger>
          <TabsTrigger value="params">Params</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks">
          <TableWrap maxHeight={300} className="rounded-md border border-border">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>#</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Node</TableHead>
                  <TableHead right>Attempt</TableHead>
                  <TableHead right>Progress</TableHead>
                  <TableHead className="hidden sm:table-cell">Error</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {job.tasks.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="tnum text-xs">{t.seq}</TableCell>
                    <TableCell>
                      <StateText state={t.state} />
                    </TableCell>
                    <TableCell className="font-mono text-xs">{t.node_id ?? "—"}</TableCell>
                    <TableCell right className="text-xs">
                      {t.attempt}
                      {t.failures ? <span className="text-loss"> ({t.failures}✕)</span> : null}
                    </TableCell>
                    <TableCell right className="text-xs">
                      {t.progress == null ? "—" : `${Math.round(t.progress)}%`}
                    </TableCell>
                    <TableCell className="hidden max-w-[14rem] truncate font-mono text-[0.7rem] text-loss sm:table-cell" title={t.error ?? undefined}>
                      {t.error ?? ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          {job.next_after_seq != null && (
            <p className="mt-2 text-xs text-muted-foreground">Showing the first {job.tasks.length} of {job.n_tasks} tasks.</p>
          )}
        </TabsContent>
        <TabsContent value="results" className="space-y-2">
          {resultsLoading && !results ? (
            <LoadingState label="Loading results…" />
          ) : !results || results.results.every((r) => !r.result && !r.error) ? (
            <EmptyState title="No results yet" hint="Results appear here as tasks finish." />
          ) : (
            <div className="max-h-80 space-y-2 overflow-auto scrollbar-thin">
              {results.results
                .filter((r) => r.result || r.error)
                .map((r) => (
                  <div key={r.task_id} className="space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="tnum font-medium">Task {r.seq}</span>
                      <StateText state={r.state} />
                      <span className="font-mono text-muted-foreground">{r.node_id}</span>
                      <span className="ml-auto text-muted-foreground">{when(r.finished_at)}</span>
                    </div>
                    {r.error && <p className="font-mono text-[0.7rem] text-loss">{r.error}</p>}
                    {r.result && <Json value={r.result} />}
                    {r.artifacts.length > 0 && (
                      <p className="font-mono text-[0.7rem] text-muted-foreground">{r.artifacts.join(", ")}</p>
                    )}
                  </div>
                ))}
              {results.next_after_seq != null && (
                <p className="text-xs text-muted-foreground">First page of results shown.</p>
              )}
            </div>
          )}
        </TabsContent>
        <TabsContent value="params">
          <Json value={job.params} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** The job detail, in a dialog that is full-width on a phone. */
export function JobDetailDialog({
  jobId,
  now,
  onClose,
  onCancel,
  onApprove,
}: {
  jobId: string | null;
  now: number;
  onClose: () => void;
  onCancel: (j: Job) => void;
  onApprove: (j: Job) => void;
}) {
  const [tab, setTab] = useState("tasks");
  const job = useClusterJob(jobId);
  const results = useClusterResults(jobId, tab === "results");
  return (
    <Dialog open={!!jobId} onOpenChange={(o) => !o && (setTab("tasks"), onClose())}>
      <DialogContent className="max-h-[92vh] w-[calc(100%-1rem)] max-w-3xl overflow-y-auto scrollbar-thin p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 font-mono text-base">{job.data ? jobLabel(job.data) : "Job"}</DialogTitle>
          <DialogDescription>Job detail: its tasks, results and parameters.</DialogDescription>
        </DialogHeader>
        {job.isLoading ? (
          <LoadingState label="Loading job…" />
        ) : job.isError ? (
          <EmptyState title="Could not load this job" hint={String(job.error)} />
        ) : !job.data ? (
          <EmptyState title="No such job" hint="It may have been removed." />
        ) : (
          <JobDetailView
            job={job.data}
            results={results.data}
            resultsLoading={results.isLoading}
            now={now}
            onTab={setTab}
            onCancel={onCancel}
            onApprove={onApprove}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
