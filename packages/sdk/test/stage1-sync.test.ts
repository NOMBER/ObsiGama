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
    });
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
    // the player explicitly allows the game for u2: ObsiGama is told this imports local progress
    await c.syncNow();
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ importLocal: true }));
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    // runs made while the game was allowed for u1 stay u1's, even if u2 was signed in when they were played;
    // u2 gets only the confirmed import of local totals (snapshot), no runs of u1
    expect(srv.get("u2").runs).toBe(0);
    expect(srv.get("u2").stats.kills).toBe(5);
    expect(h.requests.filter((r) => r.events.some((e) => e.type === "session")).length).toBe(0);
    // back to u1 (consent again, because this device was last linked to u2): u1's parked runs go to u1
    Object.assign(h.status, { userId: "u1", username: "neo", accountKey: "srv:u1" });
    expect(c.getStatus().state).toBe("needs-link");
    await c.syncNow();
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.get("u1").runs).toBe(2);
    expect(srv.get("u1").stats.kills).toBe(5);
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
