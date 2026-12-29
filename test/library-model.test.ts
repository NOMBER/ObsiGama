import { describe, expect, it } from "vitest";
import type { CatalogGame, ProfileGame } from "../src/backend";
import { buildLibrary, dashboardModel, libraryCounts, matches, queryCatalog, queryLibrary, statusOf } from "../src/ui/library-model";
import { emptyScope } from "../src/ui/prefs";

const g = (id: string, name = id): CatalogGame => ({ id, plugin_id: id + "-p", name, description: null, repo_url: null, icon_url: null, launch_command: null, in_store: true });
const pg = (id: string, extra: Partial<ProfileGame> = {}): ProfileGame => ({ game_id: id, name: id, icon_url: null, runs: 0, playtime_ms: 0, last_played_at: null, achievements: 0, achievements_total: 0, stats: null, best: null, ...extra });
const state = (installed: string[], enabled: string[] = installed) => (pid: string) => ({ installed: installed.includes(pid), enabled: enabled.includes(pid) });

describe("library model", () => {
  const catalog = [g("a", "Alpha"), g("b", "Bravo"), g("c", "Charlie"), g("d", "Delta")];

  it("library = owned ∪ installed ∪ favourites; statuses from the vault", () => {
    const items = buildLibrary({
      catalog, profileGames: [pg("a"), pg("gone", { name: "Gone" })], state: state(["b-p", "c-p"], ["b-p"]),
      prefs: { ...emptyScope(), favorites: ["d"] },
    });
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(Object.keys(by).sort()).toEqual(["a", "b", "c", "d", "gone"]);
    expect(by.a).toMatchObject({ owned: true, status: "not-installed", availableOffline: false });
    expect(by.b).toMatchObject({ owned: false, status: "installed", availableOffline: true });
    expect(by.c).toMatchObject({ status: "disabled", availableOffline: true });
    expect(by.d).toMatchObject({ favorite: true, owned: false });
    expect(by.gone).toMatchObject({ inCatalog: false, owned: true });
    expect(by.gone.game.plugin_id).toBe(""); // no Play/Install for a game the catalog no longer lists
  });

  it("signed out: only installed games (and guest favourites)", () => {
    const items = buildLibrary({ catalog, state: state(["a-p"]), prefs: emptyScope() });
    expect(items.map((i) => i.id)).toEqual(["a"]);
  });

  it("offline: the account's cached library ids count as owned", () => {
    const items = buildLibrary({ catalog, ownedIds: ["c"], state: state([]), prefs: emptyScope() });
    expect(items.map((i) => i.id)).toEqual(["c"]);
    expect(items[0].owned).toBe(true);
  });

  it("last played = the later of the server's last run and this hub's last launch", () => {
    const items = buildLibrary({
      catalog, profileGames: [pg("a", { last_played_at: new Date(5000).toISOString() })], state: state([]),
      prefs: { ...emptyScope(), recent: { a: 9000 } },
    });
    expect(items[0].lastPlayedAt).toBe(9000);
  });

  it("hidden games appear only under the Hidden filter; favourites first", () => {
    const items = buildLibrary({ catalog, state: state(["a-p", "b-p", "c-p", "d-p"]), prefs: { ...emptyScope(), hidden: ["b"], favorites: ["d"] } });
    expect(queryLibrary(items, { search: "", sort: "name", filter: "all" }).map((i) => i.id)).toEqual(["d", "a", "c"]);
    expect(queryLibrary(items, { search: "", sort: "name", filter: "hidden" }).map((i) => i.id)).toEqual(["b"]);
    expect(queryLibrary(items, { search: "", sort: "name", filter: "favorites" }).map((i) => i.id)).toEqual(["d"]);
    expect(libraryCounts(items)).toEqual({ all: 3, installed: 3, "not-installed": 0, favorites: 1, hidden: 1 });
  });

  it("search is case- and accent-insensitive on name, id and description", () => {
    expect(matches({ ...g("x", "Pokémon Café"), description: "cosy" }, "pokemon")).toBe(true);
    expect(matches(g("hellvault", "HELLVAULT"), "vault")).toBe(true);
    expect(matches({ ...g("x", "X"), description: "Retro shooter" }, "SHOOT")).toBe(true);
    expect(matches(g("x", "X"), "zzz")).toBe(false);
    expect(matches(g("x", "X"), "  ")).toBe(true);
  });

  it("sorts by playtime, achievements and status", () => {
    const items = buildLibrary({
      catalog, state: state(["c-p"], []),
      profileGames: [pg("a", { playtime_ms: 10, achievements: 1, achievements_total: 10 }), pg("b", { playtime_ms: 99, achievements: 5, achievements_total: 5 })],
      prefs: emptyScope(),
    });
    expect(queryLibrary(items, { search: "", sort: "playtime", filter: "all" }).map((i) => i.id)).toEqual(["b", "a", "c"]);
    expect(queryLibrary(items, { search: "", sort: "achievements", filter: "all" }).map((i) => i.id)).toEqual(["b", "a", "c"]);
    expect(queryLibrary(items, { search: "", sort: "status", filter: "all" }).map((i) => i.id)).toEqual(["c", "a", "b"]);
  });

  it("handles 600 games quickly", () => {
    const big = Array.from({ length: 600 }, (_, i) => g(`g${i}`, `Game ${i}`));
    const t0 = performance.now();
    const items = buildLibrary({ catalog: big, state: state(big.map((x) => x.plugin_id)), prefs: { ...emptyScope(), favorites: ["g599"], hidden: ["g0"] } });
    const res = queryLibrary(items, { search: "game 5", sort: "name", filter: "all" });
    const dt = performance.now() - t0;
    expect(items).toHaveLength(600);
    expect(res[0].id).toBe("g599");
    expect(res.length).toBe(111); // "game 5", "game 50…59", "game 500…599"
    expect(dt).toBeLessThan(500);
  });

  it("dashboard: empty for a new account, blocks from real data only", () => {
    expect(dashboardModel([], null).empty).toBe(true);
    const items = buildLibrary({
      catalog, state: state(["a-p"]), profileGames: [pg("b", { playtime_ms: 60000, runs: 3, last_played_at: new Date(1000).toISOString() })],
      prefs: { ...emptyScope(), favorites: ["a"] },
    });
    const m = dashboardModel(items, null);
    expect(m.empty).toBe(false);
    expect(m.installed.map((i) => i.id)).toEqual(["a"]);
    expect(m.recent.map((i) => i.id)).toEqual(["b"]);
    expect(m.favorites.map((i) => i.id)).toEqual(["a"]);
    expect(m.overview).toMatchObject({ games: 2, installed: 1, playtimeMs: 60000, runs: 3 });
    expect(m.achievements).toEqual([]);
    expect(m.activity).toEqual([]);
  });

  it("catalog query: filters, search and the server order", () => {
    const owned = new Set(["c"]);
    const st = state(["b-p"]);
    expect(queryCatalog(catalog, { search: "", sort: "featured", filter: "all" }, st, owned).map((e) => e.game.id)).toEqual(["a", "b", "c", "d"]);
    expect(queryCatalog(catalog, { search: "", sort: "installed", filter: "all" }, st, owned).map((e) => e.game.id)[0]).toBe("b");
    expect(queryCatalog(catalog, { search: "", sort: "name", filter: "in-library" }, st, owned).map((e) => e.game.id)).toEqual(["c"]);
    expect(queryCatalog(catalog, { search: "del", sort: "name", filter: "not-installed" }, st, owned).map((e) => e.game.id)).toEqual(["d"]);
    expect(statusOf({ installed: true, enabled: false })).toBe("disabled");
  });
});
