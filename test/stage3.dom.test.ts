// @vitest-environment jsdom
// Stage III screens in the real HubView: game page (progress, details, achievements tab, reviews privacy note),
// catalog categories from real metadata, profile showcase and levels ("pending server update" without v8).
import { beforeEach, describe, expect, it } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { catalogUi } from "../src/ui/screens/catalog";
import { statLabel } from "../src/ui/game-stats";
import { leaderboardUi } from "../src/ui/leaderboard";
import type { Profile, ProfileGame } from "../src/backend";

installObsidianDom(window);

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 8; i++) await tick(); }

const catalog = [
  game("mini-old-games", "Mini Old Games", { plugin_id: "good-old-games", repo_url: "https://github.com/NOMBER/mini-old-games" }),
  game("hellvault", "HELLVAULT", { plugin_id: "vault-shards" }),
  game("star-notes", "Star Notes", { description: null }),
];
const pg = (id: string, name: string, extra: Partial<ProfileGame> = {}): ProfileGame => ({
  game_id: id, name, icon_url: null, runs: 0, playtime_ms: 0, last_played_at: null, achievements: 0, achievements_total: 0, stats: null, best: null, ...extra,
});
const profileOf = (id: string, username: string, games: ProfileGame[] = [], extra: Partial<Profile> = {}): Profile => ({
  id, username, display_name: null, avatar_url: null, created_at: new Date(0).toISOString(), privacy: "public",
  relation: "self", restricted: false, counts: { runs: 0, games: games.length, achievements: 0, friends: 0 }, games,
  recent_achievements: [], activity: [], badges: [], friends: [], ...extra,
});
const A = { id: "ua", username: "Alice" };

async function open(sc: Scenario) {
  const f = makeFakePlugin(sc);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}
const text = (el: HTMLElement) => el.textContent ?? "";

beforeEach(() => { setLanguage("en"); catalogUi.search = ""; leaderboardUi.clear(); });

describe("game page (Stage III)", () => {
  it("About shows synced progress, details and a source link; no achievements or reviews request yet", async () => {
    const me = profileOf("ua", "Alice", [pg("hellvault", "HELLVAULT", { runs: 12, playtime_ms: 3_600_000, achievements: 2, achievements_total: 5, best: { best_floor: 7 }, stats: { maxCombo: 30 } })]);
    const h = await open({ user: A, catalog, profiles: { alice: me }, libraryIds: ["hellvault"], installed: ["vault-shards"], enabled: ["vault-shards"], linked: ["hellvault"] });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "about" });
    const t = text(h.el);
    expect(t).toContain("Your progress");
    expect(t).toContain("From your ObsiGama account");
    expect(t).toContain("2/5");
    expect(t).toContain("Best floor");
    expect(t).toContain("Max combo");
    expect(t).toContain("Playable offline");
    expect(h.el.querySelector(".og-game-band")).not.toBeNull();
    expect(h.calls.some((c) => c.startsWith("ach:") || c.startsWith("reviews:"))).toBe(false);
  });

  it("offline: progress from the game's file in this vault, achievements tab says it needs a connection", async () => {
    const h = await open({ user: A, online: false, catalog, installed: ["vault-shards"], enabled: ["vault-shards"],
      progress: { hellvault: { stats: { runs: 4, kills: 99 }, achievements: 1, pending: 3, lastSyncAt: null, connect: true } } });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "about" });
    expect(text(h.el)).toContain("From the game's file in this vault");
    expect(text(h.el)).toContain("Waiting to sync");
    await h.go({ section: "game", gameId: "hellvault", gameTab: "achievements" });
    expect(text(h.el)).toContain("Achievements need a connection.");
    expect(h.calls).toEqual([]);
  });

  it("missing data: no description, no progress, no achievements are said plainly", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    await h.go({ section: "game", gameId: "star-notes", gameTab: "about" });
    expect(text(h.el)).toContain("No description yet.");
    expect(text(h.el)).toContain("No progress recorded yet");
    await h.go({ section: "game", gameId: "star-notes", gameTab: "achievements" });
    expect(text(h.el)).toContain("no achievements on the server yet");
  });

  it("achievements tab: unlocked first, hidden locked ones masked, loaded once per game", async () => {
    const defs = [
      { ach_id: "a1", name: "First blood", description: "Win once", icon: "🗡", hidden: false, sort_order: 1 },
      { ach_id: "a2", name: "Secret boss", description: "spoiler!", icon: "👹", hidden: true, sort_order: 2 },
      { ach_id: "a3", name: "Collector", description: null, icon: null, hidden: false, sort_order: 3 },
    ];
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, achievements: { hellvault: defs },
      myAchievements: { hellvault: [{ ach_id: "a3", unlocked_at: "2026-12-01T10:00:00Z" }] } });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "achievements" });
    const names = [...h.el.querySelectorAll(".og-ach-name")].map((n) => n.textContent);
    expect(names).toEqual(["Collector", "First blood", "Hidden achievement"]);
    expect(text(h.el)).not.toContain("spoiler!");
    expect(text(h.el)).not.toContain("Secret boss");
    expect(text(h.el)).toContain("1 of 3 achievements");
    expect(h.el.querySelector('[role="progressbar"]')).not.toBeNull();
    await h.go({ section: "game", gameId: "hellvault", gameTab: "about" });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "achievements" });
    expect(h.calls.filter((c) => c === "ach:hellvault")).toHaveLength(1);
  });

  it("reviews: the form tells who can see my review (friends only by default)", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, libraryIds: ["hellvault"] });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "reviews" });
    expect(text(h.el)).toContain("visible to your friends only");
  });
});

