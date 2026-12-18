/**
 * A Supabase client for tests that records what it was asked for. Every query on a
 * table resolves to `tables[name]` (an array, or [] when absent); maybeSingle and
 * single to its first row. Realtime channels and edge functions are recorded too.
 */
export interface FakeCalls {
  from: string[];
  channel: string[];
  invoke: string[];
  rpc: string[];
}

export function fakeSupabase(tables: Record<string, unknown[]>) {
  const calls: FakeCalls = { from: [], channel: [], invoke: [], rpc: [] };

  const query = (table: string): unknown => {
    const rows = () => tables[table] ?? [];
    const q: unknown = new Proxy(
      {},
      {
        get(_t, prop) {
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
      invoke(name: string) {
        calls.invoke.push(name);
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
  return { client, calls };
}
