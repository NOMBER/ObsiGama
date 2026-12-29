// SDK 0.2.1: reliable operations (RunResult.opId). Fault injection on the state file, lost responses, restarts,
// concurrency, conflicts, retention, roll-ups and key limits. A small server model dedups by (user, idem) like ingest_log.
import { describe, expect, it, vi } from "vitest";
import { DONE_OP_KEEP_MS, MAX_DONE_OPS, SClient } from "../src/client";
import type { GameManifest } from "../src/manifest";
import { FEATURE_BATCHED_EVENTS, type EventResult, type PlatformAPI, type PlatformStatus, type SubmitRequest, type SubmitResponse } from "../src/protocol";
import { ROLLUP_AT } from "../src/queue";
import { memoryStorage, twoFileStorage, type AdapterLike, type SdkStorage } from "../src/storage";
import { M } from "./fixtures";

const G: GameManifest = { ...M, stats: [...M.stats!, { id: "wins", agg: "sum", maxDelta: 1 }, { id: "pt", agg: "sum", maxDelta: 14_400_000 }] };
const CAP: Record<string, number> = { kills: 100, wins: 1, pt: 14_400_000, runs: 1_000_000 };

function fakeServer() {
  const seen = new Set<string>();
  const acct: Record<string, { runs: number; playMs: number; stats: Record<string, number>; idems: string[] }> = {};
  const get = (u: string) => (acct[u] ??= { runs: 0, playMs: 0, stats: {}, idems: [] });
  let maxIdem = 0;
  function apply(user: string, req: SubmitRequest): EventResult[] {
    const a = get(user);
    return req.events.map((e) => {
      maxIdem = Math.max(maxIdem, e.idem.length);
      if (e.idem.length > 64) return { idem: e.idem, status: "rejected" as const, reason: "malformed" };
      if ("ops" in (e as object)) throw new Error("local bookkeeping leaked to the wire");
      const k = user + "|" + e.idem;
      if (seen.has(k)) return { idem: e.idem, status: "duplicate" as const };
      seen.add(k); a.idems.push(e.idem);
      if (e.type === "session") { a.runs++; a.playMs += e.payload.durationMs; }
      else if (e.type === "sessions") { a.runs += e.payload.count; a.playMs += e.payload.durationMs; }
      else if (e.type === "stat" && typeof e.payload.value === "number" && CAP[e.payload.id]) {
        const n = Math.max(1, e.payload.n ?? 1);
        a.stats[e.payload.id] = (a.stats[e.payload.id] ?? 0) + Math.min(e.payload.value, CAP[e.payload.id] * n);
      }
      return { idem: e.idem, status: "accepted" as const };
    });
  }
  return { apply, get, seen, maxIdem: () => maxIdem };
}

function hub(srv: ReturnType<typeof fakeServer>, over: Partial<PlatformStatus> = {}) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "u1", username: "neo", accountKey: "srv:u1", ...over };
  const linked = new Set<string>(["srv:u1|test-game", "srv:u2|test-game"]);
  let mode: "ok" | "lost-response" | "offline" = "ok";
  const features: string[] = [];
  let hold: Promise<void> | null = null;
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama",
    get features() { return [...features]; },
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: (g) => linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async (r) => { linked.add(`${status.accountKey}|${r.gameId}`); return { ok: true as const, userId: status.userId! }; }),
    unlink: () => {},
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      if (mode === "offline") return { ok: false, error: "network", message: "offline" };
      if (req.accountKey && req.accountKey !== status.accountKey) return { ok: false, error: "signed-out" };
      const results = srv.apply(status.userId!, req);
      if (hold) await hold;
      if (mode === "lost-response") return { ok: false, error: "network", message: "response lost" };
      return { ok: true, results, unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  return { api, status, features, setMode: (m: typeof mode) => { mode = m; }, holdResponses: (p: Promise<void> | null) => { hold = p; } };
}