describe("catalog categories (real metadata only)", () => {
  it("offers Open source only when a game has a repository, and filters by it", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    await h.go({ section: "catalog" });
    const radios = [...h.el.querySelectorAll<HTMLElement>(".og-filters [role=radio]")];
    expect(radios.map((r) => r.textContent)).toContain("Open source");
    expect(radios.map((r) => r.textContent)).not.toContain("Connected");
    radios.find((r) => r.textContent === "Open source")!.click();
    await settle();
    expect([...h.el.querySelectorAll(".og-cat-card .og-cat-name, .og-cat-card h3")].map((n) => n.textContent)).toEqual(["Mini Old Games"]);
  });

  it("no category without metadata", async () => {
    const plain = [game("a-game", "A"), game("b-game", "B")];
    const h = await open({ user: A, catalog: plain, profiles: { alice: profileOf("ua", "Alice") } });
    await h.go({ section: "catalog" });
    const labels = [...h.el.querySelectorAll<HTMLElement>(".og-filters [role=radio]")].map((r) => r.textContent);
    expect(labels).not.toContain("Open source");
    expect(labels).not.toContain("Connected");
  });
});

describe("profile (Stage III)", () => {
  const games = [
    pg("hellvault", "HELLVAULT", { runs: 3, playtime_ms: 600_000 }),
    pg("mini-old-games", "Mini Old Games", { runs: 40, playtime_ms: 7_200_000, achievements: 3, achievements_total: 10 }),
    pg("star-notes", "Star Notes"),
  ];
  it("without the v8 server: showcase from the profile, levels shown as pending, no levels request", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice", games, { badges: [{ id: "welcome", name: "Welcome", description: null, icon_url: null, awarded_at: "2026-01-01T00:00:00Z" }] }) } });
    await h.go({ section: "profile" });
    expect(text(h.el)).toContain("Showcase");
    const show = [...h.el.querySelectorAll(".og-showcase-name")].map((n) => n.textContent);
    expect(show).toEqual(["Mini Old Games", "HELLVAULT"]);
    expect(text(h.el)).toContain("Levels and XP arrive with a server update");
    expect(h.el.querySelector(".og-level-badge")).toBeNull();
    expect(h.calls).not.toContain("levels");
  });

  it("with the v8 server: real level from the server's XP", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice", games) }, levels: { ua: 450 } });
    await h.go({ section: "profile" });
    expect(h.el.querySelector(".og-level-badge")?.textContent).toBe("3");
    expect(text(h.el)).toContain("150 / 300 XP");
    expect(h.calls.filter((c) => c === "levels")).toHaveLength(1);
  });

  it("restricted profile: no level, no showcase", async () => {
    const other = { ...profileOf("uz", "Zed", games), relation: "none" as const, restricted: true };
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice"), zed: other }, levels: { uz: 9999 } });
    await h.go({ section: "profile", profileName: "Zed" });
    expect(text(h.el)).toContain("visible to friends only");
    expect(h.el.querySelector(".og-level")).toBeNull();
    expect(h.el.querySelector(".og-showcase")).toBeNull();
  });
});

