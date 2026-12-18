/**
 * A Supabase client for tests that records what it was asked for. Every query on a
 * table resolves to `tables[name]` (an array, or [] when absent); maybeSingle and
 * single to its first row. Writes, Realtime channels and edge functions are
 * recorded too; `functions` answers edge-function calls by name.
 */
export interface FakeCalls {
  from: string[];
  channel: string[];
  invoke: { name: string; body: unknown }[];
  rpc: string[];
  writes: { table: string; op: "update" | "insert" | "upsert" | "delete"; value: unknown; eq: unknown[] }[];
}

type FnHandler = (body: any) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any

export function fakeSupabase(
  tables: Record<string, unknown[]>,
  functions: Record<string, FnHandler> = {},
) {
  const calls: FakeCalls = { from: [], channel: [], invoke: [], rpc: [], writes: [] };

  const query = (table: string): unknown => {
    const rows = () => tables[table] ?? [];
    let write: FakeCalls["writes"][number] | null = null;
    const q: unknown = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "update" || prop === "insert" || prop === "upsert" || prop === "delete") {
            return (value?: unknown) => {
              write = { table, op: prop, value, eq: [] };
              calls.writes.push(write);
              return q;
            };
          }
          if (prop === "eq") {
            return (...args: unknown[]) => {
              write?.eq.push(args);
              return q;
            };
          }
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: rows(), error: null }).then(res, rej);
          }
          if (prop === "maybeSingle" || prop === "single") {
            return () => Promise.resolve({ data: rows()[0] ?? null, error: null });
          }
          return () => q;
        },
      },
    );
    return q;
  };

  const channel = {
    on: () => channel,
    subscribe: () => channel,
  };

  const client = {
    from(table: string) {
      calls.from.push(table);
      return query(table);
    },
    channel(name: string) {
      calls.channel.push(name);
      return channel;
    },
    removeChannel: () => Promise.resolve("ok"),
    rpc(name: string) {
      calls.rpc.push(name);
      return Promise.resolve({ data: null, error: null });
    },
    functions: {
      invoke(name: string, opts?: { body?: unknown }) {
        calls.invoke.push({ name, body: opts?.body });
        const h = functions[name];
        return Promise.resolve({ data: h ? h(opts?.body) : null, error: null });
      },
    },
  };
  return { client, calls };
}
