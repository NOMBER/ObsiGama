import { describe, expect, it } from "vitest";
import { levelOf, parseLevels, XP_RULES, xpForLevel, xpFrom } from "../src/levels";

// The same numbers are checked in SQL (supabase/tests/v8_levels.sql) against public.level_of / public.player_xp.
describe("levels (design, draft migration v8)", () => {
  it("curve: 50 * L * (L - 1) XP for level L, highest level 100", () => {
    expect([1, 2, 3, 4, 10, 100].map(xpForLevel)).toEqual([0, 100, 300, 600, 4500, 495000]);
    expect([0, 99, 100, 299, 300, 600, 4499, 4500, 494999, 495000, 1e9].map((x) => levelOf(x).level))
      .toEqual([1, 1, 2, 2, 3, 4, 9, 10, 99, 100, 100]);
    expect(levelOf(-5).level).toBe(1);
    expect(levelOf(Number.NaN).level).toBe(1);
  });

  it("progress inside a level", () => {
    expect(levelOf(450)).toEqual({ xp: 450, level: 3, into: 150, need: 300, max: false });
    expect(levelOf(600000)).toMatchObject({ level: 100, need: 0, max: true });
  });

  it("XP rules: caps per game, achievements, badges", () => {
    const xp = xpFrom({ games: [{ runs: 3, playtime_ms: 125_000 }, { runs: 5000, playtime_ms: 1e9 }], achievements: 1, badges: 3 });
    expect(xp).toBe(3 * 5 + 2 + XP_RULES.runCap * 5 + XP_RULES.minuteCap + 50 + 300);
    expect(levelOf(xp).level).toBe(15);
    expect(xpFrom({ games: [{ runs: -1, playtime_ms: Number.NaN }], achievements: -2, badges: 0 })).toBe(0);
  });

  it("server answers are parsed strictly; nothing is guessed", () => {
    const m = parseLevels([{ id: "a", xp: 300, level: 3 }, { id: "b" }, null, { id: 5, xp: 1 }, { id: "c", xp: Infinity }]);
    expect([...m.keys()]).toEqual(["a"]);
    expect(m.get("a")?.level).toBe(3);
    expect(parseLevels(null).size).toBe(0);
    expect(parseLevels({}).size).toBe(0);
  });
});

describe("Backend.levels on a server without v8", () => {
  it("makes no request at all and returns null", async () => {
    const { Backend } = await import("../src/backend");
    let rpc = 0;
    const self = { supports: () => false, rpcRead: () => { rpc++; return Promise.resolve([]); } };
    await expect(Backend.prototype.levels.call(self as never, ["a"])).resolves.toBeNull();
    expect(rpc).toBe(0);
    const on = { supports: (f: string) => f === "levels", rpcRead: (fn: string, args: { p_ids: string[] }) => { rpc++; return Promise.resolve({ fn, n: args.p_ids.length }); } };
    const ids = Array.from({ length: 70 }, (_, i) => "u" + (i % 60));
    await expect(Backend.prototype.levels.call(on as never, ids)).resolves.toEqual({ fn: "get_levels", n: 50 });
    expect(rpc).toBe(1);
  });
});