/** A state "file" that survives restarts; failures and crashes can be injected. */
function disk(initial: unknown = null) {
  let file: unknown = initial;
  let failing = 0;
  let writes = 0;
  const s: SdkStorage = {
    load: async () => (file == null ? null : JSON.parse(JSON.stringify(file))),
    save: async (st) => { writes++; if (failing > 0) { failing--; throw new Error("EIO: injected write error"); } file = JSON.parse(JSON.stringify(st)); },
  };
  return {
    s, failNext: (n = 1) => { failing = n; }, file: () => file as any, writes: () => writes,
    set: (f: unknown) => { file = JSON.parse(JSON.stringify(f)); },
  };
}

const plugin = { app: {}, manifest: { id: "test-game" } };
let clock = 1_800_000_000_000;
const now = () => clock;
async function client(storage: SdkStorage, h: ReturnType<typeof hub> | null) {
  return SClient.create({ plugin, manifest: G, storage, platform: () => h?.api ?? null, now, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
}
async function connected(storage: SdkStorage, h: ReturnType<typeof hub>) {
  const c = await client(storage, h);
  if (!c.isConnectEnabled()) await c.setConnect(true);
  return c;
}
const result = (op: string, kills = 3, ms = 60_000, extra: Record<string, unknown> = {}) =>
  ({ opId: op, at: 1_799_999_000_000, durationMs: ms, stats: { kills, wins: 1, pt: ms }, scores: { score: kills * 10 }, ...extra });
const sessionsIn = (file: any) => (file?.queue ?? []).filter((e: any) => e.type === "session" || e.type === "sessions");

describe("deterministic keys and stable order", () => {
  it("same operation → same keys in a fixed order, whatever the key order of the input", async () => {
    const d1 = disk(), d2 = disk();
    const a = await client(d1.s, null), b = await client(d2.s, null);
    await a.endRun({ opId: "hv:r1:final", stats: { wins: 1, kills: 2 }, scores: { time: 5, score: 9 }, achievements: ["nohit"] });
    await b.endRun({ opId: "hv:r1:final", stats: { kills: 2, wins: 1 }, scores: { score: 9, time: 5 }, achievements: ["nohit", "nohit"] });
    const k = (f: any) => f.queue.map((e: any) => `${e.idem}:${e.type}`);
    expect(k(d1.file())).toEqual(k(d2.file()));
    expect(k(d1.file())[0]).toBe("hv:r1:final#0:session");
  });

  it("two independent runs with identical results are both counted", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    expect((await c.endRun(result("hv:A:final"))).status).toBe("saved");
    expect((await c.endRun(result("hv:B:final"))).status).toBe("saved");
    expect(srv.get("u1")).toMatchObject({ runs: 2, stats: { kills: 6, wins: 2 } });
  });
});

describe("save durability (fault injection on obsigama-sync.json)", () => {
  it("write error: saved:false, the retry is not confirmed until a write really succeeds; one set of events", async () => {
    const d = disk(); const c = await client(d.s, null);
    d.failNext(2);
    const r1 = await c.endRun(result("hv:X:final"));
    expect(r1).toMatchObject({ status: "save-failed", saved: false, queued: true });
    expect(c.getOp("hv:X:final")).toMatchObject({ state: "save-failed", durable: false });
    const r2 = await c.endRun(result("hv:X:final")); // the op is in memory, but the disk still fails
    expect(r2).toMatchObject({ status: "save-failed", saved: false, duplicate: true, queued: false });
    expect(d.file()).toBeNull();
    const r3 = await c.endRun(result("hv:X:final"));
    expect(r3).toMatchObject({ status: "saved", saved: true, duplicate: true });
    expect(c.getOp("hv:X:final")).toMatchObject({ state: "queued", durable: true });
    expect(sessionsIn(d.file())).toHaveLength(1);
    expect(c.getStats().kills).toBe(3); // applied once
  });

  it("crash before the SDK write (memory lost): nothing on disk, the repeat after restart queues it exactly once", async () => {
    const d = disk();
    const c1 = await client(d.s, null);
    d.failNext();
    expect((await c1.endRun(result("hv:C:final"))).saved).toBe(false);
    const c2 = await client(d.s, null); // restart
    expect(c2.getOp("hv:C:final")).toBeNull();
    expect(await c2.endRun(result("hv:C:final"))).toMatchObject({ status: "saved", saved: true, duplicate: false });
    expect(sessionsIn(d.file())).toHaveLength(1);
    expect(c2.getStats().kills).toBe(3);
  });

  it("crash after the SDK write: after restart the repeat is a duplicate (no second set, no second stats)", async () => {
    const d = disk();
    const c1 = await client(d.s, null);
    await c1.endRun(result("hv:R:final"));
    const c2 = await client(d.s, null);
    expect(c2.getOp("hv:R:final")).toMatchObject({ state: "queued", durable: true });
    expect(await c2.endRun(result("hv:R:final"))).toMatchObject({ status: "saved", duplicate: true, saved: true, queued: false });
    expect(sessionsIn(d.file())).toHaveLength(1);
    expect(c2.getStats().kills).toBe(3);
  });

  it("a later successful write (any reason) makes an earlier failed operation durable", async () => {
    const d = disk(); const c = await client(d.s, null);
    d.failNext();
    await c.endRun(result("hv:L:final"));
    c.reportStat("kills", 1);
    await c.endRun(result("hv:M:final"));
    expect(c.getOp("hv:L:final")?.durable).toBe(true);
    expect(c.getOp("hv:M:final")?.durable).toBe(true);
  });

  it("nothing is sent while the state file cannot be written (the device could forget it)", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    d.failNext(6); // endRun write, its flush write, the retry write, then three sync attempts
    await c.endRun(result("hv:N:final"));
    expect(srv.get("u1").runs).toBe(0);
    expect(c.getStatus().lastError).toBe("local save failed");
    await c.endRun(result("hv:N:final")); // retry write still failing (5 failures injected)
    await c.syncNow();
    await c.syncNow();
    await c.syncNow();
    expect(srv.get("u1").runs).toBe(0);
    await c.syncNow(); // the disk works again
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 3 } });
    expect(c.getOp("hv:N:final")).toMatchObject({ state: "acknowledged", durable: true });
  });

  it("concurrent endRun with the same opId: one set of events, both see the same outcome", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    const [a, b, e] = await Promise.all([c.endRun(result("hv:P:final")), c.endRun(result("hv:P:final")), c.endRun(result("hv:P:final"))]);
    expect(a).toMatchObject({ status: "saved", duplicate: false });
    expect(b).toMatchObject({ status: "saved", duplicate: true, saved: true });
    expect(e).toMatchObject({ status: "saved", duplicate: true, saved: true });
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 3 } });
    expect(c.getStats().kills).toBe(3);
  });

  it("same opId with a different result: refused as a conflict, the stored operation is not changed", async () => {
    const d = disk(); const c = await client(d.s, null);
    await c.endRun(result("hv:Q:final", 3));
    const before = JSON.stringify(d.file());
    for (const other of [result("hv:Q:final", 4), result("hv:Q:final", 3, 61_000), result("hv:Q:final", 3, 60_000, { acct: "srv:u2" }), result("hv:Q:final", 3, 60_000, { at: 5 })]) {
      expect(await c.endRun(other)).toMatchObject({ status: "conflict", conflict: true, saved: false, queued: false });
    }
    expect(JSON.stringify(d.file())).toBe(before);
    expect(c.getStats().kills).toBe(3);
  });
});

