// Stage I sync guarantees: no lost runs/playtime, no double counting, lost responses, long offline,
// bounded queue, crash recovery, account isolation. A small server model applies events like ingest_batch(_v2).
import { describe, expect, it, vi } from "vitest";
import { SClient } from "../src/client";
import type { GameManifest } from "../src/manifest";
import { FEATURE_BATCHED_EVENTS, type EventResult, type PlatformAPI, type PlatformStatus, type SubmitRequest, type SubmitResponse, type SyncEvent } from "../src/protocol";
import { MAX_QUEUE, relieve, ROLLUP_AT } from "../src/queue";
import { memoryStorage, twoFileStorage, type AdapterLike } from "../src/storage";
import { M } from "./fixtures";

const G: GameManifest = { ...M, stats: [...M.stats!, { id: "wins", agg: "sum", maxDelta: 1 }, { id: "pt", agg: "sum", maxDelta: 14_400_000 }] };
const CAP: Record<string, number> = { kills: 100, wins: 1, pt: 14_400_000, runs: 1_000_000 };

/** Server model. v1 = ingest_batch (no roll-ups), v2 = ingest_batch_v2 (sessions + n). */
function fakeServer(version: 1 | 2 = 1) {
  const seen = new Set<string>();
  const acct: Record<string, { runs: number; playMs: number; stats: Record<string, number>; best: number | null }> = {};
  const get = (u: string) => (acct[u] ??= { runs: 0, playMs: 0, stats: {}, best: null });
  function apply(user: string, req: SubmitRequest): EventResult[] {
    const a = get(user);
    const out: EventResult[] = [];
    for (const e of req.events) {
      const k = user + "|" + e.idem;
      if (seen.has(k)) { out.push({ idem: e.idem, status: "duplicate" }); continue; }
      seen.add(k);
      if (e.type === "session") { a.runs++; a.playMs += Math.min(e.payload.durationMs, 86_400_000); }
      else if (e.type === "sessions") {
        if (version === 1) { out.push({ idem: e.idem, status: "rejected", reason: "unknown type" }); continue; }
        a.runs += e.payload.count; a.playMs += e.payload.durationMs;
      } else if (e.type === "stat" && typeof e.payload.value === "number") {
        const id = e.payload.id;
        if (id === "best_wave") a.stats[id] = Math.max(a.stats[id] ?? 0, e.payload.value);
        else if (CAP[id]) {
          const n = version === 2 ? Math.max(1, e.payload.n ?? 1) : 1;
          a.stats[id] = (a.stats[id] ?? 0) + Math.min(e.payload.value, CAP[id] * n);
        }
      } else if (e.type === "score") {
        a.best = Math.max(a.best ?? -Infinity, e.payload.value);
      } else if (e.type === "snapshot") {
        for (const [id, v] of Object.entries(e.payload.stats)) if (typeof v === "number") a.stats[id] = Math.max(a.stats[id] ?? 0, v);
        for (const v of Object.values(e.payload.best)) a.best = Math.max(a.best ?? -Infinity, v);
      }
      out.push({ idem: e.idem, status: "accepted" });
    }
    return out;
  }
  return { apply, get, seen };
}

function hub(srv: ReturnType<typeof fakeServer>, over: Partial<PlatformStatus> = {}) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "u1", username: "neo", accountKey: "srv:u1", ...over };
  const linked = new Set<string>(); // accountKey|gameId
  let mode: "ok" | "lost-request" | "lost-response" | "retry" = "ok";
  const features: string[] = [];
  const requests: SubmitRequest[] = [];
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama",
    get features() { return [...features]; },
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: (g) => linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async (r) => { linked.add(`${status.accountKey}|${r.gameId}`); return { ok: true as const, userId: status.userId! }; }),
    unlink: (g) => linked.delete(`${status.accountKey}|${g}`),
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      requests.push(JSON.parse(JSON.stringify(req)));
      if (!status.enabled) return { ok: false, error: "disabled" };
      if (mode === "lost-request") return { ok: false, error: "network", message: "timeout" };
      if (mode === "retry") return { ok: true, results: req.events.map((e) => ({ idem: e.idem, status: "retry" as const })), unlocked: [], badges: [], stats: {} };
      const results = srv.apply(status.userId!, req);
      if (mode === "lost-response") return { ok: false, error: "network", message: "timeout after the server applied it" };
      return { ok: true, results, unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  return {
    api, status, linked, requests, features,
    setMode: (m: typeof mode) => { mode = m; },
  };
}

