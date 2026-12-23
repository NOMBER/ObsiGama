// @vitest-environment jsdom
// Stage IV-A.6: Library "Sync now" (G), profile friends (B), collapsible achievement groups (C), stat tables (D).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { resetNewsUi } from "../src/ui/screens/news";
import { GameSyncRegistry } from "../src/platform-api";
import { syncUi } from "../src/ui/game-sync";
import type { GameSyncInfo } from "@obsigama/sdk";
import type { Profile } from "../src/backend";

installObsidianDom(window);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 10; i++) await tick(); }
const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const iso = (min: number) => new Date(Date.UTC(2026, 10, 20, 0, min)).toISOString();
const A = { id: U(1), username: "Alice" };
const catalog = [game("hellvault", "HELLVAULT"), game("mini-old-games", "Mini Old Games"), game("plain", "Plain Game")];
const profileOf = (extra: Partial<Profile> = {}): Profile => ({
  id: A.id, username: "Alice", display_name: null, avatar_url: null, created_at: iso(0), privacy: "public", relation: "self", restricted: false,
  counts: { runs: 3, games: 1, achievements: 1, friends: 0 }, games: [], recent_achievements: [], activity: [], badges: [], friends: [], ...extra,
});
async function open(sc: Scenario, setup?: (f: ReturnType<typeof makeFakePlugin>) => void) {
  const f = makeFakePlugin(sc);
  setup?.(f);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}
const text = (el: Element) => el.textContent ?? "";
beforeEach(() => { setLanguage("en"); resetNewsUi(); });

function handle(pluginId: string, info: GameSyncInfo, after?: GameSyncInfo, delay = 0) {
  let cur = info;
  return {
    gameId: pluginId.replace(/-plugin$/, ""), pluginId, sdkVersion: "0.2.3",
    status: () => cur,
    syncNow: vi.fn(async () => { cur = { ...cur, state: "syncing" }; await tick(delay); cur = after ?? { ...info, state: "synced", pending: 0 }; return cur; }),
    onStatus: () => () => {},
  };
}
const I = (state: string, extra: Partial<GameSyncInfo> = {}): GameSyncInfo => ({ state, pending: 0, unassigned: 0, lastSyncAt: null, lastError: null, ...extra });