describe("server acknowledgement, restarts during sync", () => {
  it("lost ack: the resend carries the same keys, the server counts once, the op becomes acknowledged", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    h.setMode("lost-response");
    await c.endRun(result("hv:K:final"));
    expect(c.getOp("hv:K:final")?.state).toBe("queued");
    h.setMode("ok");
    await c.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 3, wins: 1 } });
    expect(c.getOp("hv:K:final")?.state).toBe("acknowledged");
  });

  it("restart while a batch is in flight: the new process resends the same keys, counted once; a game repeat is a duplicate", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c1 = await connected(d.s, h);
    let release!: () => void;
    h.holdResponses(new Promise<void>((r) => { release = r; }));
    void c1.endRun(result("hv:S:final"));
    await vi.waitFor(() => expect(srv.get("u1").runs).toBe(1)); // the server applied it, the response never comes back
    c1.destroy(); // Obsidian closes
    h.holdResponses(null);
    const c2 = await connected(d.s, h);
    await c2.syncNow();
    expect((await c2.endRun(result("hv:S:final"))).duplicate).toBe(true);
    await c2.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 3 } });
    expect(c2.getOp("hv:S:final")?.state).toBe("acknowledged");
    release();
  });

  it("an older state file restored by hand: the repeat uses the same keys and the server answers duplicate", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c1 = await connected(d.s, h);
    const old = JSON.parse(JSON.stringify(d.file()));
    await c1.endRun(result("hv:B1:final"));
    expect(srv.get("u1").runs).toBe(1);
    c1.destroy();
    d.set(old); // e.g. a vault backup restored: the operation is unknown to this device again
    const c2 = await connected(d.s, h);
    expect(c2.getOp("hv:B1:final")).toBeNull();
    await c2.endRun(result("hv:B1:final"));
    expect(srv.get("u1")).toMatchObject({ runs: 1, stats: { kills: 3 } }); // within the server's key retention
  });

  it("crash in the middle of a write (.bak written, main file torn): the newer .bak loads and keeps the operation", async () => {
    const files = new Map<string, string>();
    let tear = false;
    const ad: AdapterLike = {
      exists: async (p) => files.has(p),
      read: async (p) => files.get(p)!,
      write: async (p, t) => { if (tear && !p.endsWith(".bak")) { files.set(p, t.slice(0, 10)); throw new Error("crash"); } files.set(p, t); },
    };
    const c1 = await client(twoFileStorage(ad, "x/obsigama-sync.json"), null);
    await c1.endRun(result("hv:T0:final"));
    tear = true;
    expect((await c1.endRun(result("hv:T:final"))).saved).toBe(false); // not confirmed …
    tear = false;
    const c2 = await client(twoFileStorage(ad, "x/obsigama-sync.json"), null);
    expect(c2.getOp("hv:T:final")?.durable).toBe(true); // … but it did reach the .bak copy
    expect((await c2.endRun(result("hv:T:final"))).duplicate).toBe(true);
  });
});

