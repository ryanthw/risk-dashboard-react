// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { fakeSupabase } from "@/test/fakeSupabase";
import { renderDashboard, USER_ID } from "@/test/liveFixtures";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof fakeSupabase> }));

vi.mock("@/lib/supabase", async () => {
  const { fakeSupabase } = await import("@/test/fakeSupabase");
  const { bookTables, liveRow, USER_ID } = await import("@/test/liveData");
  h.fake = fakeSupabase({
    ...bookTables(),
    cluster_owners: [{ user_id: USER_ID }],
    live_snapshot: [liveRow()],
  });
  return { supabase: h.fake.client, isSupabaseConfigured: true };
});
// jsdom has no custom-element updates for the animated numbers; render them plain.
vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => String(value) }));
vi.mock("@/store/auth", () => ({ useAuth: () => ({ user: { id: USER_ID } }) }));

afterEach(cleanup);

describe("the owner", () => {
  it("reads the live row, subscribes, and sees the live row UI", async () => {
    renderDashboard();
    expect(await screen.findByText(/^LIVE \d+s$/)).toBeTruthy();
    expect(h.fake.calls.from).toContain("live_snapshot");
    expect(h.fake.calls.channel).toEqual(["live_snapshot"]);
    // The leg's quote and the market value at the mid (short one put at 5.00).
    expect(screen.getByText(/4\.90 × 5\.10/)).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).toContain("-$500.00"));
  });
});
