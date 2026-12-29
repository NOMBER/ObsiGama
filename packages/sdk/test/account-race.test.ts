// Owner review (PR #1, t60u): results prepared for account A must never be sent with account B's auth, also when
// the account or server changes while the state is being saved (persist) or while a request is in flight.
// Deterministic: persist() and submit() are held by promises the test releases; no timers, no sleeps.
import { describe, expect, it, vi } from "vitest";
import { SClient } from "../src/client";
import type { GameManifest } from "../src/manifest";
import type { EventResult, PlatformAPI, PlatformStatus, SubmitRequest, SubmitResponse, SyncEvent } from "../src/protocol";
import type { SdkStorage } from "../src/storage";
import { M } from "./fixtures";

const G: GameManifest = { ...M, stats: [...M.stats!, { id: "wins", agg: "sum", maxDelta: 1 }] };

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
}
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

/** Storage whose n-th next save() can be held (endRun saves first, flushOnce saves again right before submit()). */
function heldStorage() {
  let data: unknown = null;
  let hold: { left: number; g: ReturnType<typeof gate> } | null = null;
  let saves = 0;
  const st: SdkStorage & { hold(nth: number): ReturnType<typeof gate>; saves(): number } = {
    load: async () => data,
    save: async (d) => {
      saves++;
      const h = hold;
      if (h && --h.left === 0) { hold = null; await h.g.p; }
      data = d;
    },
    hold: (nth) => { const g = gate(); hold = { left: nth, g }; return g; },
    saves: () => saves,
  };
  return st;
}

/** Server: per-account totals, idempotent by (account, idem), like ingest_batch(_v2). */
function server() {
  const seen = new Set<string>();
  const acct: Record<string, { runs: number; kills: number }> = {};
  const get = (k: string) => (acct[k] ??= { runs: 0, kills: 0 });
  const apply = (k: string, events: SyncEvent[]): EventResult[] => events.map((e) => {
    if (seen.has(k + "|" + e.idem)) return { idem: e.idem, status: "duplicate" as const };
    seen.add(k + "|" + e.idem);
    const a = get(k);
    if (e.type === "session") a.runs++;
    else if (e.type === "stat" && e.payload.id === "kills" && typeof e.payload.value === "number") a.kills += e.payload.value;
    else if (e.type === "snapshot" && typeof e.payload.stats.kills === "number") a.kills = Math.max(a.kills, e.payload.stats.kills);
    return { idem: e.idem, status: "accepted" as const };
  });
  return { apply, get };
}

/**
 * Hub model. `checksAccountKey` = hub 1.2.0 with this fix (verifies SubmitRequest.accountKey and pins the auth of
 * the account that was checked); false = a hub that only looks at the account signed in now (1.1.0 / 0.1.x contract).
 * Auth is read when the request leaves, like supabase-js reads the session token per request.
 */
function hub(srv: ReturnType<typeof server>, checksAccountKey: boolean) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "a", username: "alice", accountKey: "s1:a" };
  const linked = new Set<string>(["s1:a|test-game", "s1:b|test-game", "s2:a|test-game"]); // A, B, and A on server 2
  const sent: { auth: string; events: SyncEvent[] }[] = [];
  let holdSubmit: ReturnType<typeof gate> | null = null;
  let loseResponse = false;
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama", features: [],
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: (g) => linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async () => ({ ok: true as const, userId: status.userId! })),
    unlink: () => {},
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      if (!linked.has(`${status.accountKey}|${req.gameId}`)) return { ok: false, error: "not-linked" };
      if (checksAccountKey && req.accountKey !== undefined && req.accountKey !== status.accountKey) {
        return { ok: false, error: "signed-out", message: "account changed" };
      }
      const pinned = status.accountKey!; // the fixed hub pins this auth for the whole request
      const h = holdSubmit; holdSubmit = null;
      if (h) await h.p; // request in flight
      const auth = checksAccountKey ? pinned : status.accountKey!;
      sent.push({ auth, events: req.events });
      const results = srv.apply(auth, req.events);
      if (loseResponse) { loseResponse = false; return { ok: false, error: "network", message: "response lost" }; }
      return { ok: true, results, unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  return {
    api, status, sent,
    switchTo(k: "a" | "b", server = "s1") { Object.assign(status, { userId: k, username: k === "a" ? "alice" : "bob", accountKey: `${server}:${k}` }); },
    holdSubmit: () => (holdSubmit = gate()),
    loseNextResponse: () => { loseResponse = true; },
  };
}