describe("ownership", () => {
  it("a repeated operation keeps the account it was prepared for, even after an account switch", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c1 = await connected(d.s, h);
    const acct = c1.accountForNewEvents();
    expect(acct).toBe("srv:u1");
    d.failNext(2); // the endRun write and the write before sending fail
    await c1.endRun(result("hv:O:final", 3, 30_000, { acct }));
    expect(srv.get("u1").runs).toBe(0);
    // crash: the memory of c1 is gone (no further writes)
    h.status.userId = "u2"; h.status.accountKey = "srv:u2"; h.status.username = "trin"; // B signs in
    const c2 = await connected(d.s, h);
    await c2.endRun(result("hv:O:final", 3, 30_000, { acct })); // recovery repeats the journaled payload
    await c2.syncNow();
    expect(srv.get("u2").runs).toBe(0); // never sent to B
    expect(d.file().queue.filter((e: any) => e.type === "session").map((e: any) => e.acct)).toEqual(["srv:u1"]);
    h.status.userId = "u1"; h.status.accountKey = "srv:u1"; // A again
    await c2.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1, playMs: 30_000 });
  });

  it("acct null keeps the result unassigned", async () => {
    const d = disk(); const h = hub(fakeServer());
    const c = await connected(d.s, h);
    await c.endRun(result("hv:U:final", 1, 1000, { acct: null }));
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
  });
});

