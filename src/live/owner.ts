/**
 * Whether the signed-in user is the owner: their own row in cluster_owners (RLS
 * lets a user see only their own row). Free of React and of the browser client,
 * so the scheduled snapshot script can ask the same question.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function fetchIsOwner(client: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await client
    .from("cluster_owners")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  return !error && data != null;
}