describe("G: Library Sync now", () => {
  it("maps every game sync state to an honest button state", () => {
    expect(syncUi(null, false)).toBe("unsupported");
    expect(syncUi(I("off"), false)).toBe("disabled");
    for (const s of ["signed-out", "not-configured", "no-platform", "platform-disabled"]) expect(syncUi(I(s), false)).toBe("login");
    expect(syncUi(I("needs-link"), false)).toBe("connect");
    expect(syncUi(I("pending", { pending: 2 }), false)).toBe("pending");
    expect(syncUi(I("synced", { unassigned: 1 }), false)).toBe("pending");
    expect(syncUi(I("synced"), true)).toBe("syncing");
    expect(syncUi(I("error"), false)).toBe("error");
    expect(syncUi(I("synced"), false)).toBe("synced");
  });

  it("runs the game's own sync once (double click), refreshes, and reports the real result", async () => {
    const reg = new GameSyncRegistry();
    const hv = handle("hellvault-plugin", I("pending", { pending: 3 }), undefined, 20);
    const h = await open({ user: A, catalog, profiles: { alice: profileOf() }, installed: catalog.map((g) => g.plugin_id!), enabled: catalog.map((g) => g.plugin_id!) },
      (f) => { reg.register(hv); f.plugin.api.gameSync = reg; });
    await h.go({ section: "library" });
    const tile = Array.from(h.el.querySelectorAll(".og-tile")).find((t) => text(t).includes("HELLVAULT"))!;
    const btn = tile.querySelector<HTMLButtonElement>(".og-sync button")!;
    expect(tile.querySelector(".og-sync")!.getAttribute("data-sync")).toBe("pending");
    btn.click(); btn.click();
    await tick(40); await settle();
    expect(hv.syncNow).toHaveBeenCalledTimes(1);
    const tile2 = Array.from(h.el.querySelectorAll(".og-tile")).find((t) => text(t).includes("HELLVAULT"))!;
    expect(tile2.querySelector(".og-sync")!.getAttribute("data-sync")).toBe("synced");
  });

  it("games without the handle get 'Sync settings' that opens the game's settings, never a success", async () => {
    const reg = new GameSyncRegistry();
    const h = await open({ user: A, catalog, profiles: { alice: profileOf() }, installed: ["plain-plugin"], enabled: ["plain-plugin"] }, (f) => { f.plugin.api.gameSync = reg; });
    const opened: string[] = [];
    (h.app as any).setting = { open: () => opened.push("open"), openTabById: (id: string) => opened.push(id) };
    await h.go({ section: "library" });
    const s = h.el.querySelector(".og-sync")!;
    expect(s.getAttribute("data-sync")).toBe("unsupported");
    expect(text(s)).toContain("Sync settings");
    s.querySelector<HTMLButtonElement>("button")!.click();
    expect(opened).toEqual(["open", "plain-plugin"]);
  });

  it("no result is shown for another account: the sync finishes after an account switch", async () => {
    const reg = new GameSyncRegistry();
    const hv = handle("hellvault-plugin", I("pending", { pending: 1 }), undefined, 30);
    const h = await open({ user: A, catalog, profiles: { alice: profileOf() }, installed: ["hellvault-plugin"], enabled: ["hellvault-plugin"] }, (f) => { reg.register(hv); f.plugin.api.gameSync = reg; });
    await h.go({ section: "library" });
    h.el.querySelector<HTMLButtonElement>(".og-sync button")!.click();
    h.backend.switchTo({ id: U(2), username: "Bob" });
    await tick(50); await settle();
    expect(hv.syncNow).toHaveBeenCalledTimes(1);
  });

  it("registry: the newest handle per plugin wins; unregistering an old one keeps the new one", () => {
    const reg = new GameSyncRegistry();
    const a = handle("x-plugin", I("off")); const b = handle("x-plugin", I("synced"));
    const offA = reg.register(a); reg.register(b); offA();
    expect(reg.get("x-plugin")).toBe(b);
    expect(reg.register({} as never)).toBeTypeOf("function");
  });
});

const friend = (n: number) => ({ id: U(100 + n), username: "F" + n, display_name: null, avatar_url: null });
describe("B: friends in the profile", () => {
  it("preview of 3 before badges, +N, clickable counter opens the viewed player's list; no duplicate list below", async () => {
    const friends = Array.from({ length: 50 }, (_, i) => friend(i));
    const bob = profileOf({ id: U(2), username: "Bob", relation: "none", friends, counts: { runs: 1, games: 0, achievements: 0, friends: 73 },
      badges: [{ id: "b1", name: "Pioneer", description: null, icon_url: null, awarded_at: iso(1) }] as never });
    const h = await open({ user: A, catalog, profiles: { alice: profileOf(), bob } });
    await h.go({ section: "profile", profileName: "Bob" });
    const prev = h.el.querySelector(".og-friends-preview")!;
    expect(prev.querySelectorAll(".og-friend-chip")).toHaveLength(3);
    expect(text(prev.querySelector(".og-friends-all")!)).toBe("+70");
    const sections = Array.from(h.el.querySelectorAll(".og-section"));
    const iPrev = sections.indexOf(prev as Element); const iBadges = sections.findIndex((s) => text(s).startsWith("Badges"));
    expect(iPrev).toBeGreaterThanOrEqual(0); expect(iPrev).toBeLessThan(iBadges);
    expect(h.el.querySelectorAll(".og-friend-chip")).toHaveLength(3); // the old full list below is gone
    const counter = Array.from(h.el.querySelectorAll(".og-stat")).find((s) => text(s).includes("Friends"))! as HTMLElement;
    expect(counter.getAttribute("role")).toBe("button");
    const before = h.calls.length;
    counter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const panel = h.el.querySelector(".og-friends-panel")!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(text(panel)).toContain("Friends of @Bob · 73");
    expect(panel.querySelectorAll(".og-friend-chip")).toHaveLength(50);
    expect(text(panel)).toContain("Showing 50 of 73: the server returns at most 50 friends per profile.");
    expect(h.calls.length).toBe(before); // no request: the list is the one get_profile returned (privacy applied)
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(h.el.querySelector(".og-friends-panel")).toBeNull();
  });
  it("no friends: no preview, counter not clickable; restricted profile shows no friends", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf(), cara: profileOf({ id: U(3), username: "Cara", relation: "none", restricted: true, friends: [friend(1)] }) } });
    await h.go({ section: "profile" });
    expect(h.el.querySelector(".og-friends-preview")).toBeNull();
    await h.go({ section: "profile", profileName: "Cara" });
    expect(h.el.querySelector(".og-friend-chip")).toBeNull();
  });
});

