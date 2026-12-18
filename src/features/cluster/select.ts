/**
 * Picks the cluster page's data source. For now: always the demo, for everyone,
 * including the owner.
 *
 * ┌─ SEAM: owner check + live source ─────────────────────────────────────────────────┐
 * │ When the live source exists, this is the one place that changes:                  │
 * │                                                                                   │
 * │   if (await isClusterOwner(user)) return createSupabaseClusterSource(supabase);   │
 * │                                                                                   │
 * │ where isClusterOwner reads the caller's own row from `cluster_owners` (the RLS    │
 * │ policy lets a user see only their own row, so the answer is "yes" for the owner   │
 * │ and an empty result for everyone else).                                           │
 * │                                                                                   │
 * │ That check only chooses which UI to show. It is NOT the security boundary: the    │
 * │ bundle is public and anyone can flip a branch in their own browser. What keeps    │
 * │ cluster data private is row-level security on the cluster_* tables              │
 * │ (supabase/migrations/0013_cluster.sql): a non-owner who forced the live source    │
 * │ would read zero rows and every command insert would be refused.                   │
 * └───────────────────────────────────────────────────────────────────────────────────┘
 */
import type { User } from "@supabase/supabase-js";
import type { ClusterSource } from "./source";
import { createDemoSource } from "./demo/demoSource";

export interface SourceContext {
  user: User | null;
}

let demo: ClusterSource | null = null;

/**
 * One demo per browser session, so demo actions survive navigating away and back, and
 * vanish on reload. `ctx` is unused until the seam above is filled in.
 */
export function selectClusterSource(_ctx: SourceContext): ClusterSource {
  demo ??= createDemoSource();
  return demo;
}

/** Tests only: drop the shared demo so the next call builds a fresh one. */
export function resetClusterSourceForTests() {
  demo = null;
}