const plugin = { app: {}, manifest: { id: "test-game" } };
async function client(h: ReturnType<typeof hub>, storage = memoryStorage(), timers: { set?: (cb: () => void, ms: number) => unknown } = {}) {
  return SClient.create({ plugin, manifest: G, storage, platform: () => h.api, setTimer: timers.set ?? (() => 0), clearTimer: () => {}, log: () => {} });
}
const run = (c: SClient, kills = 1, ms = 60_000) => c.endRun({ durationMs: ms, stats: { kills, wins: 1, pt: ms } });

describe("repro (0.1.1 bugs, fixed in 0.2.0)", () => {
  it("runs queued before a snapshot are counted (0.1.1 dropped them)", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    h.status.enabled = false; // ObsiGama offline
    for (let i = 0; i < 3; i++) await run(c);
    h.status.enabled = true;
    await c.setConnect(true); // anything that queues a new snapshot (toggle, import, overflow)
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.get("u1")).toMatchObject({ runs: 3, playMs: 180_000, stats: { kills: 3, wins: 3 } });
  });

  it("a snapshot after a request that never arrived does not double count (0.1.1: 10 instead of 5)", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    h.setMode("lost-request");
    await run(c, 5);
    h.setMode("ok");
    await c.setConnect(true);
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.get("u1").stats.kills).toBe(5);
    expect(srv.get("u1").runs).toBe(1);
  });
});

describe("sync guarantees", () => {
  it("lost response after the server applied the batch: resent with the same keys, counted once", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    h.setMode("lost-response");
    await run(c, 7);
    expect(c.getStatus().state).toBe("error");
    h.setMode("ok");
    await c.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 7, wins: 1 } });
    expect(c.getStatus()).toMatchObject({ state: "synced", pending: 0 });
  });

  it("progress made while the game's toggle was off is counted after reconnecting, even when the account is ahead", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    srv.get("u1").stats.kills = 1000; // another device already reported much more
    const c = await client(h);
    await c.setConnect(true);
    await run(c, 10);
    await c.setConnect(false);
    for (let i = 0; i < 4; i++) await run(c, 10); // local only
    await c.setConnect(true);
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    // the 4 local runs belong to no account until the player adds them explicitly
    expect(c.getStatus().unassigned).toBeGreaterThan(0); // counted in queued events (a run is several)
    expect(srv.get("u1").runs).toBe(1);
    expect(await c.assignUnassigned()).toBeGreaterThan(0);
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(c.getStatus().unassigned).toBe(0);
    expect(srv.get("u1").runs).toBe(5);
    expect(srv.get("u1").stats.kills).toBe(1050); // 0.1.1: max(1000, 50) = 1000, the 40 offline kills were lost
  });

  for (const batched of [false, true]) {
    it(`long offline (5,000 runs) stays bounded and syncs exactly (${batched ? "batched hub" : "old server, split events"})`, async () => {
      const srv = fakeServer(batched ? 2 : 1);
      const h = hub(srv);
      if (batched) h.features.push(FEATURE_BATCHED_EVENTS);
      const st = memoryStorage();
      const c = await client(h, st);
      await c.setConnect(true);
      h.status.enabled = false;
      let t = Date.UTC(2026, 0, 1);
      const day = 86_400_000;
      for (let i = 0; i < 5000; i++) {
        (c as unknown as { now: () => number }).now = () => t;
        await c.endRun({ durationMs: 30_000, stats: { kills: 3, wins: 1, pt: 30_000 }, scores: { score: i } });
        t += day / 10; // 10 runs a day for 500 days
      }
      const q = (st.data as { queue: SyncEvent[] }).queue;
      expect(q.length).toBeLessThanOrEqual(MAX_QUEUE);
      expect(q.length).toBeGreaterThan(0);
      h.status.enabled = true;
      for (let i = 0; i < 200 && c.getStatus().pending; i++) await c.syncNow();
      expect(c.getStatus().pending).toBe(0);
      const a = srv.get("u1");
      expect(a.runs).toBe(5000);
      expect(a.playMs).toBe(5000 * 30_000);
      expect(a.stats).toMatchObject({ kills: 15_000, wins: 5000, pt: 5000 * 30_000 });
      expect(a.best).toBe(4999);
      const sentEvents = h.requests.flatMap((r) => r.events).length;
      if (batched) expect(sentEvents).toBeLessThan(2000); // roll-ups go whole
      else expect(h.requests.flatMap((r) => r.events).some((e) => e.type === "sessions")).toBe(false);
    }, 60_000); // heavy: 5,000 runs; shared CI runners are slower than a laptop
  }

  it("a split event stays split when the hub gains batched-events mid-way (no double counting)", async () => {
    const srv = fakeServer(2);
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    h.status.enabled = false;
    for (let i = 0; i < ROLLUP_AT + 50; i++) await run(c, 1, 1000);
    h.status.enabled = true;
    await c.syncNow(); // old hub: first 200 split parts
    h.features.push(FEATURE_BATCHED_EVENTS);
    for (let i = 0; i < 50 && c.getStatus().pending; i++) await c.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: ROLLUP_AT + 50, stats: { kills: ROLLUP_AT + 50, wins: ROLLUP_AT + 50 } });
  });

  it("'retry' results never loop; they wait for a timer", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const timers: number[] = [];
    const c = await client(h, memoryStorage(), { set: (_cb, ms) => timers.push(ms) });
    await c.setConnect(true);
    h.setMode("retry");
    const before = h.requests.length;
    await run(c);
    expect(h.requests.length).toBe(before + 1);
    expect(timers.length).toBeGreaterThan(0);
    expect(c.getStatus().pending).toBeGreaterThan(0);
  });
});

