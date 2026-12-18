import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, TableSkeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableWrap } from "@/components/ui/table";
import { ago, duration, JOB_STATE_LABEL, jobLabel, runningPct } from "../format";
import { JOB_STATES, type Job, type JobFilter, type JobState } from "../types";
import { StateText } from "./common";

const ALL = "__all";

export function JobFilters({
  filter,
  types,
  onChange,
}: {
  filter: JobFilter;
  types: string[];
  onChange: (f: JobFilter) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={filter.state ?? ALL} onValueChange={(v) => onChange({ ...filter, state: v === ALL ? undefined : (v as JobState) })}>
        <SelectTrigger className="h-8 w-[10.5rem] text-xs" aria-label="Filter by state">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All states</SelectItem>
          {JOB_STATES.map((s) => (
            <SelectItem key={s} value={s}>
              {JOB_STATE_LABEL[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={filter.type ?? ALL} onValueChange={(v) => onChange({ ...filter, type: v === ALL ? undefined : v })}>
        <SelectTrigger className="h-8 w-[13rem] text-xs" aria-label="Filter by job type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All types</SelectItem>
          {types.map((t) => (
            <SelectItem key={t} value={t} className="font-mono text-xs">
              {t}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function JobsTable({
  jobs,
  loading,
  now,
  page,
  hasOlder,
  onOlder,
  onNewer,
  onOpenJob,
}: {
  jobs: Job[] | undefined;
  loading: boolean;
  now: number;
  page: number;
  hasOlder: boolean;
  onOlder: () => void;
  onNewer: () => void;
  onOpenJob: (id: string) => void;
}) {
  if (loading && !jobs) return <TableSkeleton rows={6} />;
  if (!jobs || jobs.length === 0)
    return <EmptyState title="No jobs match" hint="Try another state or type, or clear the filters." />;

  return (
    <div className="space-y-3">
      <TableWrap className="-mx-4 sm:mx-0">
        <Table>
          <TableHeader>
            <tr>
              <TableHead>Job</TableHead>
              <TableHead className="hidden md:table-cell">Type</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="hidden sm:table-cell" right>
                Tasks
              </TableHead>
              <TableHead className="hidden 2xl:table-cell">Submitted by</TableHead>
              <TableHead right>Created</TableHead>
              <TableHead className="hidden md:table-cell" right>
                Took
              </TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {jobs.map((j) => (
              <TableRow
                key={j.id}
                className="cursor-pointer"
                tabIndex={0}
                onClick={() => onOpenJob(j.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpenJob(j.id))}
              >
                <TableCell className="max-w-[11rem] sm:max-w-[16rem]">
                  <span className="block truncate font-mono text-xs font-medium">{jobLabel(j)}</span>
                  <span className="block font-mono text-[0.7rem] text-muted-foreground md:hidden">{j.type}</span>
                </TableCell>
                <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{j.type}</TableCell>
                <TableCell>
                  <StateText state={j.state} suffix={runningPct(j)} />
                </TableCell>
                <TableCell right className="hidden text-xs sm:table-cell">
                  {j.n_succeeded + j.n_failed + j.n_cancelled}/{j.n_tasks}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap font-mono text-xs text-muted-foreground 2xl:table-cell">{j.submitted_by}</TableCell>
                <TableCell right className="whitespace-nowrap text-xs text-muted-foreground">
                  {ago(j.created_at, now)}
                </TableCell>
                <TableCell right className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">
                  {j.started_at ? duration(j.started_at, j.finished_at, now) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableWrap>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Page {page + 1}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onNewer} disabled={page === 0}>
            <ChevronLeft /> Newer
          </Button>
          <Button variant="outline" size="sm" onClick={onOlder} disabled={!hasOlder}>
            Older <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
