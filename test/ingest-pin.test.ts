// Owner review (PR #1, t60u): the hub side of "A's results never go out with B's auth".
// Backend.ingest pins client, user and token; SPlatformAPI.submit checks SubmitRequest.accountKey.
// Deterministic: every RPC waits until the test answers it.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ App: class {}, Modal: class {}, Setting: class {}, requestUrl: () => { throw new Error("network used"); } }));

type Call = { client: number; fn: string; auth: string | null; resolve: (v: { data: unknown; error: unknown }) => void };
const calls: Call[] = [];
let authCb: ((ev: string, s: unknown) => void) | null = null;
let currentSession: unknown = null;
let clients = 0;

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    const id = ++clients;
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => new Promise(() => {}), maybeSingle: () => Promise.resolve({ data: null, error: null }) };
    return {
      auth: {
        onAuthStateChange: (cb: (ev: string, s: unknown) => void) => { authCb = cb; return { data: { subscription: { unsubscribe: () => undefined } } }; },
        getSession: () => Promise.resolve({ data: { session: currentSession } }),
        stopAutoRefresh: () => Promise.resolve(),
        signOut: () => Promise.resolve({ error: null }),
      },
      rpc: (fn: string) => {
        let auth: string | null = null;
        let p: Promise<{ data: unknown; error: unknown }> | null = null;
        const b = {
          setHeader: (name: string, value: string) => { if (name === "Authorization") auth = value; return b; },
          then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
            p ??= new Promise((resolve) => calls.push({ client: id, fn, auth, resolve }));
            return p.then(ok, bad);
          },
        };
        return b;
      },
      from: () => q,
    };
  },
}));

import { Backend } from "../src/backend";
import { SPlatformAPI, submitAccountMatches } from "../src/platform-api";
import { isAccountChanged } from "../src/session-epoch";
import { serverId } from "../src/server";

const sess = (id: string, token = `tok-${id}`) => ({ user: { id }, access_token: token });
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const missing = { code: "PGRST202", message: "Could not find the function" };

function answer(fn: string, data: unknown, error: unknown = null): Call {
  const i = calls.findIndex((c) => c.fn === fn);
  if (i < 0) throw new Error(`no pending ${fn}: ${calls.map((c) => c.fn).join(",")}`);
  const c = calls.splice(i, 1)[0];
  c.resolve({ data, error });
  return c;
}