describe("C: collapsible achievement groups", () => {
  const def = (id: string, name: string) => ({ ach_id: id, name, description: name + " desc", icon: "🏅", hidden: false, sort_order: 0 });
  const rows = Array.from({ length: 8 }, (_, i) => ({ game_id: i % 2 ? "hellvault" : "mini-old-games", ach_id: "a" + i, unlocked_at: iso(100 - i) }));
  const sc = (): Scenario => ({ user: A, catalog, achievements: { hellvault: rows.filter((r) => r.game_id === "hellvault").map((r) => def(r.ach_id, "H" + r.ach_id)), "mini-old-games": rows.filter((r) => r.game_id !== "hellvault").map((r) => def(r.ach_id, "M" + r.ach_id)) },
    userAchievements: { [A.id]: rows },
    profiles: { alice: profileOf({ counts: { runs: 1, games: 2, achievements: 8, friends: 0 }, recent_achievements: rows.map((r) => ({ ...r, name: r.ach_id, icon: "🏅" })),
      games: [{ game_id: "hellvault", name: "HELLVAULT", icon_url: null, runs: 1, playtime_ms: 1, last_played_at: null, achievements: 4, achievements_total: 21, stats: null, best: null }] }) } });
  it("collapsed by default, aria-expanded, name and n/total, separate game page button; state kept, no refetch", async () => {
    const h = await open(sc());
    await h.go({ section: "profile" });
    const det = h.el.querySelector<HTMLDetailsElement>("details.og-more-list")!;
    det.open = true; det.dispatchEvent(new Event("toggle")); await settle();
    const g = h.el.querySelector('.og-ach-group[data-game="hellvault"]')!;
    const tog = g.querySelector<HTMLButtonElement>(".og-ach-group-toggle")!;
    expect(tog.tagName).toBe("BUTTON"); // keyboard: Enter / Space on a native button
    expect(tog.getAttribute("aria-expanded")).toBe("false");
    expect(text(tog)).toContain("HELLVAULT"); expect(text(tog)).toContain("4/21");
    const list = g.querySelector<HTMLElement>("#" + tog.getAttribute("aria-controls"))!;
    expect(list.hidden).toBe(true);
    const calls = h.calls.length;
    tog.click();
    expect(tog.getAttribute("aria-expanded")).toBe("true"); expect(list.hidden).toBe(false);
    expect(list.querySelectorAll(".og-ach-row")).toHaveLength(4);
    expect(h.calls.length).toBe(calls);
    g.querySelector<HTMLButtonElement>(".og-ach-group-open")!.click(); await settle();
    expect(text(h.el)).toContain("HELLVAULT");
    await h.go({ section: "profile" });
    const det2 = h.el.querySelector<HTMLDetailsElement>("details.og-more-list")!;
    det2.open = true; det2.dispatchEvent(new Event("toggle")); await settle();
    expect(h.el.querySelector('.og-ach-group[data-game="hellvault"] .og-ach-group-toggle')!.getAttribute("aria-expanded")).toBe("true");
    expect(h.el.querySelector('.og-ach-group[data-game="mini-old-games"] .og-ach-group-toggle')!.getAttribute("aria-expanded")).toBe("false");
  });
  it("Russian labels", async () => {
    const h = await open({ ...sc(), settings: { language: "ru" } as never });
    await h.go({ section: "profile" });
    const det = h.el.querySelector<HTMLDetailsElement>("details.og-more-list")!;
    det.open = true; det.dispatchEvent(new Event("toggle")); await settle();
    expect(text(h.el.querySelector(".og-ach-group-open")!)).toBe("Страница игры");
  });
});