describe("account isolation", () => {
  it("never sends to a new account by itself; a queued run stays with the account it was made for", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    h.status.enabled = false;
    await run(c, 2); // made while linked to u1
    Object.assign(h.status, { enabled: true, userId: "u2", username: "trinity", accountKey: "srv:u2" });
    const before = h.requests.length;
    await run(c, 3); // u2 is signed in, but this game was allowed for u1 only
    expect(h.requests.length).toBe(before);
    expect(c.getStatus().state).toBe("needs-link");
    // the run played while u2 was signed in is not put into u1's queue: it is unassigned
    const un = c.getStatus().unassigned;
    expect(un).toBeGreaterThan(0);
    // the player explicitly allows the game for u2: the dialog is told it imports local progress and the unassigned results
    await c.syncNow();
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ importLocal: true, unassigned: un }));
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    // u2 gets the run the player allowed for it + the confirmed import of local totals (snapshot); u1's run stays u1's.
    // SDK 0.2.2: u1's run, still queued for u1, is not part of u2's import (0.2.1 put its 2 kills into u2's snapshot too,
    // so they counted for both accounts)
    expect(srv.get("u2").runs).toBe(1);
    expect(srv.get("u2").stats.kills).toBe(3);
    // back to u1 (consent again, because this device was last linked to u2): u1's parked run goes to u1
    Object.assign(h.status, { userId: "u1", username: "neo", accountKey: "srv:u1" });
    expect(c.getStatus().state).toBe("needs-link");
    await c.syncNow();
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.get("u1").runs).toBe(1);
    // SDK 0.2.3: only u1's own run (2 kills). 0.2.2 also put u2's 3 kills into u1's snapshot after the consent
    // (device-wide totals); allowing the game is no longer an import of local progress.
    expect(srv.get("u1").stats.kills).toBe(2);
  });

  it("after an account switch, new results never go into the previous account's queue; they wait for an explicit choice", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    await run(c, 1); // u1, sent
    expect(srv.get("u1").runs).toBe(1);
    Object.assign(h.status, { userId: "u2", username: "trinity", accountKey: "srv:u2" });
    await run(c, 4);
    await run(c, 4);
    const un = c.getStatus().unassigned;
    expect(c.getStatus()).toMatchObject({ state: "needs-link", pending: 0 });
    expect(un).toBeGreaterThan(0);
    // the player switches back to u1 without choosing anything: the u2-era runs are NOT sent to u1 by themselves
    Object.assign(h.status, { userId: "u1", username: "neo", accountKey: "srv:u1" });
    await c.flush();
    await c.syncNow();
    await run(c, 1); // a new u1 run is sent normally
    expect(srv.get("u1").runs).toBe(2);
    expect(srv.get("u2").runs).toBe(0);
    expect(c.getStatus().state).toBe("synced");
    expect(c.getStatus().unassigned).toBeGreaterThan(0); // still there (merged deltas may count fewer events)
    // explicit choice: add them to u1 (the game is allowed for u1, so no dialog is needed)
    (h.api.requestLink as ReturnType<typeof vi.fn>).mockClear();
    expect(await c.assignUnassigned()).toBeGreaterThan(0);
    expect(h.api.requestLink).not.toHaveBeenCalled();
    expect(srv.get("u1").runs).toBe(4);
    expect(srv.get("u1").stats.kills).toBe(10);
    expect(c.getStatus()).toMatchObject({ state: "synced", unassigned: 0, pending: 0 });
  });

  it("results played while signed out are unassigned; offline or hub-less play keeps the linked account", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    let present = true;
    const c = await SClient.create({ plugin, manifest: G, storage: memoryStorage(), platform: () => (present ? h.api : null), setTimer: () => 0, clearTimer: () => {}, log: () => {} });
    await c.setConnect(true);
    h.status.enabled = false;
    await run(c); // ObsiGama offline: still u1's
    present = false;
    await run(c); // ObsiGama not running at all: still u1's
    present = true;
    Object.assign(h.status, { enabled: true, signedIn: false, userId: null, username: null, accountKey: undefined });
    await run(c); // signed out: could be anyone next
    Object.assign(h.status, { signedIn: true, userId: "u1", username: "neo", accountKey: "srv:u1" });
    await c.syncNow();
    expect(srv.get("u1").runs).toBe(2);
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
  });

  it("declining the first dialog keeps the results on the device; allowing later adds them", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await run(c, 3); // toggle off: unassigned
    (h.api.requestLink as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: "denied" });
    await c.setConnect(true);
    // never linked yet: they wait for the first consent dialog (shown as pending, not as "unassigned")
    const un = c.getStatus().pending;
    expect(c.getStatus()).toMatchObject({ state: "link-denied", unassigned: 0 });
    expect(un).toBeGreaterThan(0);
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ unassigned: un }));
    expect(srv.get("u1").runs).toBe(0);
    // allowing it later (first link, dialog names the account and the count) adds them
    await c.syncNow();
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ unassigned: un }));
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.get("u1").runs).toBe(1);
  });

  it("the same user id on another server is another account", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const c = await client(h);
    await c.setConnect(true);
    Object.assign(h.status, { accountKey: "other-server:u1" });
    expect(c.getStatus().state).toBe("needs-link");
  });

  it("upgrades links stored by older hubs (bare user id) without asking again", async () => {
    const srv = fakeServer();
    const h = hub(srv, { accountKey: undefined });
    const st = memoryStorage();
    const c = await client(h, st);
    await c.setConnect(true);
    c.destroy();
    // hub upgraded to 1.2.0: same user, now with an account key; the hub kept the consent for this account
    h.status.accountKey = "srv:u1";
    h.linked.add("srv:u1|test-game");
    const c2 = await client(h, st);
    expect(c2.getStatus().state).toBe("synced");
    (h.api.requestLink as ReturnType<typeof vi.fn>).mockClear();
    await run(c2);
    expect(h.api.requestLink).not.toHaveBeenCalled();
    expect(srv.get("u1").runs).toBe(1);
  });
});