describe("retention of operation ids, long offline, roll-ups", () => {
  it(">500 (and >1000) operations after an unfinished one: the pending op is kept until sent, repeats stay duplicates", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    h.setMode("offline");
    await c.endRun(result("hv:FIRST:final", 1, 1000));
    for (let i = 0; i < 1200; i++) await c.endRun(result(`hv:r${i}:final`, 1, 1000));
    expect(d.file().queue.length).toBeLessThanOrEqual(2000);
    expect(d.file().queue.length).toBeLessThan(1201 * 4); // rolled up
    expect(c.getOp("hv:FIRST:final")?.state).toBe("queued");
    expect((await c.endRun(result("hv:FIRST:final", 1, 1000))).duplicate).toBe(true);
    h.setMode("ok"); h.features.push(FEATURE_BATCHED_EVENTS);
    for (let i = 0; i < 20 && c.getStatus().pending; i++) await c.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 1201, playMs: 1_201_000, stats: { kills: 1201, wins: 1201 } });
    expect(c.getOp("hv:FIRST:final")?.state).toBe("acknowledged");
    // all 1201 are kept: younger than DONE_OP_KEEP_MS
    expect(Object.keys(d.file().ops)).toHaveLength(1201);
    // 31 days later, completed old ops beyond the newest MAX_DONE_OPS are removed, never a queued one
    clock += DONE_OP_KEEP_MS + 86_400_000;
    h.setMode("offline");
    await c.endRun(result("hv:late:final", 1, 1000));
    const ids = Object.keys(d.file().ops);
    expect(ids).toHaveLength(MAX_DONE_OPS);
    expect(ids).toContain("hv:late:final");
    expect(ids).not.toContain("hv:FIRST:final");
  }, 120_000);

  it("roll-ups keep the operation ids of merged events; the op counts as queued until its merged event is acknowledged", async () => {
    const d = disk(); const c = await client(d.s, null);
    for (let i = 0; i < ROLLUP_AT + 20; i++) await c.endRun(result(`hv:q${i}:final`, 1, 1000));
    const merged = d.file().queue.find((e: any) => e.type === "sessions");
    expect(merged.ops.length).toBeGreaterThan(1);
    expect(c.getOp("hv:q0:final")?.state).toBe("queued");
  }, 60_000);

  it("long offline without a batched hub: roll-ups are split, all keys ≤ 64 chars (48-char opIds), counted exactly once", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    h.setMode("offline");
    const id = (i: number) => `hv:${String(i).padStart(4, "0")}${"x".repeat(39)}:f`;
    expect(id(1)).toHaveLength(48);
    for (let i = 0; i < 700; i++) await c.endRun({ ...result(id(i), 100, 1000), stats: { kills: 100, wins: 1, pt: 1000 } });
    h.setMode("ok");
    for (let i = 0; i < 40 && c.getStatus().pending; i++) await c.syncNow();
    expect(srv.get("u1")).toMatchObject({ runs: 700, playMs: 700_000, stats: { kills: 70_000, wins: 700 } });
    expect(srv.maxIdem()).toBeLessThanOrEqual(64);
    expect(c.getOp(id(0))?.state).toBe("acknowledged");
  }, 120_000);

  it("an opId longer than 48 characters is refused (ignored, random keys) so derived keys always fit 64", async () => {
    const d = disk(); const c = await client(d.s, null);
    await c.endRun({ opId: "x".repeat(49), durationMs: 1 });
    expect(Object.keys(d.file().ops)).toHaveLength(0);
  });
});

describe("compatibility", () => {
  it("without opId: as 0.2.0 (random keys, no dedup), result reports the save", async () => {
    const srv = fakeServer(); const h = hub(srv); const d = disk();
    const c = await connected(d.s, h);
    expect(await c.endRun({ durationMs: 1000 })).toMatchObject({ status: "saved", saved: true, queued: true });
    await c.endRun({ durationMs: 1000 });
    expect(srv.get("u1").runs).toBe(2);
  });

  it("loads 0.2.0 state files (no ops) with a queue, and the unpublished draft format (ops as a list)", async () => {
    const old = { v: 1, connect: false, stats: { kills: 4 }, queue: [{ idem: "abc", at: 1, type: "session", acct: null, payload: { durationMs: 5 } }] };
    const c = await client(memoryStorage(old), null);
    expect(c.getStats().kills).toBe(4);
    expect(c.getOp("x")).toBeNull();
    await c.endRun(result("hv:new:final"));
    expect(c.getOp("hv:new:final")?.durable).toBe(true);
    const draft = await client(memoryStorage({ v: 1, ops: ["hv:d:final"] }), null);
    expect(draft.hasOp("hv:d:final")).toBe(true);
    expect((await draft.endRun(result("hv:d:final"))).duplicate).toBe(true);
  });
});
