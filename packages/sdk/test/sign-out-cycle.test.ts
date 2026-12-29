// Owner review (PR #1, t62u): the hub now has a Sign out / switch account menu. What the SDK does around it:
// A → sign out → B → sign out → A (also across a restart of the game): nothing is deleted, nothing crosses accounts,
// results made while signed out or as another account wait for an explicit choice.
import { describe, expect, it, vi } from "vitest";
import { SClient } from "../src/client";
import type { PlatformAPI, PlatformStatus, SubmitRequest, SubmitResponse } from "../src/protocol";
import { memoryStorage } from "../src/storage";
import { M } from "./fixtures";

/** server: events counted once per (user, idem) */
function server() {
  const seen = new Set<string>();
  const runs: Record<string, number> = {};
  return {
    runs, seen,
    apply(user: string, req: SubmitRequest) {
      return req.events.map((e) => {
        const k = `${user}|${e.idem}`;
        if (seen.has(k)) return { idem: e.idem, status: "duplicate" as const };
        seen.add(k);
        if (e.type === "session") runs[user] = (runs[user] ?? 0) + 1;
        return { idem: e.idem, status: "accepted" as const };
      });
    },
  };
}

const KEYS = { a: "srv:a", b: "srv:b" } as const;

function hub(srv: ReturnType<typeof server>, allowed: string[]) {
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "a", username: "alice", accountKey: KEYS.a };
  const linked = new Set(allowed.map((k) => `${k}|test-game`));
  const subs = new Set<(s: PlatformStatus) => void>();
  const sent: { user: string | null; events: number }[] = [];
  let down = false;
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama", features: [],
    getStatus: () => ({ ...status }),
    onStatusChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    isLinked: (g) => !!status.accountKey && linked.has(`${status.accountKey}|${g}`),
    requestLink: vi.fn(async (r) => { linked.add(`${status.accountKey}|${r.gameId}`); return { ok: true as const, userId: status.userId! }; }),
    unlink: () => {},
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      sent.push({ user: status.userId, events: req.events.length });
      if (!status.signedIn) return { ok: false, error: "signed-out" };
      if (req.accountKey && req.accountKey !== status.accountKey) return { ok: false, error: "signed-out" };
      if (down) return { ok: false, error: "network", message: "offline" };
      return { ok: true, results: srv.apply(status.userId!, req), unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  const set = (s: Partial<PlatformStatus>) => { Object.assign(status, s); subs.forEach((cb) => cb({ ...status })); };
  return {
    api, sent, setDown: (v: boolean) => { down = v; },
    signOut: () => set({ signedIn: false, userId: null, username: null, accountKey: undefined }),
    signIn: (id: "a" | "b") => set({ signedIn: true, userId: id, username: id === "a" ? "alice" : "bob", accountKey: KEYS[id] }),
  };
}

const plugin = { app: {}, manifest: { id: "test-game" } };
const make = (h: ReturnType<typeof hub>, storage: ReturnType<typeof memoryStorage>) =>
  SClient.create({ plugin, manifest: M, storage, platform: () => h.api, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
const play = (c: SClient, kills = 1) => c.endRun({ durationMs: 60_000, stats: { kills } });

describe("A → sign out → B → sign out → A", () => {
  it("keeps A's unsent results for A, parks the others as unassigned, sends nothing to B, deletes nothing (also across a restart)", async () => {
    const srv = server();
    const h = hub(srv, [KEYS.a]); // the game is allowed for A only
    const st = memoryStorage();
    let c = await make(h, st);
    await c.setConnect(true);
    await play(c); // A, sent
    expect(srv.runs.a).toBe(1);

    h.setDown(true);
    await play(c, 2); // A, waits for the network
    expect(c.getStatus().pending).toBeGreaterThan(0);

    h.signOut(); // hub menu → Sign out
    const sentBefore = h.sent.length;
    await play(c, 3); // nobody is signed in: unassigned
    await c.flush();
    expect(h.sent.length).toBe(sentBefore); // nothing leaves the device while signed out
    expect(c.getStatus().unassigned).toBeGreaterThan(0);

    h.setDown(false);
    h.signIn("b"); // B signs in; the game is not allowed for B
    await play(c, 4);
    await c.flush();
    expect(c.getStatus().state).toBe("needs-link");
    expect(srv.runs.b).toBeUndefined(); // B got nothing: neither A's runs nor the unassigned ones
    expect(h.sent.every((r) => r.user !== "b" || r.events === 0)).toBe(true);

    h.signOut();
    // the game is closed and opened again (restart): the saved queue and the unassigned results are all still there
    c.destroy();
    c = await make(h, st);
    expect(c.getStatus().unassigned).toBeGreaterThan(0);
    h.signIn("a");
    await c.flush();
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.runs.a).toBe(2); // A's own two runs, once each
    expect(srv.runs.b).toBeUndefined();
    expect(c.getStatus().unassigned).toBeGreaterThan(0); // still parked until the player decides

    expect(await c.assignUnassigned()).toBeGreaterThan(0); // explicit "Add to @alice"
    expect(srv.runs.a).toBe(4);
    expect(srv.runs.b).toBeUndefined();
    expect(c.getStatus()).toMatchObject({ unassigned: 0, pending: 0 });
  });

  it("a game allowed for both accounts: each account's results go to that account only, in order", async () => {
    const srv = server();
    const h = hub(srv, [KEYS.a, KEYS.b]);
    const c = await make(h, memoryStorage());
    await c.setConnect(true);
    await play(c); // A
    h.setDown(true);
    await play(c); // A, waiting
    h.signOut();
    h.signIn("b");
    h.setDown(false);
    await play(c); // B: allowed in the hub, but this device was last linked to A, so B's first sync asks (dialog)
    await c.syncNow();
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.runs.b).toBe(1);
    expect(srv.runs.a).toBe(1); // A's waiting run did not go out under B
    h.signOut();
    h.signIn("a");
    await c.syncNow();
    await vi.waitFor(() => expect(c.getStatus().pending).toBe(0));
    expect(srv.runs.a).toBe(2); // A's own run, once
    expect(srv.runs.b).toBe(1);
  });
});
