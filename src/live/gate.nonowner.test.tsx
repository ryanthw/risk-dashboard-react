// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { fakeSupabase } from "@/test/fakeSupabase";
import { LIVE_TABLES, renderDashboard, USER_ID } from "@/test/liveFixtures";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof fakeSupabase>, runtimeLoaded: false, rowLoaded: false }));

vi.mock("@/lib/supabase", async () => {
  const { fakeSupabase } = await import("@/test/fakeSupabase");
  const { bookTables } = await import("@/test/liveData");
  // A non-owner: no cluster_owners row, and RLS would hide the live row anyway.
  h.fake = fakeSupabase({ ...bookTables(), cluster_owners: [] });
  return { supabase: h.fake.client, isSupabaseConfigured: true };
});
// jsdom has no custom-element updates for the animated numbers; render them plain.
vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => String(value) }));
vi.mock("@/store/auth", () => ({ useAuth: () => ({ user: { id: USER_ID } }) }));
vi.mock("./runtime", async (orig) => {
  h.runtimeLoaded = true;
  return orig();
});
vi.mock("./ui/LiveRow", async (orig) => {
  h.rowLoaded = true;
  return orig();
});

afterEach(cleanup);

describe("a non-owner", () => {
  it("gets today's page, makes no live requests and loads no live code", async () => {
    renderDashboard();
    expect(await screen.findByText("SPY")).toBeTruthy();
    await waitFor(() => expect(h.fake.calls.from).toContain("cluster_owners"));
    // Let anything the gate might start settle.
    await new Promise((r) => setTimeout(r, 50));

    expect(h.fake.calls.from.filter((t) => LIVE_TABLES.includes(t))).toEqual([]);
    expect(h.fake.calls.channel).toEqual([]);
    expect(h.runtimeLoaded).toBe(false);
    expect(h.rowLoaded).toBe(false);

    const text = document.body.textContent ?? "";
    // Today's chart card, and none of the live controls.
    expect(text).toContain("No snapshots yet");
    for (const name of ["1D", "1W", "YTD", "Balance", "TWR %"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    for (const word of ["LIVE", "REFRESHED", "MODEL", "Market", "feed", "Live ·", "Modeled", "Delayed"]) {
      expect(text).not.toContain(word);
    }
  });
});
