import { describe, expect, it } from "vitest";
import { RequestCache } from "../src/request-cache";

function clock() {
  let t = 0;
  return { now: () => t, tick: (ms: number) => { t += ms; } };
}

describe("request cache", () => {
  it("serves from memory within the TTL and reloads after", async () => {
    const c = clock(), cache = new RequestCache({ ttlMs: 1000, max: 10, now: c.now });
    let calls = 0;
    const load = () => Promise.resolve(++calls);
    expect(await cache.get("a", load)).toBe(1);
    c.tick(999);
    expect(await cache.get("a", load)).toBe(1);
    c.tick(2);
    expect(await cache.get("a", load)).toBe(2);
  });

  it("runs one request for parallel callers", async () => {
    const cache = new RequestCache({ ttlMs: 1000, max: 10 });
    let calls = 0;
    let release!: (v: number) => void;
    const load = () => { calls++; return new Promise<number>((r) => { release = r; }); };
    const a = cache.get("k", load), b = cache.get("k", load);
    release(7);
    expect(await Promise.all([a, b])).toEqual([7, 7]);
    expect(calls).toBe(1);
  });

  it("does not cache failures", async () => {
    const cache = new RequestCache({ ttlMs: 1000, max: 10 });
    await expect(cache.get("k", () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await cache.get("k", () => Promise.resolve(1))).toBe(1);
  });

  it("drops the least recently used entry above the cap", async () => {
    const cache = new RequestCache({ ttlMs: 1000, max: 2 });
    await cache.get("a", () => Promise.resolve(1));
    await cache.get("b", () => Promise.resolve(2));
    await cache.get("a", () => Promise.resolve(9)); // touch a
    await cache.get("c", () => Promise.resolve(3));
    expect(cache.peek("a")).toBe(1);
    expect(cache.peek("b")).toBeUndefined();
    expect(cache.size).toBe(2);
  });

  it("never mixes accounts: a scope change clears data and late answers of the old scope", async () => {
    const cache = new RequestCache({ ttlMs: 1000, max: 10 });
    cache.scope("srv:u1");
    await cache.get("profile:me", () => Promise.resolve("u1 data"));
    let release!: (v: string) => void;
    const late = cache.get("friends", () => new Promise<string>((r) => { release = r; }));
    cache.scope("srv:u2");
    expect(cache.peek("profile:me")).toBeUndefined();
    release("u1 friends");
    await late;
    expect(cache.peek("friends")).toBeUndefined();
    cache.scope("srv:u2");
    await cache.get("x", () => Promise.resolve(1));
    expect(cache.size).toBe(1);
  });

  it("invalidates by prefix", async () => {
    const cache = new RequestCache({ ttlMs: 1000, max: 10 });
    await cache.get("profile:a", () => Promise.resolve(1));
    await cache.get("profile:b", () => Promise.resolve(1));
    await cache.get("catalog", () => Promise.resolve(1));
    cache.invalidate("profile:");
    expect(cache.size).toBe(1);
  });
});
