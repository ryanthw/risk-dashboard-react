import { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { useAuth } from "@/store/auth";
import { selectClusterSource } from "@/features/cluster/select";
import {
  ClusterSourceProvider,
  useClusterAction,
  useClusterActiveTasks,
  useClusterJobs,
  useClusterLive,
  useClusterNodes,
  useClusterSchedules,
  useClusterSource,
  useClusterSummary,
} from "@/features/cluster/hooks";
import { ago, jobLabel, nodeStatus } from "@/features/cluster/format";
import { REGISTERED_JOB_TYPES, type Job, type JobFilter, type Node, type Schedule } from "@/features/cluster/types";
import { ConfirmDialog, type ConfirmSpec, DemoBadge, Panel, useNow } from "@/features/cluster/components/common";
import { Legend, Topology } from "@/features/cluster/components/Topology";
import { NodeCard } from "@/features/cluster/components/NodeCard";
import { ClusterKpis, JobQueue, NodeList } from "@/features/cluster/components/Panels";
import { JobFilters, JobsTable } from "@/features/cluster/components/JobsTable";
import { JobDetailDialog } from "@/features/cluster/components/JobDetail";
import { Schedules } from "@/features/cluster/components/Schedules";
import { EventFeed } from "@/features/cluster/components/EventFeed";

export default function Cluster() {
  const { user } = useAuth();
  // The one place the page's data source is chosen (see features/cluster/select.ts).
  const source = useMemo(() => selectClusterSource({ user }), [user]);
  return (
    <ClusterSourceProvider source={source}>
      <ClusterPage />
    </ClusterSourceProvider>
  );
}

const PAGE = 15;

function ClusterPage() {
  const source = useClusterSource();
  const qc = useQueryClient();
  const now = useNow();
  const { events } = useClusterLive();
  const summary = useClusterSummary();
  const nodes = useClusterNodes();
  const activeTasks = useClusterActiveTasks();
  const schedules = useClusterSchedules();
  const action = useClusterAction();

  // The queue column: live work first, then the latest finished.
  const running = useClusterJobs({ state: "running" }, null, 6);
  const approval = useClusterJobs({ state: "awaiting_approval" }, null, 6);
  const queued = useClusterJobs({ state: "queued" }, null, 6);
  const latest = useClusterJobs({}, null, 6);
  const queueJobs = useMemo(() => {
    const all = [running, approval, queued, latest].flatMap((q) => q.data?.jobs ?? []);
    return [...new Map(all.map((j) => [j.id, j])).values()];
  }, [running.data, approval.data, queued.data, latest.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // History: filters plus keyset paging (a stack of `before` cursors).
  const [filter, setFilter] = useState<JobFilter>({});
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const history = useClusterJobs(filter, cursors[cursors.length - 1], PAGE);

  const [jobId, setJobId] = useState<string | null>(null);
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [drainPicker, setDrainPicker] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);

  const openNode = nodes.data?.find((n) => n.id === nodeId) ?? null;

  const askDrain = (n: Node) =>
    setConfirm({
      title: `Drain ${n.id}?`,
      description: (
        <>
          The coordinator stops assigning work to <b>{n.id}</b>. Tasks that can checkpoint save and go back to the queue;
          short ones finish. It stays drained, across reconnects, until resumed.
        </>
      ),
      confirmLabel: "Drain node",
      variant: "destructive",
      onConfirm: () => action.mutateAsync({ kind: "drain_node", node_id: n.id }),
    });
  const askResume = (n: Node) =>
    setConfirm({
      title: `Resume ${n.id}?`,
      description: <>The coordinator starts assigning work to {n.id} again.</>,
      confirmLabel: "Resume node",
      onConfirm: () => action.mutateAsync({ kind: "resume_node", node_id: n.id }),
    });
  const askCancel = (j: Job) =>
    setConfirm({
      title: `Cancel ${jobLabel(j)}?`,
      description: (
        <>
          Every unfinished task is cancelled and running ones are stopped. Finished tasks keep their results. This cannot be
          undone.
        </>
      ),
      confirmLabel: "Cancel job",
      variant: "destructive",
      onConfirm: () => action.mutateAsync({ kind: "cancel_job", job_id: j.id }),
    });
  const askApprove = (j: Job) =>
    setConfirm({
      title: `Approve ${jobLabel(j)}?`,
      description: (
        <>
          Submitted by <span className="font-mono">{j.submitted_by}</span>, estimated {j.est_cpu_hours.toFixed(2)} CPU-hours over{" "}
          {j.n_tasks} tasks. Approving releases them to the queue.
        </>
      ),
      confirmLabel: "Approve",
      onConfirm: () => action.mutateAsync({ kind: "approve_job", job_id: j.id }),
    });
  const askRun = (s: Schedule) =>
    setConfirm({
      title: `Run ${s.name} now?`,
      description: (
        <>
          Submits one <span className="font-mono">{s.job_type}</span> job now, as a manual run.
          {!s.after && " Schedules that follow it will run after it too."}
        </>
      ),
      confirmLabel: "Run now",
      onConfirm: () => action.mutateAsync({ kind: "run_schedule", name: s.name }),
    });

  const retry = () => qc.invalidateQueries({ queryKey: ["cluster"] });
  const failed = summary.isError || nodes.isError;
  const lastSync = summary.data?.coordinator.last_sync_at;

  return (
    <div className="mx-auto max-w-7xl space-y-4 sm:space-y-6">
      {/* Header row: the mockup's "Cluster · Fin-Net · heartbeat" line and its actions. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>Fin-Net</Badge>
          {source.kind === "demo" && <DemoBadge />}
          <span className="text-xs text-muted-foreground sm:text-sm">
            {lastSync ? `Coordinator heartbeat ${ago(lastSync, now)}` : "Waiting for the coordinator…"}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={() => setDrainPicker(true)} disabled={!nodes.data}>
          Drain a node
        </Button>
      </div>

      {source.kind === "demo" && (
        <p className="rounded-md border border-border bg-card/50 px-3 py-2 text-xs text-muted-foreground">
          This is a simulated cluster with invented nodes and jobs. Buttons work, but only on this browser's copy: nothing
          is sent anywhere, and a reload starts it over.
        </p>
      )}

      {failed ? (
        <EmptyState icon={<AlertTriangle className="h-8 w-8" />} title="Could not load the cluster" hint={String(summary.error ?? nodes.error)}>
          <Button variant="outline" size="sm" onClick={retry}>
            <RefreshCw /> Try again
          </Button>
        </EmptyState>
      ) : (
        <>
          {summary.data ? (
            <ClusterKpis summary={summary.data} />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-[5.75rem]" />
              ))}
            </div>
          )}

          <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
            <Panel title="Cluster topology" action={<Legend />} className="lg:col-span-2">
              <p className="-mt-2 mb-2 text-xs text-muted-foreground">
                <span className="hidden sm:inline">
                  {nodes.data?.length ?? 0} workers around the coordinator. Hover, tab to or tap a node for its tasks and capacity.
                </span>
                <span className="sm:hidden">Tap a node for its tasks and capacity.</span>
              </p>
              {!nodes.data ? (
                <Skeleton className="h-72" />
              ) : nodes.data.length === 0 ? (
                <EmptyState title="No workers have joined yet" hint="Nodes appear here once a worker connects to the coordinator." />
              ) : (
                <>
                  <div className="hidden sm:block">
                    <Topology
                      nodes={nodes.data}
                      tasks={activeTasks.data ?? []}
                      summary={summary.data}
                      now={now}
                      onDrain={askDrain}
                      onResume={askResume}
                      onOpen={(n) => setNodeId(n.id)}
                      onOpenJob={setJobId}
                    />
                  </div>
                  <div className="sm:hidden">
                    <NodeList nodes={nodes.data} now={now} onOpen={(n) => setNodeId(n.id)} />
                  </div>
                </>
              )}
            </Panel>

            <Panel title="Job queue">
              {latest.isLoading ? (
                <div className="space-y-3">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-11" />
                  ))}
                </div>
              ) : (
                <JobQueue
                  jobs={queueJobs}
                  tasks={activeTasks.data ?? []}
                  queueDepth={summary.data?.queue_depth ?? 0}
                  onOpenJob={setJobId}
                  onViewAll={() => document.getElementById("cluster-jobs")?.scrollIntoView({ behavior: "smooth" })}
                />
              )}
            </Panel>
          </div>

          <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
            <Panel
              id="cluster-jobs"
              title="Jobs"
              className="scroll-mt-4 lg:col-span-2"
              action={
                <JobFilters
                  filter={filter}
                  types={[...REGISTERED_JOB_TYPES]}
                  onChange={(f) => {
                    setFilter(f);
                    setCursors([null]);
                  }}
                />
              }
            >
              <JobsTable
                jobs={history.data?.jobs}
                loading={history.isLoading}
                now={now}
                page={cursors.length - 1}
                hasOlder={!!history.data?.next_before}
                onOlder={() => history.data?.next_before && setCursors((c) => [...c, history.data!.next_before])}
                onNewer={() => setCursors((c) => (c.length > 1 ? c.slice(0, -1) : c))}
                onOpenJob={setJobId}
              />
            </Panel>

            <Panel title="Live events">
              <EventFeed events={events} onOpenJob={setJobId} />
            </Panel>
          </div>

          <Panel title="Schedules">
            {schedules.data ? (
              <Schedules schedules={schedules.data} now={now} onRun={askRun} onOpenJob={setJobId} />
            ) : (
              <div className="grid gap-3 md:grid-cols-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-48" />
                ))}
              </div>
            )}
          </Panel>
        </>
      )}

      <JobDetailDialog jobId={jobId} now={now} onClose={() => setJobId(null)} onCancel={askCancel} onApprove={askApprove} />

      <Dialog open={!!openNode} onOpenChange={(o) => !o && setNodeId(null)}>
        <DialogContent className="max-h-[92vh] w-[calc(100%-1rem)] max-w-sm overflow-y-auto p-4 scrollbar-thin">
          <DialogHeader className="sr-only">
            <DialogTitle>{openNode?.id}</DialogTitle>
            <DialogDescription>Node detail</DialogDescription>
          </DialogHeader>
          {openNode && (
            <NodeCard
              node={openNode}
              tasks={(activeTasks.data ?? []).filter((t) => t.node_id === openNode.id)}
              now={now}
              maxTasks={20}
              className="border-0 p-0 shadow-none sm:w-full"
              onDrain={(n) => {
                setNodeId(null);
                askDrain(n);
              }}
              onResume={(n) => {
                setNodeId(null);
                askResume(n);
              }}
              onOpenJob={(id) => {
                setNodeId(null);
                setJobId(id);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={drainPicker} onOpenChange={setDrainPicker}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>Drain a node</DialogTitle>
            <DialogDescription>Pick the node that should stop taking new work.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y divide-border/60">
            {(nodes.data ?? []).map((n) => {
              const s = nodeStatus(n);
              return (
                <li key={n.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <span className="block text-sm font-medium">{n.id}</span>
                    <span className="block text-xs text-muted-foreground">
                      {s === "offline" ? "Offline" : `${n.active_tasks}/${n.slots} slots in use`}
                      {n.draining && " · already draining"}
                    </span>
                  </span>
                  {n.draining ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDrainPicker(false);
                        askResume(n);
                      }}
                    >
                      Resume
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDrainPicker(false);
                        askDrain(n);
                      }}
                    >
                      Drain
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>

      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
