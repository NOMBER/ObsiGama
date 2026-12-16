import { describe, expect, it, vi } from "vitest";
import { SClient } from "../src/client";
import type { PlatformAPI, SubmitRequest, SubmitResponse } from "../src/protocol";
import { memoryStorage, type SdkStorage } from "../src/storage";
import { M } from "./fixtures";

// Proposal: RunResult.opId (deterministic idempotency for one logical operation) + endRun() save result.
const plugin = { app: {}, manifest: { id: "test-game" } };
const noTimers = { setTimer: () => 0, clearTimer: () => {} };

function hub() {
  const seen = new Set<string>();
  const accepted: SubmitRequest["events"] = [];
  let loseAck = false;
  const api: PlatformAPI = {
    protocol: 1, platformName: "OBSIGAMA",
    getStatus: () => ({ enabled: true, configured: true, signedIn: true, userId: "u1", username: "neo" }),
    onStatusChange: () => () => {},
    isLinked: () => true,
    requestLink: vi.fn(async () => ({ ok: true as const, userId: "u1" })),
    unlink: () => {},
    submit: vi.fn(async (req: SubmitRequest): Promise<SubmitResponse> => {
      const results = req.events.map((e) => {
        if (seen.has(e.idem)) return { idem: e.idem, status: "duplicate" as const };
        seen.add(e.idem); accepted.push(e); return { idem: e.idem, status: "accepted" as const };
      });
      if (loseAck) { loseAck = false; throw new Error("network: ack lost"); }
      return { ok: true, results, unlocked: [], badges: [], stats: {} };
    }),
    openHub: () => {},
  };
  return { api, accepted, loseAckOnce: () => { loseAck = true; } };
}

/** storage whose files survive a "restart"; `failNext` makes the next save throw */
function disk() {
  let file: unknown = null; let failNext = false;
  const s: SdkStorage = {
    load: async () => (file == null ? null : JSON.parse(JSON.stringify(file))),
    save: async (st) => { if (failNext) { failNext = false; throw new Error("EIO"); } file = JSON.parse(JSON.stringify(st)); },
  };
  return { s, failNextSave: () => { failNext = true; }, file: () => file as { ops?: string[]; queue?: unknown[] } | null };
}

async function client(storage: SdkStorage, api: PlatformAPI | null) {
  const c = await SClient.create({ plugin, manifest: M, storage, platform: () => api, ...noTimers, log: () => {} });
  return c;
}

describe("endRun opId (proposal)", () => {
  it("derives the same keys for the same operation and ignores a repeated call", async () => {
    const d = disk(); const h = hub();
    const c = await client(d.s, h.api); await c.setConnect(true);
    const r1 = await c.endRun({ opId: "hv:run-1:final", durationMs: 1000, stats: { kills: 2 } });
    expect(r1).toEqual({ queued: true, duplicate: false, saved: true });
    const r2 = await c.endRun({ opId: "hv:run-1:final", durationMs: 1000, stats: { kills: 2 } });
    expect(r2).toEqual({ queued: false, duplicate: true, saved: true });
    expect(h.accepted.filter((e) => e.type === "session").map((e) => e.idem)).toEqual(["hv:run-1:final#0"]);
    expect(c.hasOp("hv:run-1:final")).toBe(true);
  });

  it("two different runs with identical values are both counted", async () => {
    const d = disk(); const h = hub();
    const c = await client(d.s, h.api); await c.setConnect(true);
    await c.endRun({ opId: "hv:A:final", durationMs: 5000 });
    await c.endRun({ opId: "hv:B:final", durationMs: 5000 });
    expect(h.accepted.filter((e) => e.type === "session").length).toBe(2);
  });

  it("restart after the save: the op is remembered on disk together with its events", async () => {
    const d = disk();
    const c1 = await client(d.s, null);
    await c1.endRun({ opId: "hv:R:final", durationMs: 3000 });
    expect(d.file()?.ops).toContain("hv:R:final");
    const c2 = await client(d.s, null); // "Obsidian restarted", the game is unsure and calls again
    expect((await c2.endRun({ opId: "hv:R:final", durationMs: 3000 })).duplicate).toBe(true);
    expect((d.file()?.queue ?? []).filter((e: any) => e.type === "session").length).toBe(1);
  });

  it("crash before the save: neither the op nor its events are on disk, a retry queues it once", async () => {
    const d = disk();
    const c1 = await client(d.s, null);
    d.failNextSave();
    const r = await c1.endRun({ opId: "hv:X:final", durationMs: 3000 });
    expect(r.saved).toBe(false); // the write error is reported, not masked as success
    expect(d.file()).toBeNull();
    const c2 = await client(d.s, null); // restart: memory is gone
    expect(c2.hasOp("hv:X:final")).toBe(false);
    expect(await c2.endRun({ opId: "hv:X:final", durationMs: 3000 })).toEqual({ queued: true, duplicate: false, saved: true });
    expect((d.file()?.queue ?? []).filter((e: any) => e.type === "session").length).toBe(1);
  });

  it("lost ack: the resend carries the same key and the server counts it once", async () => {
    const d = disk(); const h = hub();
    const c = await client(d.s, h.api); await c.setConnect(true);
    h.loseAckOnce();
    await c.endRun({ opId: "hv:L:final", durationMs: 4000 });
    await c.syncNow();
    const sessions = h.accepted.filter((e) => e.type === "session");
    expect(sessions.map((e) => e.idem)).toEqual(["hv:L:final#0"]);
    expect(c.getStatus().pending).toBe(0);
  });

  it("without opId behaves as before (random keys, no dedup); an invalid opId is ignored", async () => {
    const d = disk(); const h = hub();
    const c = await client(d.s, h.api); await c.setConnect(true);
    await c.endRun({ durationMs: 1000 }); await c.endRun({ durationMs: 1000 });
    await c.endRun({ opId: "bad id with spaces", durationMs: 1000 });
    expect(h.accepted.filter((e) => e.type === "session").length).toBe(3);
  });

  it("old state files without ops load fine", async () => {
    const c = await client(memoryStorage({ v: 1, connect: false, stats: {} } as any), null);
    expect(c.hasOp("x")).toBe(false);
  });
});
