import { describe, expect, it } from "vitest";
import { freshCaps, isMissingFunction, RECHECK_MS, routeIngest, type RpcCall } from "../src/ingest-route";

const missing = Object.assign(new Error("Could not find the function public.ingest_batch_v2"), { code: "PGRST202" });
const ev = [
  { idem: "a", at: 1, type: "session", payload: {} },
  { idem: "b", at: 1, type: "sessions", payload: { count: 3 } },
  { idem: "c", at: 1, type: "stat", payload: { id: "k", value: 4, n: 2 } },
  { idem: "d", at: 1, type: "stat", payload: { id: "k", value: 1, n: 1 } },
];

function server(hasV2: boolean) {
  const calls: { fn: string; events: { idem: string }[] }[] = [];
  const call: RpcCall = (fn, args) => {
    const events = args.p_events as { idem: string }[];
    calls.push({ fn, events });
    if (fn === "ingest_batch_v2" && !hasV2) return Promise.reject(missing);
    return Promise.resolve({ results: events.map((e) => ({ idem: e.idem, status: "accepted" })), stats: {} });
  };
  return { calls, call };
}

describe("ingest routing", () => {
  it("uses v2 when the server has it", async () => {
    const s = server(true), caps = freshCaps();
    const r = await routeIngest(s.call, caps, 0, "g", 1, ev, { sdk: "0.2.0" });
    expect(caps.v2).toBe(true);
    expect(s.calls.map((c) => c.fn)).toEqual(["ingest_batch_v2"]);
    expect((r.results as unknown[]).length).toBe(4);
  });

  it("falls back to ingest_batch and asks the SDK to split what v1 cannot count", async () => {
    const s = server(false), caps = freshCaps();
    const r = await routeIngest(s.call, caps, 0, "g", 1, ev, {});
    expect(caps.v2).toBe(false);
    expect(s.calls.map((c) => c.fn)).toEqual(["ingest_batch_v2", "ingest_batch"]);
    expect(s.calls[1].events.map((e) => e.idem)).toEqual(["a", "d"]);
    const byIdem = Object.fromEntries((r.results as { idem: string; status: string }[]).map((x) => [x.idem, x.status]));
    expect(byIdem).toEqual({ a: "accepted", b: "retry", c: "retry", d: "accepted" });
    // the next batch goes straight to v1
    await routeIngest(s.call, caps, 1000, "g", 1, [ev[0]], {});
    expect(s.calls.map((c) => c.fn)).toEqual(["ingest_batch_v2", "ingest_batch", "ingest_batch"]);
  });

  it("does not call the server at all when every event needs v2", async () => {
    const s = server(false), caps = { v2: false, missingSince: 0 };
    const r = await routeIngest(s.call, caps, 1, "g", 1, [ev[1]], {});
    expect(s.calls).toEqual([]);
    expect(r.results).toEqual([{ idem: "b", status: "retry", reason: expect.any(String) }]);
  });

  it("looks for v2 again after a while (server upgraded)", async () => {
    const s = server(true), caps = { v2: false as boolean | null, missingSince: 0 };
    await routeIngest(s.call, caps, RECHECK_MS + 1, "g", 1, [ev[0]], {});
    expect(s.calls[0].fn).toBe("ingest_batch_v2");
    expect(caps.v2).toBe(true);
  });

  it("does not treat other errors as an old server", async () => {
    const caps = freshCaps();
    await expect(routeIngest(() => Promise.reject(new Error("timeout")), caps, 0, "g", 1, ev, {})).rejects.toThrow("timeout");
    expect(caps.v2).toBe(null);
    expect(isMissingFunction({ code: "42883" })).toBe(true);
    expect(isMissingFunction({ code: "23505" })).toBe(false);
  });
});