describe("crash safety", () => {
  function adapter(): AdapterLike & { files: Map<string, string>; failNext: string | null } {
    const files = new Map<string, string>();
    const a = {
      files, failNext: null as string | null,
      exists: async (p: string) => files.has(p),
      read: async (p: string) => files.get(p)!,
      write: async (p: string, d: string) => {
        if (a.failNext === p) { files.set(p, d.slice(0, 10)); a.failNext = null; throw new Error("crash"); }
        files.set(p, d);
      },
    };
    return a;
  }

  it("a write interrupted by a crash never loses the state", async () => {
    const ad = adapter();
    const st = twoFileStorage(ad, "dir/obsigama-sync.json");
    await st.load();
    await st.save({ v: 1, stats: { kills: 1 } });
    await st.save({ v: 1, stats: { kills: 2 } });
    ad.failNext = "dir/obsigama-sync.json"; // crash while writing the main file (backup already new)
    await expect(st.save({ v: 1, stats: { kills: 3 } })).rejects.toThrow();
    expect((await twoFileStorage(ad, "dir/obsigama-sync.json").load()) as object).toMatchObject({ stats: { kills: 3 } });
    const st2 = twoFileStorage(ad, "dir/obsigama-sync.json");
    await st2.load();
    await st2.save({ v: 1, stats: { kills: 3 } }); // next start: both files are written again
    ad.failNext = "dir/obsigama-sync.json.bak"; // crash while writing the backup (main still the previous one)
    await expect(st2.save({ v: 1, stats: { kills: 4 } })).rejects.toThrow();
    expect((await twoFileStorage(ad, "dir/obsigama-sync.json").load()) as object).toMatchObject({ stats: { kills: 3 } });
  });

  it("Obsidian closed after the server applied a batch but before the result was saved: counted once", async () => {
    const srv = fakeServer();
    const h = hub(srv);
    const st = memoryStorage();
    const c = await client(h, st);
    await c.setConnect(true);
    h.setMode("lost-response"); // the app dies before it can process the answer: the state on disk says "sent"
    await run(c, 4);
    c.destroy();
    h.setMode("ok");
    const c2 = await client(h, st);
    await c2.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 4 } });
    expect(c2.getStatus().pending).toBe(0);
  });
});

