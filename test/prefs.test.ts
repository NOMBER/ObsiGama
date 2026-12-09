// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  emptyPrefs, getScope, importLegacy, MAX_SCOPES, normalizePrefs, prefsScope, pruneScopes, toggleFavorite, toggleHidden, touchRecent,
} from "../src/ui/prefs";
import { PrefsStore, PREFS_KEY } from "../src/ui/prefs-store";

const A = "srv1:user-a", B = "srv1:user-b", OTHER_SERVER = "srv2:user-a";

describe("UI preferences per account", () => {
  it("each account (server + user) has its own scope; signed out uses the server's guest scope", () => {
    expect(prefsScope("srv1", A)).toBe(A);
    expect(prefsScope("srv1", null)).toBe("srv1:guest");
    let p = toggleFavorite(emptyPrefs(), A, "hellvault");
    p = toggleHidden(p, B, "mini-old-games");
    expect(getScope(p, A).favorites).toEqual(["hellvault"]);
    expect(getScope(p, A).hidden).toEqual([]);
    expect(getScope(p, B).favorites).toEqual([]);
    expect(getScope(p, B).hidden).toEqual(["mini-old-games"]);
    expect(getScope(p, OTHER_SERVER).favorites).toEqual([]);
    expect(getScope(p, "srv1:guest").favorites).toEqual([]);
  });

  it("toggles; hiding a favourite removes the star", () => {
    let p = toggleFavorite(emptyPrefs(), A, "g1");
    p = toggleFavorite(p, A, "g1");
    expect(getScope(p, A).favorites).toEqual([]);
    p = toggleFavorite(p, A, "g2");
    p = toggleHidden(p, A, "g2");
    expect(getScope(p, A)).toMatchObject({ favorites: [], hidden: ["g2"] });
    p = toggleHidden(p, A, "g2");
    expect(getScope(p, A).hidden).toEqual([]);
  });

  it("records launches per scope", () => {
    const p = touchRecent(emptyPrefs(), A, "g1", 1000);
    expect(getScope(p, A).recent).toEqual({ g1: 1000 });
    expect(getScope(p, B).recent).toEqual({});
  });

  it("parses garbage defensively and keeps only valid values", () => {
    const p = normalizePrefs({
      device: { libraryView: "list", librarySort: "nope", navCollapsed: true },
      scopes: { [A]: { favorites: ["a", 3, "a", ""], hidden: "x", recent: { g: 5, h: "bad" }, at: 1 }, bad: 7 },
      legacyImported: true,
    });
    expect(p.device.libraryView).toBe("list");
    expect(p.device.librarySort).toBe("recent");
    expect(p.device.navCollapsed).toBe(true);
    expect(p.scopes[A]).toEqual({ favorites: ["a"], hidden: [], recent: { g: 5 }, at: 1 });
    expect(p.scopes.bad).toBeUndefined();
    expect(normalizePrefs(null)).toEqual(emptyPrefs());
    expect(normalizePrefs("x")).toEqual(emptyPrefs());
  });

  it("keeps only the most recently used scopes", () => {
    let p = emptyPrefs();
    for (let i = 0; i < MAX_SCOPES + 5; i++) p.scopes[`s${i}`] = { favorites: [], hidden: [], recent: {}, at: i };
    p = pruneScopes(p);
    expect(Object.keys(p.scopes)).toHaveLength(MAX_SCOPES);
    expect(p.scopes.s0).toBeUndefined();
    expect(p.scopes[`s${MAX_SCOPES + 4}`]).toBeDefined();
  });

  it("moves the 1.2.0 device-wide favourites into one scope, once", () => {
    let p = importLegacy(emptyPrefs(), A, { favourites: ["hellvault"], recent: { hellvault: 9 } }, 10);
    expect(getScope(p, A)).toMatchObject({ favorites: ["hellvault"], recent: { hellvault: 9 } });
    p = importLegacy(p, B, { favourites: ["mini-old-games"], recent: {} }, 11);
    expect(getScope(p, B).favorites).toEqual([]);
    expect(p.legacyImported).toBe(true);
  });
});

describe("PrefsStore", () => {
  it("loads from data.json, saves under __ui without touching other keys", async () => {
    const data: Record<string, unknown> = { __auth: { "obsigama-auth": "secret-session" }, online: true, [PREFS_KEY]: { scopes: { [A]: { favorites: ["x"], hidden: [], recent: {}, at: 1 } } } };
    const merges: Record<string, unknown>[] = [];
    const store = new PrefsStore({ loadData: async () => data, dataFile: { merge: async (p) => { merges.push(p); Object.assign(data, p); } } });
    await store.load();
    expect(store.scope(A).favorites).toEqual(["x"]);
    store.toggleFavorite(A, "y");
    await store.flush();
    expect(merges).toHaveLength(1);
    expect(Object.keys(merges[0])).toEqual([PREFS_KEY]);
    expect(data.__auth).toEqual({ "obsigama-auth": "secret-session" });
    expect(JSON.stringify(merges[0])).not.toContain("secret-session");
    expect(store.scope(A).favorites).toEqual(["x", "y"]);
  });
});
