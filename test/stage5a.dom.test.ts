// @vitest-environment jsdom
// Stage IV-A.5 (5A): achievements in profiles (description, game, full list), honest play states, consistency.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { resetNewsUi } from "../src/ui/screens/news";
import type { Profile, ProfileGame, ReviewItem } from "../src/backend";

installObsidianDom(window);
const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 10; i++) await tick(); }
const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const iso = (min: number) => new Date(Date.UTC(2026, 10, 20, 0, min)).toISOString();
const A = { id: U(1), username: "Alice" };
const catalog = [game("hellvault", "HELLVAULT", { created_at: iso(1) }), game("mini-old-games", "Mini Old Games", { created_at: iso(2) })];
const pg = (id: string, name: string, extra: Partial<ProfileGame> = {}): ProfileGame => ({
  game_id: id, name, icon_url: null, runs: 3, playtime_ms: 60_000, last_played_at: null, achievements: 1, achievements_total: 4, stats: null, best: null, ...extra,
});
const profileOf = (extra: Partial<Profile> = {}): Profile => ({
  id: A.id, username: "Alice", display_name: null, avatar_url: null, created_at: iso(0), privacy: "public", relation: "self", restricted: false,
  counts: { runs: 3, games: 1, achievements: 1, friends: 0 }, games: [], recent_achievements: [], activity: [], badges: [], friends: [], ...extra,
});
const rev = (u: number, body: string, at: number): ReviewItem => ({ user_id: U(u), game_id: "hellvault", recommend: true, body, created_at: iso(at), updated_at: iso(at), username: "P" + u, display_name: null, avatar_url: null });

async function open(sc: Scenario) {
  const f = makeFakePlugin(sc);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}
const text = (el: Element) => el.textContent ?? "";

beforeEach(() => { setLanguage("en"); resetNewsUi(); });

const B = { id: U(2), username: "Bob" };
const def = (id: string, name: string, description: string | null, hidden = false, sort = 0) => ({ ach_id: id, name, description, icon: "🏅", hidden, sort_order: sort });
const LONG = "An extremely long achievement name that keeps going and going without any natural break point whatsoever";
const achievements = {
  hellvault: [def("first_blood", "First blood", "Kill your first monster."), def("secret", "Secret door", "Find the hidden door on floor 3.", true), def("long", LONG, "Long one.")],
  "mini-old-games": [def("first", "First steps", "Finish your first game session."), def("s10", "Regular", "Finish 10 game sessions.")],
};
const unlocked = (gid: string, aid: string, min: number) => ({ game_id: gid, ach_id: aid, unlocked_at: iso(min) });
const recentOf = (rows: { game_id: string; ach_id: string; unlocked_at: string }[]) => rows.map((r) => {
  const d = (achievements as Record<string, ReturnType<typeof def>[]>)[r.game_id].find((x) => x.ach_id === r.ach_id)!;
  return { ...r, name: d.name, icon: d.icon };
});
const achSection = (el: Element) => Array.from(el.querySelectorAll(".og-section")).find((s) => text(s).startsWith("Recent achievements") || text(s).startsWith("Последние достижения"))!;