describe("relieve (queue roll-up)", () => {
  it("keeps totals of runs, playtime and deltas; keeps the best score", () => {
    const q: SyncEvent[] = [];
    let i = 0;
    for (let d = 0; d < 30; d++) for (let r = 0; r < 40; r++) {
      const at = Date.UTC(2026, 0, 1) + d * 86_400_000 + r * 1000;
      q.push({ idem: `s${i}`, at, type: "session", payload: { durationMs: 1000 + r } });
      q.push({ idem: `k${i}`, at, type: "stat", payload: { id: "wins", value: 1 } });
      q.push({ idem: `b${i}`, at, type: "score", payload: { lb: "score", value: i } });
      i++;
    }
    const { queue, lost } = relieve(q, { mergeCap: (id) => (id === "wins" ? 1 : false), agg: () => "sum", boardSort: () => "desc" }, Date.now());
    expect(lost).toBe(false);
    const sess = queue.filter((e) => e.type === "sessions") as Extract<SyncEvent, { type: "sessions" }>[];
    expect(sess).toHaveLength(30); // one roll-up per client day
    expect(sess.reduce((a, e) => a + e.payload.count, 0)).toBe(1200);
    expect(sess.reduce((a, e) => a + e.payload.durationMs, 0)).toBe(30 * Array.from({ length: 40 }, (_, r) => 1000 + r).reduce((a, b) => a + b));
    expect(sess[0].payload.longestMs).toBe(1039);
    const wins = queue.filter((e) => e.type === "stat") as Extract<SyncEvent, { type: "stat" }>[];
    expect(wins).toHaveLength(1);
    expect(wins[0].payload).toMatchObject({ value: 1200, n: 1200 });
    const scores = queue.filter((e) => e.type === "score") as Extract<SyncEvent, { type: "score" }>[];
    expect(scores.map((e) => e.payload.value)).toEqual([1199]);
  });

  it("never touches sent events and keeps accounts apart", () => {
    const q: SyncEvent[] = [
      { idem: "a", at: 1, type: "session", payload: { durationMs: 5 }, sent: true, acct: "x" },
      { idem: "b", at: 1, type: "session", payload: { durationMs: 5 }, acct: "x" },
      { idem: "c", at: 1, type: "session", payload: { durationMs: 5 }, acct: "y" },
      { idem: "d", at: 1, type: "session", payload: { durationMs: 5 }, acct: "y" },
    ];
    const { queue } = relieve(q, { mergeCap: () => false }, 0);
    expect(queue[0]).toBe(q[0]);
    const rolls = queue.filter((e) => !e.sent);
    expect(rolls.map((e) => [e.acct, e.type === "sessions" ? e.payload.count : 1])).toEqual([["x", 1], ["y", 2]]);
  });
});
