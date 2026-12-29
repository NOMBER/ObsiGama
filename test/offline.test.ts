import { describe, expect, it } from "vitest";
import {
  BUNDLED_CATALOG, buildOfflineLibrary, emptyOfflineCache, forgetAccount, normalizeOfflineCache, offlineCatalog, readLocalProgress, updatedLabel,
} from "../src/offline";

describe("offline library", () => {
  it("reads SDK state files of 0.1.x and 0.2.x and ignores garbage", () => {
    const p = readLocalProgress({ v: 1, connect: true, stats: { runs: 4, kills: 12, bad: { x: 1 }, inf: Infinity }, achievements: { a: 1, b: 2 }, queue: [{}, {}], lastSyncAt: 5 });
    expect(p).toEqual({ stats: { runs: 4, kills: 12 }, achievements: 2, pending: 2, lastSyncAt: 5, connect: true });
    expect(readLocalProgress(null)).toBe(null);
    expect(readLocalProgress({ v: 2 })).toBe(null);
    expect(readLocalProgress("x")).toBe(null);
    expect(readLocalProgress({ v: 1 })).toEqual({ stats: {}, achievements: 0, pending: 0, lastSyncAt: null, connect: false });
  });

  it("sorts favourites, then installed games by last launch", () => {
    const rows = buildOfflineLibrary({
      catalog: [...BUNDLED_CATALOG, { ...BUNDLED_CATALOG[0], id: "zzz", plugin_id: "zzz", name: "Zed" }],
      state: (id) => ({ installed: id !== "zzz", enabled: id !== "zzz" }),
      progress: { hellvault: readLocalProgress({ v: 1, stats: { runs: 1 } }) },
      recent: { "mini-old-games": 10, hellvault: 20 },
      favourites: ["zzz"],
    });
    expect(rows.map((r) => r.game.id)).toEqual(["zzz", "hellvault", "mini-old-games"]);
    expect(rows[1].progress?.stats.runs).toBe(1);
  });

  it("uses the cached catalog of the same server, otherwise the bundled one", () => {
    const cache = emptyOfflineCache();
    expect(offlineCatalog(cache, "https://a").bundled).toBe(true);
    cache.catalog = { server: "https://a", at: 7, games: [BUNDLED_CATALOG[1]] };
    expect(offlineCatalog(cache, "https://a")).toEqual({ games: [BUNDLED_CATALOG[1]], at: 7, bundled: false });
    expect(offlineCatalog(cache, "https://b").bundled).toBe(true);
  });

  it("forgets an account's private data on sign-out and survives a damaged file", () => {
    const c = normalizeOfflineCache({ v: 1, accounts: { a: { at: 1, libraryIds: ["x", 3] }, b: { at: 2, libraryIds: [] } }, recent: { x: 1, y: "no" }, favourites: ["x", 1], catalog: { server: "s", at: 1, games: [{ id: 1 }, BUNDLED_CATALOG[0]] } });
    expect(c.accounts.a.libraryIds).toEqual(["x"]);
    expect(c.recent).toEqual({ x: 1 });
    expect(c.favourites).toEqual(["x"]);
    expect(c.catalog?.games).toEqual([BUNDLED_CATALOG[0]]);
    expect(Object.keys(forgetAccount(c, "a").accounts)).toEqual(["b"]);
    expect(normalizeOfflineCache("{broken")).toEqual(emptyOfflineCache());
  });

  it("labels the age of cached data", () => {
    expect(updatedLabel(null, 0)).toBe("Never updated");
    expect(updatedLabel(0 + 1, 30_000)).toBe("Updated just now");
    expect(updatedLabel(1, 5 * 60_000)).toBe("Updated 5 min ago");
    expect(updatedLabel(1, 3 * 3600_000)).toBe("Updated 3 h ago");
    expect(updatedLabel(1, 5 * 86400_000)).toBe("Updated 5 days ago");
  });
});