describe("A1: description and game under Recent achievements", () => {
  it("own profile: name, description, game; one definitions request for all games; long names wrap", async () => {
    const rows = [unlocked("hellvault", "first_blood", 5), unlocked("mini-old-games", "first", 4), unlocked("hellvault", "secret", 3), unlocked("hellvault", "long", 2)];
    const h = await open({ user: A, catalog, achievements, profiles: { alice: profileOf({ games: [pg("hellvault", "HELLVAULT")], recent_achievements: recentOf(rows), counts: { runs: 3, games: 2, achievements: 4, friends: 0 } }) } });
    await h.go({ section: "profile" });
    const s = achSection(h.el);
    const items = Array.from(s.querySelectorAll(".og-ach-row"));
    expect(items.length).toBe(4);
    expect(text(items[0])).toContain("First blood"); expect(text(items[0])).toContain("Kill your first monster."); expect(text(items[0])).toContain("HELLVAULT");
    expect(text(items[1])).toContain("Finish your first game session."); expect(text(items[1])).toContain("Mini Old Games");
    expect(text(items[2])).toContain("Find the hidden door on floor 3."); // my own hidden achievement: I earned it
    expect(items[3].querySelector(".og-ach-row-name")!.getAttribute("title")).toBe(LONG);
    expect(css).toMatch(/\.og-ach-row-name\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(h.calls.filter((c) => c.startsWith("achDefs:"))).toEqual(["achDefs:hellvault,mini-old-games"]);
    expect(h.calls.some((c) => c.startsWith("ach:"))).toBe(false); // no request per achievement or per game
    // re-render: cached, no new request
    await h.go({ section: "home" }); await h.go({ section: "profile" });
    expect(h.calls.filter((c) => c.startsWith("achDefs:")).length).toBe(1);
  });

  it("another visible profile: same layout; a hidden achievement keeps its description private; nothing invented without a definition", async () => {
    const rows = [unlocked("hellvault", "secret", 3), unlocked("hellvault", "first_blood", 2)];
    const recent = [...recentOf(rows), { game_id: "unknown-game", ach_id: "x", name: "Mystery", icon: null, unlocked_at: iso(1) }];
    const h = await open({ user: A, catalog, achievements, profiles: { bob: { ...profileOf({ recent_achievements: recent }), id: B.id, username: "Bob", relation: "friend" } } });
    await h.go({ section: "profile", profileName: "Bob" });
    const items = Array.from(achSection(h.el).querySelectorAll(".og-ach-row"));
    expect(text(items[0])).toContain("Secret door");
    expect(text(items[0])).not.toContain("hidden door");
    expect(items[0].querySelector(".og-ach-row-desc")).toBeNull();
    expect(text(items[1])).toContain("Kill your first monster.");
    expect(items[2].querySelector(".og-ach-row-desc")).toBeNull(); // no definition → no description
    expect(text(items[2])).toContain("unknown-game");
  });

  it("Russian labels", async () => {
    const rows = [unlocked("hellvault", "first_blood", 5)];
    const h = await open({ user: A, catalog, achievements, settings: { language: "ru" }, profiles: { alice: profileOf({ recent_achievements: recentOf(rows) }) } });
    await h.go({ section: "profile" });
    expect(text(achSection(h.el))).toContain("Последние достижения");
    expect(text(achSection(h.el))).toContain("Kill your first monster."); // the game's own text, not translated or invented
  });
});

describe("A2: Show all = every achievement the viewer may see, grouped by game", () => {
  const many = [
    ...Array.from({ length: 2 }, (_, i) => unlocked("mini-old-games", i ? "s10" : "first", 30 - i)),
    unlocked("hellvault", "first_blood", 20), unlocked("hellvault", "secret", 19), unlocked("hellvault", "long", 18),
  ];
  const extraOld = Array.from({ length: 12 }, (_, i) => ({ game_id: "hellvault", ach_id: "old" + i, unlocked_at: iso(i) }));
  const all = [...many, ...extraOld];
  const recent = recentOf(many).concat(extraOld.slice(-7).reverse().map((r) => ({ ...r, name: r.ach_id, icon: null }))); // 12, like get_profile

  it("summary counts the real total; opening loads the full list once and groups it", async () => {
    const h = await open({ user: A, catalog, achievements, userAchievements: { [A.id]: all },
      profiles: { alice: profileOf({ games: [pg("hellvault", "HELLVAULT", { achievements: 15, achievements_total: 20 }), pg("mini-old-games", "Mini Old Games", { achievements: 2, achievements_total: 67 })], recent_achievements: recent, counts: { runs: 3, games: 2, achievements: all.length, friends: 0 } }) } });
    await h.go({ section: "profile" });
    const s = achSection(h.el);
    expect(s.querySelectorAll(":scope > .og-feed .og-ach-row").length).toBe(6);
    const det = s.querySelector("details")!;
    expect(det.querySelector("summary")!.textContent).toBe(`Show all (${all.length})`);
    expect(h.calls.some((c) => c.startsWith("userAch:"))).toBe(false); // nothing loaded until opened
    det.open = true; det.dispatchEvent(new Event("toggle")); await settle();
    const groups = Array.from(det.querySelectorAll(".og-ach-group"));
    expect(groups.map((g) => g.querySelector(".og-ach-group-toggle")!.textContent)).toEqual(["Mini Old Games2/67", "HELLVAULT15/20"]);
    // IV-A.6 C: groups start collapsed; expanding renders the rows already loaded
    expect(det.querySelectorAll(".og-ach-row").length).toBe(0);
    for (const g of groups) g.querySelector<HTMLButtonElement>(".og-ach-group-toggle")!.click();
    expect(det.querySelectorAll(".og-ach-row").length).toBe(all.length);
    expect(text(groups[1])).toContain("Kill your first monster.");
    det.open = false; det.dispatchEvent(new Event("toggle")); det.open = true; det.dispatchEvent(new Event("toggle")); await settle();
    expect(h.calls.filter((c) => c.startsWith("userAch:")).length).toBe(1);
  });

  it("when the full list cannot be loaded, it says that only the newest 12 are shown", async () => {
    const h = await open({ user: A, catalog, achievements, userAchievementsError: "network down",
      profiles: { alice: profileOf({ recent_achievements: recent, counts: { runs: 3, games: 2, achievements: all.length, friends: 0 } }) } });
    await h.go({ section: "profile" });
    const det = achSection(h.el).querySelector("details")!;
    det.open = true; det.dispatchEvent(new Event("toggle")); await settle();
    expect(text(det)).toContain("Showing only the newest 12 (server limit)");
    expect(det.querySelectorAll(".og-ach-row").length).toBe(6);
  });

  it("restricted profile: no achievements and no request", async () => {
    const h = await open({ user: A, catalog, achievements, profiles: { zed: { ...profileOf({ recent_achievements: [] }), id: U(9), username: "Zed", relation: "none", restricted: true } } });
    await h.go({ section: "profile", profileName: "Zed" });
    expect(achSection(h.el)).toBeUndefined();
    expect(h.calls.some((c) => c.startsWith("userAch:") || c.startsWith("achDefs:"))).toBe(false);
  });
});

describe("A3: never played / earlier progress without sessions / recorded sessions", () => {
  it("profile game cards", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf({ games: [
      pg("hellvault", "HELLVAULT", { runs: 0, playtime_ms: 0, achievements: 3, last_played_at: null }),
      pg("mini-old-games", "Mini Old Games", { runs: 5, last_played_at: iso(3) }),
      pg("third-game", "Third", { runs: 0, playtime_ms: 0, achievements: 0, last_played_at: null }),
    ] }) } });
    await h.go({ section: "profile" });
    const cards = Array.from(h.el.querySelectorAll(".og-pgame"));
    expect(text(cards[0])).toContain("earlier progress imported, no sessions recorded yet");
    expect(text(cards[0])).not.toContain("not played yet");
    expect(text(cards[1])).toContain("last played");
    expect(text(cards[2])).toContain("not played yet");
  });

  it("playState rules", async () => {
    const { playState } = await import("../src/ui/play-state");
    expect(playState({})).toBe("never");
    expect(playState({ runs: 0, achievements: 0, stats: { best: 0 } })).toBe("never");
    expect(playState({ achievements: 2 })).toBe("history");
    expect(playState({ stats: { kills: 40 } })).toBe("history");
    expect(playState({ best: { floor: 3 } })).toBe("history");
    expect(playState({ runs: 4 })).toBe("history");
    expect(playState({ lastPlayedAt: iso(1) })).toBe("sessions");
  });
});

describe("A4: consistency after Refresh and an account switch", () => {
  it("account switch: the next profile shows the other account's achievements, never the cached ones", async () => {
    const h = await open({ user: A, catalog, achievements, userAchievements: { [A.id]: [unlocked("hellvault", "first_blood", 1)], [B.id]: [unlocked("mini-old-games", "first", 2)] },
      profiles: { alice: profileOf({ recent_achievements: recentOf([unlocked("hellvault", "first_blood", 1)]) }), bob: { ...profileOf({ recent_achievements: recentOf([unlocked("mini-old-games", "first", 2)]) }), id: B.id, username: "Bob" } } });
    await h.go({ section: "profile" });
    expect(text(achSection(h.el))).toContain("First blood");
    h.backend.switchTo(B); await settle();
    await h.go({ section: "profile" });
    expect(text(achSection(h.el))).toContain("First steps");
    expect(text(achSection(h.el))).not.toContain("First blood");
  });
});
