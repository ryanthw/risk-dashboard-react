// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { fakeSupabase } from "@/test/fakeSupabase";
import { renderDashboard, USER_ID } from "@/test/liveFixtures";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof fakeSupabase>, options: [] as unknown[] }));

// jsdom has no canvas: keep the chart's option instead of drawing it.
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ option }: { option: unknown }) => {
    h.options.push(option);
    return "chart";
  },
}));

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

  it("gets the chart windows, the freshness chip and the TWR toggle", async () => {
    renderDashboard();
    expect(await screen.findByText(/^Live · /)).toBeTruthy();
    for (const w of ["1D", "1W", "1M", "3M", "YTD", "1Y", "ALL"]) expect(screen.getByText(w)).toBeTruthy();
    // No snapshots yet: the 3M window is just the live head point.
    await waitFor(() => expect(h.options.length).toBeGreaterThan(0));
    const names = (h.options.at(-1) as { series: { name: string }[] }).series.map((s) => s.name);
    expect(names).toContain("Live now");

    expect(h.fake.calls.from).not.toContain("live_bars");
    fireEvent.click(screen.getByText("1D"));
    await waitFor(() => expect(h.fake.calls.from).toContain("live_bars"));
    // No bars yet: 1D is the live head point alone.
    await waitFor(() => expect(screen.getByText("1D").getAttribute("aria-pressed")).toBe("true"));

    fireEvent.click(screen.getByText("TWR %"));
    expect(screen.getByText("TWR %").getAttribute("aria-pressed")).toBe("true");
  });
});
