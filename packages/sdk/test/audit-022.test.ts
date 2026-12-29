// SDK 0.2.2 (Stage IV-A.5E audit): each test reproduced a defect of 0.2.1 and now guards its fix.
import { describe, expect, it, vi } from "vitest";
import { SClient, foreignExclusions } from "../src/client";
import type { PlatformAPI, PlatformStatus, SubmitRequest, SubmitResponse, SyncEvent } from "../src/protocol";
import { memoryStorage, type SdkStorage } from "../src/storage";
import { snapshotPayload, emptyState } from "../src/state";
import { M } from "./fixtures";

const plugin = { app: {}, manifest: { id: "test-game" } };
const clock = { t: 1_800_000_000_000 };
const now = () => clock.t;

function hub(over: Partial<PlatformStatus> = {}) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "u1", username: "a", accountKey: "srv:u1", ...over };
  const linked = new Set<string>(["srv:u1|test-game"]);
  const requests: { acct: string; events: SyncEvent[] }[] = [];
  let unlocked: string[] = [];
  let during: (() => void) | null = null;
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama", features: [],
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: (g) => linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async (r) => { linked.add(`${status.accountKey}|${r.gameId}`); return { ok: true as const, userId: status.userId! }; }),
    unlink: () => {},
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      requests.push({ acct: status.accountKey!, events: JSON.parse(JSON.stringify(req.events)) });
      during?.(); during = null;
      return { ok: true, results: req.events.map((e) => ({ idem: e.idem, status: "accepted" as const })), unlocked, badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  return { api, status, requests, linked, setUnlocked: (u: string[]) => { unlocked = u; }, onSubmit: (f: () => void) => { during = f; } };
}
async function client(storage: SdkStorage, h: ReturnType<typeof hub> | null) {
  return SClient.create({ plugin, manifest: M, storage, platform: () => h?.api ?? null, now, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
}
const snapshots = (h: ReturnType<typeof hub>, acct: string) =>
  h.requests.filter((r) => r.acct === acct).flatMap((r) => r.events).filter((e) => e.type === "snapshot") as Extract<SyncEvent, { type: "snapshot" }>[];

describe("E2: <opId>#n does not depend on the current local state", () => {
  it("an achievement already unlocked on this device does not shift the keys of the others", async () => {
    const fresh = memoryStorage(), restored = memoryStorage();
    const a = await client(fresh, null), b = await client(restored, null);
    b.unlockAchievement("first"); // e.g. a state restored from a copy where this was already unlocked
    const r = { opId: "hv:r9:final", at: 1_799_000_000_000, durationMs: 1000, stats: { kills: 1 }, achievements: ["first", "nohit"] };
    await a.endRun(r); await b.endRun(r);
    const idemOf = async (s: SdkStorage, id: string) => ((await s.load()) as any).queue.find((e: any) => e.type === "achievement" && e.payload.id === id)?.idem;
    // 0.2.1 gave "nohit" #2 on one device and #3 on the other: the server would have taken #2 as a duplicate of "first"
    expect(await idemOf(restored, "nohit")).toBe(await idemOf(fresh, "nohit"));
    expect(await idemOf(fresh, "nohit")).toBe("hv:r9:final#3");
  });
  it("a stat the manifest refuses keeps its position", async () => {
    const s = memoryStorage(); const c = await client(s, null);
    await c.endRun({ opId: "op:1", durationMs: 1, stats: { aaa_unknown: 5, kills: 2 } });
    const q = ((await s.load()) as any).queue;
    expect(q.map((e: any) => e.idem)).toEqual(["op:1#0", "op:1#2"]);
  });
});

describe("E1: a snapshot never carries results that belong to another account or to none", () => {
  it("A → B (not allowed) → A, then the sync toggle off/on: B's run, achievement and best are not in A's snapshot", async () => {
    const h = hub(); const s = memoryStorage(); const c = await client(s, h);
    await c.setConnect(true);
    await c.endRun({ durationMs: 1000, stats: { kills: 2 }, scores: { score: 100 } }); // A
    clock.t += 1000;
    Object.assign(h.status, { userId: "u2", accountKey: "srv:u2" }); // B signed in, game not allowed for B
    await c.endRun({ durationMs: 1000, stats: { kills: 7, best_wave: 40 }, scores: { score: 999 }, achievements: ["nohit"] });
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
    clock.t += 1000;
    Object.assign(h.status, { userId: "u1", accountKey: "srv:u1" }); // A again
    await c.setConnect(false); await c.setConnect(true); // 0.2.1: the new snapshot carried B's results into A
    const snap = snapshots(h, "srv:u1").at(-1)!;
    expect(snap.payload.stats.kills).toBe(2);
    expect(snap.payload.stats.best_wave).toBeUndefined();
    expect(snap.payload.best.score).toBe(100); // SDK 0.2.3: A's own best (attributed to A); 999 is B's and is not in it
    expect(snap.payload.achievements.nohit).toBeUndefined();
    // B's results still wait, unassigned, for an explicit choice
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
  });
  it("results queued for another account are subtracted from a consented import, not counted twice", () => {
    const st = emptyState();
    st.stats = { kills: 10 };
    const q: SyncEvent[] = [{ idem: "x", at: 5, type: "stat", payload: { id: "kills", value: 4 }, acct: "srv:u1" }];
    const ex = foreignExclusions(q, "srv:u2");
    expect(ex.since).toBe(5);
    expect(snapshotPayload(st, M, { kills: 4 }, ex).stats.kills).toBe(6);
  });
  it("achievements the server unlocked are taken over only while that account is still signed in", async () => {
    const h = hub(); const c = await client(memoryStorage(), h);
    await c.setConnect(true);
    h.setUnlocked(["ten"]);
    h.onSubmit(() => Object.assign(h.status, { userId: "u2", accountKey: "srv:u2" }));
    await c.endRun({ durationMs: 1000, stats: { kills: 1 } });
    expect(c.getAchievements().ten).toBeUndefined();
  });
});