async function setup() {
  calls.splice(0);
  const store = new Map<string, string>();
  const data = {
    getAuth: (k: string) => Promise.resolve(store.get(k) ?? null),
    setAuth: (k: string, v: string) => { store.set(k, v); return Promise.resolve(); },
    removeAuth: (k: string) => { store.delete(k); return Promise.resolve(); },
  };
  const settings = { online: true, supabaseUrl: "", supabaseAnonKey: "", useRequestUrl: false, linkedGames: {}, fallbackConfirmed: "" };
  const plugin = { app: { loadLocalStorage: () => null, saveLocalStorage: () => undefined } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = new Backend(plugin as any, () => settings, data as any);
  currentSession = sess("a");
  await b.reconfigure();
  await tick();
  calls.splice(0).forEach((c) => c.resolve({ data: null, error: missing })); // server_info probe: old server
  await tick();
  return { b, settings };
}

describe("Backend.ingest: one batch = one account's auth", () => {
  it("every RPC of the batch carries the token of the account it was started for", async () => {
    const { b } = await setup();
    const key = b.status().accountKey!;
    const p = b.ingest("hellvault", 1, [{ idem: "x", type: "session", payload: {} }], {}, key);
    await tick();
    const v2 = answer("ingest_batch_v2", { results: [] });
    await p;
    expect(v2.auth).toBe("Bearer tok-a");
  });

  it("refuses before any request when the expected account is not the one signed in", async () => {
    const { b } = await setup();
    const keyA = b.status().accountKey!;
    authCb!("SIGNED_IN", sess("b"));
    const err = await b.ingest("hellvault", 1, [], {}, keyA).catch((e: unknown) => e);
    expect(isAccountChanged(err)).toBe(true);
    expect(calls.filter((c) => c.fn.startsWith("ingest")).length).toBe(0); // (B's server_info probe may run)
  });

  it("account switch while the v2 request is in flight: no v1 fallback with B's auth", async () => {
    const { b } = await setup();
    const p = b.ingest("hellvault", 1, [{ idem: "x", type: "session", payload: {} }], {}, b.status().accountKey!);
    await tick();
    authCb!("SIGNED_IN", sess("b"));          // B signs in while A's request is on the wire
    const v2 = answer("ingest_batch_v2", null, missing); // old server: would fall back to ingest_batch
    expect(v2.auth).toBe("Bearer tok-a");    // the request on the wire was A's
    const err = await p.catch((e: unknown) => e);
    expect(isAccountChanged(err)).toBe(true);
    await tick();
    expect(calls.find((c) => c.fn === "ingest_batch")).toBeUndefined();
  });

  it("server switch while the request is in flight: no second request to the new server", async () => {
    const { b, settings } = await setup();
    const p = b.ingest("hellvault", 1, [{ idem: "x", type: "session", payload: {} }], {}, b.status().accountKey!);
    await tick();
    settings.supabaseUrl = "https://otherproj.supabase.co";
    settings.supabaseAnonKey = "sb_publishable_abcdefghijklmnopqrstuv";
    const re = b.reconfigure();               // new client for the new server
    await tick();
    answer("ingest_batch_v2", null, missing);
    expect(isAccountChanged(await p.catch((e: unknown) => e))).toBe(true);
    await re; await tick();
    expect(calls.find((c) => c.fn === "ingest_batch")).toBeUndefined();
  });

  it("same user with a refreshed token keeps going (fallback uses the new token of the same user)", async () => {
    const { b } = await setup();
    const p = b.ingest("hellvault", 1, [{ idem: "x", type: "session", payload: {} }], {}, b.status().accountKey!);
    await tick();
    authCb!("TOKEN_REFRESHED", sess("a", "tok-a2"));
    answer("ingest_batch_v2", null, missing);
    await tick();
    const v1 = answer("ingest_batch", { results: [{ idem: "x", status: "accepted" }] });
    expect(v1.auth).toBe("Bearer tok-a2");
    expect(await p).toMatchObject({ results: [{ idem: "x", status: "accepted" }] });
  });
});

describe("SPlatformAPI.submit checks SubmitRequest.accountKey", () => {
  function api(status: { accountKey: string | null; userId: string | null }) {
    const ingest = vi.fn(async () => ({ results: [], unlocked: [], badges: [], stats: {} }));
    const backend = {
      onChange: () => () => {},
      status: () => ({ online: true, configured: true, syncPaused: false, signedIn: true, username: "u", serverProblem: null, customServer: false, ...status }),
      ingest,
      supportsBatchedEvents: () => true,
    };
    const linkedGames: Record<string, unknown> = {};
    if (status.accountKey) linkedGames[`${status.accountKey}::hellvault`] = { userId: status.userId, name: "H", linkedAt: 1, accountKey: status.accountKey, gameId: "hellvault" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plugin = { backend, settings: { linkedGames }, manifest: { version: "1.2.0" }, saveSettings: async () => {} } as any;
    return { a: new SPlatformAPI(plugin), ingest };
  }
  const req = (accountKey?: string) => ({ gameId: "hellvault", pluginId: "vault-shards", manifestVersion: 1, events: [], sdk: "0.2.0", ...(accountKey ? { accountKey } : {}) });
  const s1 = serverId("https://eravzmmusvdtsqsxplij.supabase.co");

  it("a batch for A is refused while B is signed in (even if the game is allowed for B)", async () => {
    const { a, ingest } = api({ accountKey: `${s1}:b`, userId: "b" });
    expect(await a.submit(req(`${s1}:a`))).toMatchObject({ ok: false, error: "signed-out" });
    expect(ingest).not.toHaveBeenCalled();
  });

  it("a batch for the signed-in account goes through, pinned to that account", async () => {
    const { a, ingest } = api({ accountKey: `${s1}:a`, userId: "a" });
    expect(await a.submit(req(`${s1}:a`))).toMatchObject({ ok: true });
    expect(ingest).toHaveBeenCalledWith("hellvault", 1, [], expect.anything(), `${s1}:a`);
  });

  it("SDK 0.1.x (no accountKey) is pinned to the account signed in when submit() starts", async () => {
    const { a, ingest } = api({ accountKey: `${s1}:a`, userId: "a" });
    await a.submit(req());
    expect(ingest).toHaveBeenCalledWith("hellvault", 1, [], expect.anything(), `${s1}:a`);
  });

  it("matching rule", () => {
    expect(submitAccountMatches("s:a", "s:a", "a")).toBe(true);
    expect(submitAccountMatches("a", "s:a", "a")).toBe(false); // a bare id never matches a keyed account
    expect(submitAccountMatches("s2:a", "s:a", "a")).toBe(false);
    expect(submitAccountMatches("a", null, "a")).toBe(true);
  });
});
