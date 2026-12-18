# Cluster page: data spec

The **Cluster** page (`/cluster`) shows the home compute cluster: nodes, the job queue and
history, job detail with tasks and results, schedules and their runs, and a live event feed,
with actions to cancel or approve a job, drain or resume a node, and run a schedule.

**Today it runs on seeded demo data for every visitor, the owner included.** Nothing reads
or writes the tables below yet; they are a draft (`supabase/drafts/cluster.sql`).

This document covers the page's side only: what it reads and writes. How the cluster fills
the tables is documented with the cluster, not here.

## Decisions this rests on

1. Live data and controls are for the owner's account only; everyone else sees the demo.
2. Owner-only is enforced by Supabase row-level security, never by hiding UI. The bundle is
   public; anything in it is readable by anyone.
3. Demo data is invented: no real node names, hosts, addresses, portfolios, emails, tokens,
   URLs or job history.
4. Live data reaches the browser through Supabase: tables and Realtime for state, a
   commands table for actions. The browser never calls the cluster and never holds a
   cluster token.
5. The schema is reviewed before anything is applied.

## Code map

```
src/features/cluster/
  types.ts        row shapes (the cluster_* columns)
  source.ts       ClusterSource: the only way the page gets data
  select.ts       selectClusterSource(): always the demo; the marked owner/live seam
  hooks.tsx       TanStack Query hooks; events invalidate queries (no polling)
  format.ts       labels, node status, relative times
  demo/           fixtures (fixed seed), simulator, reads, in-memory source
  components/     Topology, NodeCard, Panels (KPIs, queue, node list), JobsTable,
                  JobDetail, Schedules, EventFeed, common (confirm dialog, badges)
src/pages/Cluster.tsx
supabase/drafts/cluster.sql   the tables and RLS below (not applied)
```

## The data interface

`ClusterSource` (`src/features/cluster/source.ts`) is shaped around Supabase:

| Method | Demo | Live (Supabase) |
| --- | --- | --- |
| `getSummary()` | computed in memory | `cluster_status` + counts over `cluster_nodes` / `cluster_tasks` / `cluster_jobs` (or a view) |
| `listNodes()` | in memory | `select * from cluster_nodes order by id` |
| `listActiveTasks()` | in memory | `cluster_tasks` where `state in ('leased','running')`, joined to `cluster_jobs (type, idempotency_key)` |
| `listJobs(filter, {before, limit})` | in memory | `cluster_jobs`, `.eq(state/type)`, `.lt('created_at', before)`, `order created_at desc, id desc`, `limit` |
| `getJob(id, {afterSeq, limit})` | in memory | one `cluster_jobs` row + `cluster_tasks` page by `seq` + counts by state |
| `getResults(id, …)` | in memory | `cluster_tasks (id, seq, state, node_id, result, artifacts, error, finished_at)` page |
| `listSchedules()` | in memory | `cluster_schedules` + the latest 5 `cluster_schedule_runs` each, joined to their job's state |
| `recentEvents(n)` | in memory | `cluster_events order by id desc limit n` |
| `subscribe(cb, {kinds})` | simulator ticks | Realtime `postgres_changes` INSERT on `cluster_events`, filtered by kind prefix |
| `send(command)` | applied in memory, result `done` | insert into `cluster_commands`; result `accepted`, then follow the row's `status` over Realtime to `done` / `rejected` |

