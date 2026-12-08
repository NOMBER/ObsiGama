// The hub's ingest routing together with the real SDK 0.2.0 client: exact totals with a new server, an old server,
// and a server whose migration 7 was rolled back while the hub still advertised batched events.
import { describe, expect, it } from "vitest";
import { SClient } from "../packages/sdk/src/client";
import { FEATURE_BATCHED_EVENTS, type EventResult, type PlatformAPI, type PlatformStatus, type SubmitRequest, type SubmitResponse } from "../packages/sdk/src/protocol";
import { memoryStorage } from "../packages/sdk/src/storage";
import { M } from "../packages/sdk/test/fixtures";
import { freshCaps, routeIngest } from "../src/ingest-route";

const CAP: Record<string, number> = { kills: 100 };

function server(hasV2: { on: boolean }) {
  const seen = new Set<string>();
  const a = { runs: 0, playMs: 0, kills: 0 };
  const missing = Object.assign(new Error("Could not find the function"), { code: "PGRST202" });
  const call = (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    if (fn === "ingest_batch_v2" && !hasV2.on) return Promise.reject(missing);
    const v2 = fn === "ingest_batch_v2";
    const results: EventResult[] = [];
    for (const e of args.p_events as SubmitRequest["events"]) {
      if (seen.has(e.idem)) { results.push({ idem: e.idem, status: "duplicate" }); continue; }
      if (e.type === "sessions" && !v2) { results.push({ idem: e.idem, status: "rejected" }); continue; }
      seen.add(e.idem);
      if (e.type === "session") { a.runs++; a.playMs += e.payload.durationMs; }
      else if (e.type === "sessions") { a.runs += e.payload.count; a.playMs += e.payload.durationMs; }
      else if (e.type === "stat" && e.payload.id === "kills" && typeof e.payload.value === "number") {
        const n = v2 ? Math.max(1, e.payload.n ?? 1) : 1;
        a.kills += Math.min(e.payload.value, CAP.kills * n);
      } else if (e.type === "snapshot" && typeof e.payload.stats.kills === "number") a.kills = Math.max(a.kills, e.payload.stats.kills);
      results.push({ idem: e.idem, status: "accepted" });
    }
    return Promise.resolve({ results, unlocked: [], badges: [], stats: {} });
  };
  return { call, a };
}

function hub(srv: ReturnType<typeof server>, knownV2: boolean) {
  const caps = freshCaps();
  if (knownV2) caps.v2 = true; // e.g. server_info said schema 7
  const status: PlatformStatus = { enabled: true, configured: true, signedIn: true, userId: "u1", username: "neo", accountKey: "srv:u1" };
  let linked = false;
  const api: PlatformAPI = {
    protocol: 1, platformName: "ObsiGama",
    get features() { return caps.v2 === true ? [FEATURE_BATCHED_EVENTS] : []; },
    getStatus: () => ({ ...status }),
    onStatusChange: () => () => {},
    isLinked: () => linked,
    requestLink: () => { linked = true; return Promise.resolve({ ok: true as const, userId: "u1" }); },
    unlink: () => { linked = false; },
    submit: async (req: SubmitRequest): Promise<SubmitResponse> => {
      if (!status.enabled) return { ok: false, error: "disabled" };
      const d = await routeIngest(srv.call, caps, Date.now(), req.gameId, req.manifestVersion, req.events, { sdk: req.sdk });
      return { ok: true, results: (d.results ?? []) as EventResult[], unlocked: [], badges: [], stats: {} };
    },
    openHub: () => {},
  };
  return { api, status, caps };
}

async function longOffline(hasV2: { on: boolean }, knownV2: boolean) {
  const srv = server(hasV2);
  const h = hub(srv, knownV2);
  const timers: (() => void)[] = [];
  const c = await SClient.create({
    plugin: { app: {}, manifest: { id: "g" } }, manifest: M, storage: memoryStorage(), platform: () => h.api,
    setTimer: (cb) => { timers.push(cb); return 0; }, clearTimer: () => {}, log: () => {},
  });
  await c.setConnect(true);
  h.status.enabled = false;
  let t = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 1500; i++) {
    (c as unknown as { now: () => number }).now = () => t;
    await c.endRun({ durationMs: 10_000, stats: { kills: 2 } });
    t += 3_600_000;
  }
  h.status.enabled = true;
  for (let i = 0; i < 300 && c.getStatus().pending; i++) {
    await c.syncNow();
    timers.splice(0).forEach((cb) => cb());
  }
  return { c, srv, h };
}

describe("hub + SDK 0.2.0 compatibility", () => {
  it("new server: roll-ups go whole through ingest_batch_v2 and count exactly", async () => {
    const { c, srv, h } = await longOffline({ on: true }, false);
    expect(c.getStatus().pending).toBe(0);
    expect(h.caps.v2).toBe(true);
    expect(srv.a).toEqual({ runs: 1500, playMs: 1500 * 10_000, kills: 3000 });
  });

  it("old server: the hub falls back to ingest_batch and the SDK splits roll-ups; still exact", async () => {
    const { c, srv, h } = await longOffline({ on: false }, false);
    expect(c.getStatus().pending).toBe(0);
    expect(h.caps.v2).toBe(false);
    expect(srv.a).toEqual({ runs: 1500, playMs: 1500 * 10_000, kills: 3000 });
  });

  it("migration 7 rolled back while batched events were advertised: retry + split, nothing lost or doubled", async () => {
    const { c, srv, h } = await longOffline({ on: false }, true);
    expect(c.getStatus().pending).toBe(0);
    expect(h.caps.v2).toBe(false);
    expect(srv.a).toEqual({ runs: 1500, playMs: 1500 * 10_000, kills: 3000 });
  });
});
