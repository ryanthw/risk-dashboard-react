/**
 * The demo ClusterSource: seeded fixtures plus a light simulator, all in memory.
 *
 * Demo actions change this in-memory state only. Nothing is persisted, and this module
 * makes no network calls of any kind: it imports neither Supabase nor fetch.
 */
import type { ClusterSource } from "../source";
import { matchesKinds } from "../source";
import type { ClusterEvent } from "../types";
import { createDemoState, DEMO_SEED } from "./fixtures";
import type { DemoState } from "./model";
import {
  readActiveTasks,
  readJob,
  readJobs,
  readNodes,
  readRecentEvents,
  readResults,
  readSchedules,
  readSummary,
} from "./queries";
import { applyCommand, step } from "./simulator";

export interface DemoSourceOptions {
  seed?: number;
  /** The demo's "now" at creation. Tests pin it; the page uses the real clock. */
  now?: number;
  /** Real ms between simulator steps. 0 disables the timer (tests step by hand). */
  tickMs?: number;
}

export interface DemoClusterSource extends ClusterSource {
  readonly kind: "demo";
  /** Advance the simulation by hand (tests, or a paused demo). */
  advance(ms?: number): ClusterEvent[];
  /** The raw state, for tests. */
  readonly state: DemoState;
}

export function createDemoSource(opts: DemoSourceOptions = {}): DemoClusterSource {
  const st = createDemoState(opts.now ?? Date.now(), opts.seed ?? DEMO_SEED);
  const tickMs = opts.tickMs ?? 1000;
  const listeners = new Set<{ cb: (e: ClusterEvent) => void; kinds?: string[] }>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const publish = (events: ClusterEvent[]) => {
    for (const e of events) {
      for (const l of listeners) if (matchesKinds(e.kind, l.kinds)) l.cb(structuredClone(e));
    }
  };

  const advance = (ms = tickMs || 1000) => {
    const events = step(st, ms);
    publish(events);
    return events;
  };

  // The simulation only runs while someone is watching: no subscribers, no timer.
  // Steps follow the real clock, so a throttled background tab catches up on return
  // (in at most 30 steps) instead of showing every heartbeat minutes old.
  let lastTick = 0;
  const startTimer = () => {
    if (timer || !tickMs) return;
    lastTick = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.max(0, now - lastTick);
      lastTick = now;
      const n = Math.min(30, Math.max(1, Math.round(elapsed / tickMs)));
      const events: ClusterEvent[] = [];
      for (let i = 0; i < n; i++) events.push(...step(st, elapsed / n));
      publish(events);
    }, tickMs);
  };
  const stopTimer = () => {
    if (timer && listeners.size === 0) {
      clearInterval(timer);
      timer = null;
    }
  };

  const ok = <T>(value: T) => Promise.resolve(value);

  return {
    kind: "demo",
    state: st,
    advance,
    getSummary: () => ok(readSummary(st)),
    listNodes: () => ok(readNodes(st)),
    listActiveTasks: () => ok(readActiveTasks(st)),
    listJobs: (filter, page) => ok(readJobs(st, filter, page)),
    getJob: (jobId, page) => ok(readJob(st, jobId, page)),
    getResults: (jobId, page) => ok(readResults(st, jobId, page)),
    listSchedules: () => ok(readSchedules(st)),
    recentEvents: (limit) => ok(readRecentEvents(st, limit)),
    subscribe(cb, o) {
      const entry = { cb, kinds: o?.kinds };
      listeners.add(entry);
      startTimer();
      return () => {
        listeners.delete(entry);
        stopTimer();
      };
    },
    async send(command) {
      const { result, events } = applyCommand(st, command);
      publish(events);
      return result;
    },
  };
}
