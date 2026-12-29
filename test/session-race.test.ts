// Item: answers that arrive after an account or server switch must not reach the new session.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ requestUrl: () => { throw new Error("network used"); } }));

type Pending = { what: string; resolve: (v: { data: unknown; error: unknown }) => void };
const pending: Pending[] = [];
let label = "";
/** resolves the oldest pending call named `what` */
function answer(what: string, data: unknown, error: unknown = null): void {
  const i = pending.findIndex((p) => p.what === what);
  if (i < 0) throw new Error(`no pending ${what}: ${pending.map((p) => p.what).join(",")}`);
  pending.splice(i, 1)[0].resolve({ data, error });
}
const tick = () => new Promise((r) => setTimeout(r, 0));
let authCb: ((ev: string, s: unknown) => void) | null = null;
let currentSession: unknown = null;

function later(what = label): Promise<{ data: unknown; error: unknown }> {
  return new Promise((resolve) => pending.push({ what, resolve }));
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => later(), maybeSingle: () => later() };
    return {
      auth: {
        onAuthStateChange: (cb: (ev: string, s: unknown) => void) => { authCb = cb; return { data: { subscription: { unsubscribe: () => undefined } } }; },
        getSession: () => Promise.resolve({ data: { session: currentSession } }),
        stopAutoRefresh: () => Promise.resolve(),
        signOut: () => Promise.resolve({ error: null }),
      },
      rpc: (fn: string) => later(fn),
      from: (t: string) => { label = t; return q; },
    };
  },
}));

import { Backend } from "../src/backend";
import { isStale } from "../src/session-epoch";

const sess = (id: string) => ({ user: { id }, access_token: "t" });

async function setup() {
  const store = new Map<string, string>();
  const data = {
    getAuth: (k: string) => Promise.resolve(store.get(k) ?? null),
    setAuth: (k: string, v: string) => { store.set(k, v); return Promise.resolve(); },
    removeAuth: (k: string) => { store.delete(k); return Promise.resolve(); },
  };
  const plugin = { app: { loadLocalStorage: () => null, saveLocalStorage: () => undefined } };
  const settings = { online: true, supabaseUrl: "", supabaseAnonKey: "", useRequestUrl: false, linkedGames: {} };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = new Backend(plugin as any, () => settings, data as any);
  pending.splice(0);
  currentSession = sess("user-a");
  const ready = b.reconfigure();
  await tick();
  answer("profiles", { username: "alice" }); // loadUsername of A
  await ready;
  await tick();
  pending.splice(0).forEach((p) => p.resolve({ data: null, error: { code: "PGRST202" } })); // probes
  await tick();
  return b;
}

describe("session epoch: stale answers after an account switch", () => {
  it("a notifications answer for account A is dropped once account B signed in", async () => {
    const b = await setup();
    expect(b.status().username).toBe("alice");
    const req = b.notificationSummary(20);
    await tick();
    authCb!("SIGNED_IN", sess("user-b")); // switch
    answer("my_notifications_summary", { unread: 7, items: [{ id: 1 }] });
    const err = await req.catch((e: unknown) => e);
    expect(isStale(err)).toBe(true);
  });

  it("A's username arriving late never becomes B's username", async () => {
    const b = await setup();
    authCb!("SIGNED_IN", sess("user-b")); // B: loadUsername(B) starts
    await tick();
    authCb!("SIGNED_IN", sess("user-c")); // and quickly C
    await tick();
    answer("profiles", { username: "bob" }); // B's answer arrives first...
    await tick();
    expect(b.status().username).toBeNull();
    answer("profiles", { username: "carol" }); // ...then C's own
    await tick();
    expect(b.status().userId).toBe("user-c");
    expect(b.status().username).toBe("carol");
  });

  it("a profile read that finishes after sign-out is dropped", async () => {
    const b = await setup();
    const req = b.profile("alice");
    await tick();
    await b.signOut();
    answer("get_profile", { username: "alice", private: "x" });
    expect(isStale(await req.catch((e: unknown) => e))).toBe(true);
  });

  it("a read within the same session still works", async () => {
    const b = await setup();
    const req = b.notificationSummary(20);
    await tick();
    answer("my_notifications_summary", { unread: 2, items: [] });
    expect((await req).unread).toBe(2);
  });
});
