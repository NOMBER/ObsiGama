// IV-A.6 H: account integrity. Allowing a game for an account is not an import of this device's local progress;
// the snapshot for an account carries only what belongs to it; "Import local progress" is a separate explicit choice.
// Reproduced on SDK 0.2.2 (B's profile got A's runs, kills, best scores and achievements after B allowed the game).
import { describe, expect, it, vi } from "vitest";
import { SClient } from "../src/client";
import type { GameManifest } from "../src/manifest";
import { type LinkRequest, type PlatformAPI, type PlatformStatus, type SubmitRequest, type SyncEvent } from "../src/protocol";
import { memoryStorage } from "../src/storage";
import { M } from "./fixtures";

const G: GameManifest = { ...M, stats: [...M.stats!, { id: "wins", agg: "sum", maxDelta: 1 }] };

function server() {
  const acct: Record<string, { runs: number; stats: Record<string, number>; best: number | null; ach: Set<string> }> = {};
  const get = (u: string) => (acct[u] ??= { runs: 0, stats: {}, best: null, ach: new Set() });
  const seen = new Set<string>();
  function apply(u: string, req: SubmitRequest) {
    const a = get(u);
    return req.events.map((e: SyncEvent) => {
      if (seen.has(u + e.idem)) return { idem: e.idem, status: "duplicate" as const };
      seen.add(u + e.idem);
      if (e.type === "session") a.runs++;
      else if (e.type === "stat" && typeof e.payload.value === "number") {
        a.stats[e.payload.id] = e.payload.id === "best_wave" ? Math.max(a.stats[e.payload.id] ?? 0, e.payload.value) : (a.stats[e.payload.id] ?? 0) + e.payload.value;
      } else if (e.type === "score") a.best = Math.max(a.best ?? -Infinity, e.payload.value);
      else if (e.type === "achievement") a.ach.add(e.payload.id);
      else if (e.type === "snapshot") {
        for (const [id, v] of Object.entries(e.payload.stats)) if (typeof v === "number") a.stats[id] = Math.max(a.stats[id] ?? 0, v);
        for (const v of Object.values(e.payload.best)) a.best = Math.max(a.best ?? -Infinity, v);
        for (const id of Object.keys(e.payload.achievements)) a.ach.add(id);
      }
      return { idem: e.idem, status: "accepted" as const };
    });
  }
  return { get, apply };
}

