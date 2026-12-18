# Cluster page: data spec

The **Cluster** page (`/cluster`) shows Fin-Net, the home compute cluster: nodes, the job
queue and history, job detail with tasks and results, schedules and their runs, and a live
event feed, with actions to cancel or approve a job, drain or resume a node, and run a
schedule.

**Today it runs on seeded demo data for every visitor, the owner included.** Nothing reads
or writes the tables below yet; they are a draft (`supabase/drafts/cluster.sql`) so the
live source has a target that matches Fin-Net, and so Fin-Net's side can be built against it.

## Decisions this rests on

1. Live data and controls are for the owner's account only; everyone else sees the demo.
2. Owner-only is enforced by Supabase row-level security, never by hiding UI. The bundle is
   public; anything in it is readable by anyone.
3. Demo data is invented: no real node names, hosts, addresses, portfolios, emails, tokens,
   URLs or job history.
4. Live data reaches the browser through Supabase (as Fin-Net's ADR 0004 does for prices):
   tables and Realtime for state, a commands table for actions. The browser never calls the
   cluster and never holds a cluster token.
5. The table design and RLS get their own ADR before anything is applied.

## Code map

```
src/features/cluster/
  types.ts        Fin-Net-shaped rows (field names from its migrations and api.py)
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

`ClusterSource` (`src/features/cluster/source.ts`) is shaped around Supabase, not Fin-Net's
HTTP API:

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

Keyset paging (`before` = last row's `created_at`) and kind-prefix filters are the same
semantics as `GET /jobs` and `GET /stream/events`, so nothing on the page changes when the
source does.

### Adding the live source

1. Apply the ADR'd schema (move `supabase/drafts/cluster.sql` into `supabase/migrations/`).
2. Write `src/features/cluster/live/supabaseSource.ts` implementing `ClusterSource` with the
   queries in the table above, `kind: "live"`.
3. Fill in the seam in `select.ts`: if the signed-in user has a row in `cluster_owners`
   (`select user_id from cluster_owners` returns their row only), return the live source;
   otherwise the demo. Make `selectClusterSource` async or move the check into a hook.
4. The "Demo data" badge and banner disappear on their own (`source.kind === "live"`).
   Query keys already include the source kind, so demo and live caches never mix.

## Tables (draft)

All in `public`, all with RLS enabled. Verified in a local Postgres 17 with Supabase-like
stubs: the owner reads everything and can insert a pending command; a signed-in non-owner
reads zero rows and cannot insert; anon is denied outright; nobody can update a command
or forge its status from the browser.

| Table | Fin-Net source | Notes |
| --- | --- | --- |
| `cluster_owners` | — | `user_id` of the owner, inserted by hand in the SQL editor (no id or email in the repo). `is_cluster_owner()` is the security-definer check every policy uses. |
| `cluster_status` | **gap** | One row: `coordinator_started_at`, `last_sync_at` (the page's "coordinator heartbeat"). |
| `cluster_nodes` | `nodes` (0001–0003) + `list_nodes()` | Adds `active_tasks`, `mem_reserved_gb` (derivable) and `load_1m` (**gap**). |
| `cluster_jobs` | `jobs` (0001, 0004) | Same columns, minus `datasets` and `token_id`. |
| `cluster_tasks` | `tasks` (0001–0003) | `TASK_COLUMNS` of `GET /jobs/{id}` plus `result`, `artifacts`. Not `checkpoint`, `requires`, `not_before`. |
| `cluster_schedules` | `Scheduler.describe()` | Definition + `next_fire`. |
| `cluster_schedule_runs` | `schedule_runs` (0001, 0005) | `fire_at`, `job_id`, `note`, `manual`, `created_at`; job state joined from `cluster_jobs`. |
| `cluster_events` | `events` (0001) | Fin-Net's ids and kinds; a short window, trimmed by the sync. In the Realtime publication. |
| `cluster_commands` | — | The browser's only write: `kind` ∈ cancel_job, approve_job, drain_node, resume_node, run_schedule, with exactly the target that kind needs; `status` pending → accepted → done / rejected, `message`, `result`. In the Realtime publication. |

States, event kinds and notes are Fin-Net's own:

- job: `awaiting_approval`, `queued`, `running`, `succeeded`, `failed`, `cancelled`;
- task: `held`, `queued`, `leased`, `running`, `succeeded`, `failed`, `cancelled`;
- node: `online` / `offline`, with `draining` as a separate flag;
- events: `job.submitted|approved|running|succeeded|failed|cancelled`,
  `task.leased|started|succeeded|failed|retry|interrupted|cancelled|lease_expired|requeued`,
  `node.online|offline|drain|resume`, `schedule.fired|missed` (`token.*` are not mirrored);
- run notes: `missed: past its deadline`, `missed: the coordinator was down past the catch-up window`.

## What Fin-Net would need (gaps)

Fin-Net's HTTP API already answers every read the page makes. What it lacks is a way to put
that data where the browser can reach it under the decisions above, plus a few fields the
mockup shows. In rough order:

1. **A Supabase sync** (new, runs in or beside the coordinator). It already has the hook it
   needs: the `EventBroker` LISTENs on `finnet_events`. On each event, upsert the rows it
   touches (`job_id` → the job and its changed tasks, `node_id` → the node, `schedule.*` →
   the run) and insert the event; every ~60 s, a full resync of nodes, active jobs and
   schedules to repair drift and refresh `next_fire`; trim `cluster_events` to a window.
   - **Progress has no event** (`store.progress` notes "progress is frequent"), so running
     tasks' `progress` needs a periodic upsert (every ~5 s) rather than an event trigger.
   - Large `tasks.result` values should be truncated or summarised before mirroring.
   - Mirror only recent history (e.g. 90 days of jobs) to stay within the free tier.
2. **A command watcher.** Claim pending rows atomically
   (`update … set status='accepted', picked_up_at=now() where status='pending' returning *`),
   carry each out through the same code paths `api.py` uses (`coord.cancel_job`,
   `store.approve`, `coord.set_drain`, `scheduler.run_now`), and write back `done` or
   `rejected` with the same messages the API returns (`job is running, not awaiting
   approval`, `no such node`, `schedule is disabled` …). Actor string: e.g.
   `dashboard:<owner>` in `approved_by` and cancel reasons, alongside `phone:` / `cli:`.
   Re-check the owner on the server side too (`requested_by` in `cluster_owners`).
3. **Store node load.** `HEARTBEAT.load` (1-minute load average) arrives and is dropped.
   A `nodes.load` column, written on heartbeat, would give the mockup's CPU gauge real data.
   Memory *used* is not reported at all; the page shows memory reserved by tasks instead.
4. **Coordinator liveness.** Record the coordinator's start time; the sync's own writes
   stand in for a heartbeat (`cluster_status.last_sync_at`).
5. **A node-type label.** Nodes have free-form labels only. The page reads `kind=server|pc|mac`
   (falling back to server); workers should be started with `--labels kind=…`. Config, not code.

### The writer credential

The sync and the watcher write past RLS, so they need a server-side credential. Prefer a
dedicated Postgres role with rights on the `cluster_*` tables only over the project's
service-role key, kept in an owner-only env file on the server like the book jobs'
credentials. Either way it never reaches the browser or this repo. This belongs in the ADR.

## Mockup vs. the Fin-Net model

Things the mockup shows that the model cannot support (yet), and what the page does instead:

| Mockup | Fin-Net today | Page |
| --- | --- | --- |
| Node CPU % and memory % | slots, `mem_gb` capacity; load dropped | Slots in use; memory reserved by running tasks; load as a "planned" line (gap 3) |
| "Cluster CPU 61%" | — | "Slots in use" across online, undrained nodes |
| Tailnet name and IP on the hover card | not stored | Left out: not in the model, and not for a public page. Labels and agent heartbeat instead |
| PC / Mac / Server node types | free-form labels | `kind` label (gap 5) |
| "Coordinator heartbeat 2 s ago", "Online · 23d" | not recorded | `cluster_status` (gap 4) |
| Job names (`sweep-diag-qqq-v3`) | no name field | the idempotency key, as design.md's own example uses; scheduler keys read as `<schedule> · <day> [· manual]` |
| Job types `backtest.options_sweep`, `data.backfill`, `report.risk` … | only `system.*` and `book.*` are registered | demo uses the registered types |
| "+ Submit Job" | `POST /jobs` exists, but submit is not one of the page's actions | dropped (it would need job-type schemas in Supabase, a params form and a submit command) |
| "View all 236 queued tasks" | — | scrolls to the jobs table (filters + paging) |
| A status dot on the sidebar's Cluster entry | — | not added: it would make the shared sidebar read cluster data on every page |

And the reverse: the model has things the mockup does not draw, which the page adds in the
mockup's style: approval (a held job and its estimate), schedules with their `after` chain,
missed runs and their notes, retries and attempts per task, drain reasons, task results, and
the event feed.

## Where the page diverges from the mockup's look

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
