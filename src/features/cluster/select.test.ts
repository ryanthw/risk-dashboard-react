import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { User } from "@supabase/supabase-js";
import { resetClusterSourceForTests, selectClusterSource } from "./select";

const someone = (id: string) => ({ id, email: `${id}@example.invalid` }) as unknown as User;

afterEach(() => resetClusterSourceForTests());

describe("selectClusterSource", () => {
  it("always returns the demo: signed out, any user, the owner alike", () => {
    expect(selectClusterSource({ user: null }).kind).toBe("demo");
    expect(selectClusterSource({ user: someone("a") }).kind).toBe("demo");
    expect(selectClusterSource({ user: someone("owner") }).kind).toBe("demo");
  });

  it("keeps one demo per session, so demo actions survive navigation", () => {
    const a = selectClusterSource({ user: someone("a") });
    expect(selectClusterSource({ user: someone("b") })).toBe(a);
    resetClusterSourceForTests();
    expect(selectClusterSource({ user: null })).not.toBe(a);
  });
});

describe("the demo never leaves the browser", () => {
  const dir = join(__dirname, "demo");
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);

  it("has no network or persistence calls", () => {
    expect(sources.length).toBeGreaterThan(3);
    for (const [f, src] of sources) {
      const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""); // comments may mention them
      expect(code, f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB/);
      expect(code, f).not.toMatch(/from\s+["']@\/lib\/supabase["']|@supabase\/supabase-js/);
    }
  });
});