Paging is keyset (`before` = the last row's `created_at`) and event filters are kind
prefixes, so nothing on the page changes when the source does.

### Adding the live source

1. Apply the schema (move `supabase/drafts/cluster.sql` into `supabase/migrations/`).
2. Write `src/features/cluster/live/supabaseSource.ts` implementing `ClusterSource` with the
   queries in the table above, `kind: "live"`.
3. Fill in the seam in `select.ts`: if the signed-in user has a row in `cluster_owners`
   (`select user_id from cluster_owners` returns their row only), return the live source;
   otherwise the demo. Make `selectClusterSource` async or move the check into a hook.
4. The "Demo data" badge and banner disappear on their own (`source.kind === "live"`).
   Query keys already include the source kind, so demo and live caches never mix.

## Tables (draft)

All in `public`, all with RLS enabled. Checked in a local Postgres 17 with Supabase-like
stubs: the owner reads everything and can insert a pending command; a signed-in non-owner
reads zero rows and cannot insert; anon is denied outright; nobody can update a command or
forge its status from the browser.

| Table | Holds |
| --- | --- |
| `cluster_owners` | The owner's `user_id`, inserted by hand in the SQL editor (no id or email in the repo). `is_cluster_owner()` is the security-definer check every policy uses. |
| `cluster_status` | One row: coordinator start time, last write (the page's "coordinator heartbeat"), and the writer's cursor. |
| `cluster_nodes` | Nodes: labels, slots, memory, state, drain flag and reason, heartbeat, active tasks, memory reserved, load. |
| `cluster_jobs` | Jobs: type, params, resources, state, task counts, estimate, approval, error, times. |
| `cluster_tasks` | Tasks: state, node, attempt, failures, progress, result, artifacts, error, times. |
| `cluster_schedules` | Schedule definitions and their next fire. |
| `cluster_schedule_runs` | Each run or missed run, with its job and note. |
| `cluster_events` | A short window of events for the live feed. In the Realtime publication. |
| `cluster_commands` | The browser's only write: `kind` ∈ cancel_job, approve_job, drain_node, resume_node, run_schedule, with exactly the target that kind needs; `status` pending → accepted → done / rejected, with `message` and `result`. In the Realtime publication. |

The cluster writes as `cluster_sync`, a role with rights on the `cluster_*` tables only. It
can't create commands or owners. Its password is set in the SQL editor, never in this repo.

States and kinds the page handles:

- job: `awaiting_approval`, `queued`, `running`, `succeeded`, `failed`, `cancelled`;
- task: `held`, `queued`, `leased`, `running`, `succeeded`, `failed`, `cancelled`;
- node: `online` / `offline`, with `draining` as a separate flag;
- events: `job.*`, `task.*` (failures, retries, interruptions and requeues), `node.*`, `schedule.fired|missed`.

## How the page differs from the mockup

- CPU % is shown as slots in use plus load average, and memory % as memory reserved by
  running tasks.
- Network names and addresses are left out: a public page should not show them.
- Node icons come from a `kind` label (`server`, `pc`, `mac`).
- Jobs are named by their idempotency key; scheduled jobs read `<schedule> · <day> [· manual]`.
- "+ Submit Job" is dropped: submitting is not one of the page's actions.
- "View all queued tasks" scrolls to the jobs table.
- The sidebar's Cluster entry has no status dot: it would make the shared sidebar read cluster
  data on every page.
- The page adds things the mockup doesn't draw, in the mockup's style: approval, schedules
  and their runs, task results, and the event feed.

### Look

The mockup's palette is this app's own (its `#0c9be8` is `--primary`, `#26b07d` is `--gain`),
so most of it maps straight onto existing tokens. Where they differ, the page follows the app:

- KPI tiles are the app's `Metric`; sections use the app's card, uppercase `SectionTitle`
  style, `Badge`, `Button`, `Dialog`, `Table`, `Tabs` and `Select`.
- The app has no warning token; draining/approval use Tailwind `amber-400`, as the app's
  existing banners do.
- The page title lives in the shared `TopBar` (as for every page); the mockup's header pill,
  heartbeat and "Drain a node" sit in the page's first row instead, because the TopBar's
  actions are shared by every page.
- The topology is one scalable SVG (labels in SVG text) rather than absolutely positioned
  HTML; the hover card is the app's popover surface. Below the `sm` breakpoint the topology
  is replaced by a tappable node list, and dialogs go full width.