type Choice = { importLocal?: boolean; assignUnassigned?: boolean } | "deny";
function hub(srv: ReturnType<typeof server>, choices: boolean) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "a", username: "alice", accountKey: "srv:a" };
  const linked = new Set<string>();
  let next: Choice = {};
  let duringDialog: (() => void) | null = null;
  const sent: { auth: string; events: SyncEvent[] }[] = [];
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama",
    get features() { return choices ? ["link-choices"] : []; },
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: (g) => linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async (r: LinkRequest) => {
      const key = status.accountKey; const uid = status.userId!;
      duringDialog?.(); duringDialog = null;
      if (next === "deny") return { ok: false as const, error: "denied" as const };
      linked.add(`${key}|${r.gameId}`);
      return choices ? { ok: true as const, userId: uid, importLocal: next.importLocal === true, assignUnassigned: next.assignUnassigned === true } : { ok: true as const, userId: uid };
    }),
    unlink: (g) => linked.delete(`${status.accountKey}|${g}`),
    submit: vi.fn(async (req: SubmitRequest) => {
      if (!status.signedIn || !status.enabled) return { ok: false as const, error: "signed-out" as const };
      sent.push({ auth: status.accountKey!, events: JSON.parse(JSON.stringify(req.events)) });
      return { ok: true as const, results: srv.apply(status.userId!, req), unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  const as = (u: string) => Object.assign(status, { signedIn: true, userId: u, username: u, accountKey: "srv:" + u });
  return { api, status, sent, as, choose: (c: Choice) => { next = c; }, onDialog: (f: () => void) => { duringDialog = f; },
    signOut: () => Object.assign(status, { signedIn: false, userId: null, username: null, accountKey: null }) };
}
const plugin = { app: {}, manifest: { id: "test-game" } };
const mk = (h: ReturnType<typeof hub>, st = memoryStorage()) =>
  SClient.create({ plugin, manifest: G, storage: st, platform: () => h.api, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
const play = (c: SClient, kills: number, score?: number, ach?: string[]) =>
  c.endRun({ durationMs: 60_000, stats: { kills, wins: 1, best_wave: kills }, scores: score != null ? { score } : undefined, achievements: ach });

/** A plays and syncs on this device, signs out, B signs in on the same device (restart), B allows the game. */
async function aThenB(choices: boolean) {
  const srv = server(); const h = hub(srv, choices); const st = memoryStorage();
  let c = await mk(h, st);
  await c.setConnect(true);
  await play(c, 7, 100, ["nohit"]); await play(c, 5);
  expect(srv.get("a")).toMatchObject({ runs: 2, stats: { kills: 12 } });
  h.signOut(); c.destroy();
  h.as("b");
  c = await mk(h, st); // Obsidian restarted with B signed in
  return { srv, h, st, c };
}

for (const choices of [false, true]) {
  describe(`account switch on one device (${choices ? "hub with link-choices" : "older hub"})`, () => {
    it("B allowing the game gets none of A's progress (0.2.2: B got A's 12 kills, best 100 and 'nohit')", async () => {
      const { srv, h, c } = await aThenB(choices);
      h.choose({});
      await c.syncNow();
      expect(srv.get("b")).toEqual({ runs: 0, stats: {}, best: null, ach: new Set() });
      await play(c, 1);
      expect(srv.get("b")).toMatchObject({ runs: 1, stats: { kills: 1, wins: 1, best_wave: 1 }, best: null });
      expect(srv.get("b").ach.size).toBe(0);
      // A's own account is untouched
      expect(srv.get("a")).toMatchObject({ runs: 2, stats: { kills: 12 } });
      // local menus still show this device's totals
      expect(c.getStats().kills).toBe(13);
    });

    it("toggle off/on and restarts for B never send A's totals", async () => {
      const { srv, h, st, c } = await aThenB(choices);
      await c.syncNow(); await play(c, 2);
      await c.setConnect(false); await c.setConnect(true);
      c.destroy(); const c2 = await mk(h, st); await c2.flush(); await c2.syncNow();
      expect(srv.get("b").stats.kills).toBe(2);
      expect(srv.get("b").best).toBeNull();
      // back to A: A keeps its own totals and B's run does not go to A
      h.as("a"); await c2.syncNow();
      expect(srv.get("a")).toMatchObject({ runs: 2, stats: { kills: 12 } });
    });
  });
}

describe("explicit import of local progress (hub with link-choices)", () => {
  it("the consent dialog's import choice imports A's device totals into B only when chosen", async () => {
    const { srv, h, c } = await aThenB(true);
    h.choose({ importLocal: true });
    await c.syncNow();
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ intent: "connect", importable: { stats: 3, best: 1, achievements: 3 } }));
    expect(srv.get("b")).toMatchObject({ runs: 0, stats: { kills: 12, best_wave: 7 }, best: 100 });
    expect(srv.get("b").ach.has("nohit")).toBe(true);
    expect(c.getStatus().importable).toBe(0);
  });

  it("'Import local progress' is a separate action that names the intent; nothing happens on deny", async () => {
    const { srv, h, c } = await aThenB(true);
    await c.syncNow(); // connect without import
    expect(c.getStatus().importable).toBeGreaterThan(0);
    h.choose("deny");
    expect(await c.importLocalProgress()).toBe(false);
    expect(srv.get("b").stats).toEqual({});
    h.choose({ importLocal: true });
    expect(await c.importLocalProgress()).toBe(true);
    expect(h.api.requestLink).toHaveBeenLastCalledWith(expect.objectContaining({ intent: "import", importLocal: true }));
    expect(srv.get("b")).toMatchObject({ stats: { kills: 12 }, best: 100 });
    expect(c.getStatus().importedAt).not.toBeNull();
  });

  it("an account switch while the import dialog is open imports nothing", async () => {
    const { srv, h, c } = await aThenB(true);
    await c.syncNow();
    h.choose({ importLocal: true });
    h.onDialog(() => h.as("c"));
    expect(await c.importLocalProgress()).toBe(false);
    expect(srv.get("b").stats).toEqual({});
    expect(srv.get("c").stats).toEqual({});
  });

  it("older hub: importLocalProgress() refuses (no dialog that names the import)", async () => {
    const { h, c } = await aThenB(false);
    await c.syncNow();
    expect(await c.importLocalProgress()).toBe(false);
  });

  it("unassigned results: added only when the player chooses so; then they are B's", async () => {
    const srv = server(); const h = hub(srv, true); const c = await mk(h);
    await c.setConnect(true); await play(c, 4);
    h.as("b"); await play(c, 9, 50); // not allowed for B yet: unassigned
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
    h.choose({}); await c.syncNow();
    expect(srv.get("b").stats).toEqual({});
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
    await c.assignUnassigned();
    expect(srv.get("b")).toMatchObject({ runs: 1, stats: { kills: 9 }, best: 50 });
    expect(srv.get("a")).toMatchObject({ runs: 1, stats: { kills: 4 } });
  });
});

describe("migration from 0.2.2 state", () => {
  it("no owner is guessed: queued results stay with their account, device totals are not sent", async () => {
    const st = memoryStorage();
    const at = 1_790_000_000_000;
    await st.save({
      v: 1, connect: true, linkedUserId: "srv:a", snapshotFor: null, stats: { kills: 40, wins: 3 }, statAt: { kills: at, wins: at },
      achievements: { nohit: at }, best: { score: { value: 300, at } }, seq: 1, nextAt: 0, attempts: 0, linkDenied: false,
      lastSyncAt: null, lastError: null, server: {}, ops: {},
      queue: [{ idem: "x1", at, type: "stat", acct: "srv:a", payload: { id: "kills", value: 2 } }],
    } as any);
    const srv = server(); const h = hub(srv, true);
    const c = await mk(h, st);
    await c.syncNow();
    expect(srv.get("a")).toMatchObject({ stats: { kills: 2 }, best: null });
    expect(c.getStats().kills).toBe(40); // nothing of the device's data is deleted
    expect(c.getStatus().importable).toBeGreaterThan(0); // the player can still import it explicitly
  });
});

describe("game-sync handle (Library 'Sync now')", () => {
  it("registers a narrow handle; its syncNow is the game's own sync; unregistered on destroy", async () => {
    const srv = server(); const h = hub(srv, true);
    let handle: any = null; let offCalls = 0;
    (h.api as any).registerGameSync = (x: any) => { handle = x; return () => { offCalls++; handle = null; }; };
    const c = await mk(h);
    expect(handle).toMatchObject({ gameId: G.gameId, pluginId: G.pluginId, sdkVersion: "0.2.4" });
    expect(Object.keys(handle).sort()).toEqual(["gameId", "onStatus", "pluginId", "sdkVersion", "status", "syncNow"]);
    expect(handle.status().state).toBe("off");
    expect((await handle.syncNow()).state).toBe("off"); // sync off: nothing is sent, no false success
    await c.setConnect(true); h.status.enabled = false; await play(c, 3); h.status.enabled = true;
    const seen: string[] = []; handle.onStatus((s: any) => seen.push(s.state));
    expect(handle.status().state).toBe("pending");
    expect((await handle.syncNow()).state).toBe("synced");
    expect(srv.get("a").stats.kills).toBe(3);
    expect(seen).toContain("synced");
    c.destroy();
    expect(offCalls).toBe(1);
  });
});


  it("SDK 0.2.4: account B can independently earn an achievement account A already earned on this device", async () => {
    const srv = server();
    const h = hub(srv, true);
    const M2: GameManifest = {
      ...G,
      achievements: [
        ...(G.achievements ?? []),
        { id: "claim1", name: "Claim 1", rule: { claim: true } },
        { id: "claim2", name: "Claim 2", rule: { claim: true } },
      ],
    };
    const c = await SClient.create({ plugin, manifest: M2, storage: memoryStorage(), platform: () => h.api, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
    await c.setConnect(true);
    await c.endRun({ durationMs: 1000, stats: { kills: 1 }, achievements: ["claim1"] });
    c.unlockAchievement("claim2");
    await c.syncNow();
    expect([...srv.get("a").ach].sort()).toEqual(["claim1", "claim2"]);

    // Switch to B without importing A's progress
    h.as("b");
    await c.syncNow();
    expect([...srv.get("b").ach]).toEqual([]);

    // B plays and independently earns the same achievements on the same device
    await c.endRun({ durationMs: 2000, stats: { kills: 1 }, achievements: ["claim1"] });
    c.unlockAchievement("claim2");
    await c.syncNow();
    expect([...srv.get("b").ach].sort()).toEqual(["claim1", "claim2"]);

    // A second run for B with the same achievement does not re-send it
    const beforeCount = h.sent.filter((b) => b.auth === "srv:b").flatMap((b) => b.events).filter((e) => e.type === "achievement").length;
    await c.endRun({ durationMs: 1000, stats: { kills: 1 }, achievements: ["claim1"] });
    await c.syncNow();
    const afterCount = h.sent.filter((b) => b.auth === "srv:b").flatMap((b) => b.events).filter((e) => e.type === "achievement").length;
    expect(afterCount).toBe(beforeCount);
    c.destroy();
  });