const plugin = { app: {}, manifest: { id: "test-game" } };
async function linkedClient(h: ReturnType<typeof hub>, st = heldStorage()) {
  const c = await SClient.create({ plugin, manifest: G, storage: st, platform: () => h.api, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
  await c.setConnect(true); // links A (SDK 0.2.3: nothing attributed to A yet, so no snapshot is sent)
  return { c, st };
}
const sentTo = (h: ReturnType<typeof hub>, k: string) => h.sent.filter((s) => s.auth === k).flatMap((s) => s.events);

for (const checksAccountKey of [true, false]) {
  describe(`account switch during a sync (${checksAccountKey ? "hub verifies accountKey" : "hub without the check"})`, () => {
    it("A's batch is not sent when the player switches to B while the state is being saved", async () => {
      const srv = server();
      const h = hub(srv, checksAccountKey);
      const { c, st } = await linkedClient(h);
      const before = (h.api.submit as ReturnType<typeof vi.fn>).mock.calls.length;
      const saving = st.hold(2);             // 1st: endRun's save; 2nd: flushOnce's save right before submit()
      const done = c.endRun({ durationMs: 1000, stats: { kills: 3, wins: 1 } });
      await tick(40);
      expect(h.api.submit).toHaveBeenCalledTimes(before); // the batch for A is taken, submit() not called yet
      h.switchTo("b");                        // B signs in; the game is allowed for B too
      saving.open();
      await done; await c.flush(); await tick(20);
      expect(sentTo(h, "s1:b")).toEqual([]);  // never with B's auth
      expect(srv.get("s1:b")).toEqual({ runs: 0, kills: 0 });
      expect(h.sent.length).toBe(0); // SDK 0.2.3: nothing sent before (0.2.2 sent an empty backfill snapshot)
      // back to A: the run goes to A exactly once
      h.switchTo("a");
      await c.syncNow();
      expect(srv.get("s1:a").runs).toBe(1);
      expect(srv.get("s1:a").kills).toBe(3);
      expect(c.getStatus().pending).toBe(0);
    });

    it("a server switch during the save is treated the same (same user id, other server)", async () => {
      const srv = server();
      const h = hub(srv, checksAccountKey);
      const { c, st } = await linkedClient(h);
      const before = (h.api.submit as ReturnType<typeof vi.fn>).mock.calls.length;
      const saving = st.hold(2);
      const done = c.endRun({ durationMs: 1000, stats: { kills: 2 } });
      await tick(40);
      expect(h.api.submit).toHaveBeenCalledTimes(before);
      h.switchTo("a", "s2");
      saving.open();
      await done; await c.flush(); await tick(20);
      expect(sentTo(h, "s2:a")).toEqual([]);
      h.switchTo("a", "s1");
      await c.syncNow();
      expect(srv.get("s1:a")).toMatchObject({ runs: 1, kills: 2 });
    });
  });
}

describe("account switch while a request is in flight (hub verifies accountKey and pins auth)", () => {
  it("the in-flight request completes for A; the answer is applied to A's events only; nothing reaches B", async () => {
    const srv = server();
    const h = hub(srv, true);
    const { c } = await linkedClient(h);
    const inflight = h.holdSubmit();
    const done = c.endRun({ durationMs: 1000, stats: { kills: 4 } });
    await tick(40);
    h.switchTo("b");
    const second = c.endRun({ durationMs: 1000, stats: { kills: 100 } }); // a B-era run: unassigned, never sent
    inflight.open();
    await done; await second; await c.flush(); await tick(20);
    expect(srv.get("s1:a")).toMatchObject({ runs: 1, kills: 4 });
    expect(srv.get("s1:b")).toEqual({ runs: 0, kills: 0 });
    expect(sentTo(h, "s1:b")).toEqual([]);
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
  });

  it("lost response, switch to B, back to A: resent with the same keys, counted once", async () => {
    const srv = server();
    const h = hub(srv, true);
    const { c } = await linkedClient(h);
    const inflight = h.holdSubmit();
    h.loseNextResponse();                     // the server applies it, the answer never arrives
    const done = c.endRun({ durationMs: 1000, stats: { kills: 5 } });
    await tick(40);
    h.switchTo("b");
    inflight.open();
    await done; await tick(20);
    expect(srv.get("s1:a")).toMatchObject({ runs: 1, kills: 5 });
    await c.flush();                          // B signed in: nothing of A's goes out
    expect(sentTo(h, "s1:b")).toEqual([]);
    h.switchTo("a");
    await c.syncNow();                        // resend to A: duplicates, no double counting
    expect(srv.get("s1:a")).toMatchObject({ runs: 1, kills: 5 });
    expect(h.sent.filter((s) => s.auth === "s1:a").length).toBeGreaterThanOrEqual(2); // lost, resend (SDK 0.2.3: no empty backfill snapshot)
    expect(c.getStatus().pending).toBe(0);
  });
});
