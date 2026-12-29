import { describe, expect, it, vi } from "vitest";

// net.ts imports requestUrl from obsidian; the guard must refuse before any transport is touched
vi.mock("obsidian", () => ({ requestUrl: () => { throw new Error("network used"); } }));

describe("offline network guard", () => {
  it("makes no request while Online / sync is off", async () => {
    const { makeFetch, OfflineError } = await import("../src/net");
    const send = vi.fn();
    const f = makeFetch(() => false, send);
    await expect(f("https://abc.supabase.co/rest/v1/games")).rejects.toBeInstanceOf(OfflineError);
    expect(send).not.toHaveBeenCalled();
  });

  it("uses the given transport when online", async () => {
    const { makeFetch } = await import("../src/net");
    const send = vi.fn().mockResolvedValue({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "" });
    const f = makeFetch(() => true, send);
    const res = await f("https://abc.supabase.co/rest/v1/games");
    expect(send).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
  });
});