describe("stat labels", () => {
  it("turns keys into words", () => {
    expect(statLabel("best_floor")).toBe("Best floor");
    expect(statLabel("maxCombo")).toBe("Max combo");
    expect(statLabel("x")).toBe("X");
  });
});

describe("leaderboards tab (existing get_leaderboard, Stage IV groundwork)", () => {
  const rows = [
    { rank: 1, user_id: "uz", username: "Zed", avatar_url: null, value: 900, achieved_at: "2026-12-01T00:00:00Z" },
    { rank: 2, user_id: "uf", username: "Fran", avatar_url: null, value: 700, achieved_at: "2026-12-01T00:00:00Z" },
    { rank: 3, user_id: "ua", username: "Alice", avatar_url: null, value: 500, achieved_at: "2026-12-01T00:00:00Z" },
  ];
  const sc = (): Scenario => ({
    user: A, catalog, profiles: { alice: profileOf("ua", "Alice") },
    leaderboards: { hellvault: [{ lb_id: "best_floor", name: "Best floor", sort: "desc" }, { lb_id: "kills", name: null, sort: "desc" }] },
    boards: { "hellvault:best_floor": rows },
    friends: [{ user_id: "uf", username: "Fran", display_name: null, avatar_url: null, status: "accepted", direction: "mutual", since: "2026-01-01T00:00:00Z", last_seen_at: null }],
  });

  it("loads nothing until opened; shows global ranks, marks me, offers only the all-time period", async () => {
    const h = await open(sc());
    await h.go({ section: "game", gameId: "hellvault", gameTab: "about" });
    expect(h.calls.some((c) => c.startsWith("lb"))).toBe(false);
    await h.go({ section: "game", gameId: "hellvault", gameTab: "leaderboards" });
    const names = [...h.el.querySelectorAll(".og-lb-player span")].map((n) => n.textContent);
    expect(names).toEqual(["Zed", "Fran", "Alice (you)"]);
    expect(h.el.querySelector("tr.is-me .og-lb-rank")?.textContent).toBe("3");
    expect(text(h.el)).toContain("Weekly and monthly boards come with a later server update.");
    const periods = [...h.el.querySelectorAll<HTMLOptionElement>(".og-lb-bar select")[1].options].map((o) => o.value);
    expect(periods).toEqual(["all"]);
    expect(h.calls).not.toContain("friends");
  });

  it("Friends keeps the global rank and only me + accepted friends", async () => {
    const h = await open(sc());
    await h.go({ section: "game", gameId: "hellvault", gameTab: "leaderboards" });
    [...h.el.querySelectorAll<HTMLElement>(".og-lb-bar [role=radio]")].find((b) => b.textContent === "Friends")!.click();
    await settle();
    const ranks = [...h.el.querySelectorAll(".og-lb-rank")].map((n) => n.textContent);
    expect(ranks).toEqual(["2", "3"]);
    expect(text(h.el)).toContain("among the top 3 players");
    expect(h.calls.filter((c) => c === "friends")).toHaveLength(1);
  });

  it("a board without scores and a game without boards say so", async () => {
    const h = await open(sc());
    await h.go({ section: "game", gameId: "hellvault", gameTab: "leaderboards" });
    const sel = h.el.querySelector<HTMLSelectElement>(".og-lb-bar select")!;
    sel.value = "kills"; sel.dispatchEvent(new Event("change"));
    await settle();
    expect(text(h.el)).toContain("No scores yet.");
    await h.go({ section: "game", gameId: "star-notes", gameTab: "leaderboards" });
    expect(text(h.el)).toContain("no leaderboards yet");
  });
});
