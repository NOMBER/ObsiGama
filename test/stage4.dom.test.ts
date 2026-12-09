// @vitest-environment jsdom
// Stage IV-A in the real HubView: News feed (v7 fallback and draft v9), filters, Load more without duplicates,
// review privacy, review edit / delete reaching every view, game Updates tab, profile Reviews, dashboard news,
// account switch, Online off (zero requests), themes and small windows.
import { beforeEach, describe, expect, it } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { catalogUi } from "../src/ui/screens/catalog";
import { resetNewsUi } from "../src/ui/screens/news";
import { reviewScopeUi } from "../src/ui/screens/game";
import type { FriendRow, Profile, ReviewItem } from "../src/backend";

installObsidianDom(window);

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 10; i++) await tick(); }
const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const iso = (day: number, h = 10) => new Date(Date.UTC(2026, 10, day, h)).toISOString();
const A = { id: U(1), username: "Alice" };
const B = { id: U(2), username: "Bob" };

const catalog = [
  game("hellvault", "HELLVAULT", { plugin_id: "vault-shards", created_at: iso(20) }),
  game("mini-old-games", "Mini Old Games", { plugin_id: "good-old-games", created_at: iso(10) }),
];
const rev = (u: number, name: string, g: string, at: string, body: string, extra: Partial<ReviewItem> = {}): ReviewItem => ({
  user_id: U(u), game_id: g, recommend: true, body, created_at: at, updated_at: at, username: name, display_name: null, avatar_url: null, ...extra,
});
const friend = (u: number, name: string): FriendRow => ({ user_id: U(u), username: name, display_name: null, avatar_url: null, status: "accepted", direction: "mutual", since: iso(1), last_seen_at: null });
const profileOf = (id: string, username: string, extra: Partial<Profile> = {}): Profile => ({
  id, username, display_name: null, avatar_url: null, created_at: iso(1), privacy: "public", relation: "self", restricted: false,
  counts: { runs: 0, games: 0, achievements: 0, friends: 0 }, games: [], recent_achievements: [], activity: [], badges: [], friends: [], ...extra,
});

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
const btn = (el: HTMLElement, label: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent ?? "").trim() === label || b.textContent?.includes(label));
async function click(b: HTMLElement | undefined) { expect(b).toBeTruthy(); b!.click(); await settle(); }
const cards = (el: HTMLElement) => [...el.querySelectorAll(".og-feed-list[role=feed] .og-feed-card")];

beforeEach(() => { setLanguage("en"); catalogUi.search = ""; resetNewsUi(); reviewScopeUi.friends = false; });

describe("News feed on production v7 (no server update)", () => {
  it("says what needs the server update; shows new catalog games and visible reviews, newest first", async () => {
    const h = await open({ user: A, catalog, reviews: [rev(3, "Carol", "hellvault", iso(25), "Great shooter")] });
    await h.go({ section: "news" });
    expect(text(h.el)).toContain("need a server update");
    const c = cards(h.el);
    expect(c.length).toBe(3);
    expect(text(c[0] as HTMLElement)).toContain("Great shooter");
    expect(text(c[1] as HTMLElement)).toContain("HELLVAULT joined the catalog");
    expect(text(c[2] as HTMLElement)).toContain("Mini Old Games joined the catalog");
    expect(h.calls.some((x) => x === "feed" || x.startsWith("gameNews"))).toBe(false); // nothing v7 cannot answer
  });

  it("filters: Game news hides reviews; Player reviews hides games; My library and Friends only combine", async () => {
    const reviews = [rev(3, "Carol", "hellvault", iso(25), "Carol on HV"), rev(4, "Dan", "mini-old-games", iso(24), "Dan on MOG")];
    const h = await open({ user: A, catalog, reviews, libraryIds: ["mini-old-games"], friends: [friend(4, "Dan")] });
    await h.go({ section: "news" });
    await click(btn(h.el, "Game news"));
    expect(text(h.el)).not.toContain("Carol on HV");
    expect(cards(h.el).length).toBe(2);
    await click(btn(h.el, "Player reviews"));
    expect(cards(h.el).length).toBe(2);
    expect(text(h.el)).not.toContain("joined the catalog");
    await click(btn(h.el, "My library"));
    expect(cards(h.el).map((c) => c.textContent).join()).toContain("Dan on MOG");
    expect(cards(h.el).length).toBe(1);
    await click(btn(h.el, "My library"));
    await click(btn(h.el, "Friends only"));
    expect(text(h.el)).toContain("Friends only shows reviews written by your friends.");
    expect(cards(h.el).length).toBe(1);
    expect(text(h.el)).toContain("Dan on MOG");
    expect(btn(h.el, "Friends only")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("Load more: 20 per page, no duplicates, no request without a click (no polling)", async () => {
    const reviews = Array.from({ length: 30 }, (_, i) => rev(10 + i, "P" + i, "hellvault", iso(21, i % 24) .replace("T", "T"), "R" + i, { updated_at: new Date(Date.UTC(2026, 10, 21, 0, i)).toISOString(), created_at: new Date(Date.UTC(2026, 10, 21, 0, i)).toISOString() }));
    const h = await open({ user: A, catalog, reviews });
    await h.go({ section: "news" });
    expect(cards(h.el).length).toBe(20);
    const before = h.calls.filter((c) => c === "reviewsList").length;
    await tick(50);
    expect(h.calls.filter((c) => c === "reviewsList").length).toBe(before);
    await click(btn(h.el, "Load more"));
    const keys = cards(h.el).map((c) => c.textContent);
    expect(keys.length).toBe(32);
    expect(new Set(keys).size).toBe(32);
    expect(btn(h.el, "Load more")).toBeUndefined();
  });

  it("privacy: reviews the server hides (RLS) never appear, signed out or for a stranger", async () => {
    const reviews = [rev(5, "Priv", "hellvault", iso(26), "HIDDEN-REVIEW text"), rev(3, "Carol", "hellvault", iso(25), "Open text")];
    const canSeeReview = (viewer: string | null, r: ReviewItem) => r.user_id !== U(5) || viewer === U(5) || viewer === U(6);
    let h = await open({ user: null, catalog, reviews, canSeeReview });
    await h.go({ section: "news" });
    expect(text(h.el)).toContain("Open text");
    expect(text(h.el)).not.toContain("HIDDEN-REVIEW");
    expect(btn(h.el, "Friends only")).toBeUndefined(); // filters that need an account are hidden
    resetNewsUi();
    h = await open({ user: { id: U(6), username: "PrivFriend" }, catalog, reviews, canSeeReview, friends: [friend(5, "Priv")] });
    await h.go({ section: "news" });
    expect(text(h.el)).toContain("HIDDEN-REVIEW text");
  });

  it("account switch A -> B: A's feed, filters and friends' reviews are gone at once", async () => {
    const reviews = [rev(4, "Dan", "hellvault", iso(25), "Visible to A only")];
    const sc: Scenario = { user: A, catalog, reviews, friends: [friend(4, "Dan")], canSeeReview: (v) => v === A.id };
    const h = await open(sc);
    await h.go({ section: "news" });
    await click(btn(h.el, "Friends only"));
    expect(text(h.el)).toContain("Visible to A only");
    (h.plugin as any).backend.switchTo(B);
    sc.friends = [];
    await settle();
    await h.go({ section: "news" });
    expect(text(h.el)).not.toContain("Visible to A only");
    expect(btn(h.el, "Friends only")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("Online off: the feed, the dashboard news and the game Updates tab make zero requests", async () => {
    const h = await open({ user: A, online: false, catalog });
    await h.go({ section: "news" });
    expect(text(h.el)).toContain("The feed needs a connection");
    await h.go({ section: "home" });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "updates" });
    expect(text(h.el)).toContain("Updates need a connection.");
    expect(h.calls).toEqual([]);
  });
});

describe("reviews: edit / delete reach every view; profile Reviews", () => {
  it("posting and deleting my review updates the feed and my profile", async () => {
    const sc: Scenario = { user: A, catalog, libraryIds: ["hellvault"], reviews: [], profiles: { alice: profileOf(A.id, "Alice") } };
    const h = await open(sc);
    await h.go({ section: "news" });
    expect(text(h.el)).not.toContain("My first review");
    await h.go({ section: "game", gameId: "hellvault", gameTab: "reviews" });
    const ta = h.el.querySelector<HTMLTextAreaElement>(".og-review-form textarea")!;
    ta.value = "My first review";
    await click(btn(h.el, "Post review") ?? btn(h.el, "Post"));
    await h.go({ section: "news" });
    expect(text(h.el)).toContain("My first review");
    await h.go({ section: "profile" });
    expect(text(h.el)).toContain("Reviews");
    expect(text(h.el)).toContain("My first review");
    // delete through the backend (the form button calls the same method), then invalidate like the form does
    await (h.plugin as any).backend.deleteReview("hellvault");
    (h.view as any).data.reviewsChanged();
    await h.go({ section: "news" });
    expect(text(h.el)).not.toContain("My first review");
    await h.go({ section: "profile" });
    expect(text(h.el)).toContain("You have not reviewed a game yet.");
  });

  it("someone else's profile lists only reviews the server lets me see", async () => {
    const reviews = [rev(7, "Zed", "hellvault", iso(25), "Zed likes it")];
    const zed = profileOf(U(7), "Zed", { relation: "none" });
    const h = await open({ user: A, catalog, reviews, profiles: { zed } });
    await h.go({ section: "profile", profileName: "Zed" });
    expect(text(h.el)).toContain("Zed likes it");
    const h2 = await open({ user: A, catalog, reviews, profiles: { zed }, canSeeReview: () => false });
    await h2.go({ section: "profile", profileName: "Zed" });
    expect(text(h2.el)).not.toContain("Zed likes it");
  });

  it("game reviews tab: All / Friends", async () => {
    const reviews = [rev(4, "Dan", "hellvault", iso(25), "Dan's take"), rev(3, "Carol", "hellvault", iso(24), "Carol's take")];
    const h = await open({ user: A, catalog, reviews, friends: [friend(4, "Dan")] });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "reviews" });
    await click(btn(h.el.querySelector<HTMLElement>(".og-rev-scope")!, "Friends"));
    expect(text(h.el)).toContain("Dan's take");
    expect(text(h.el)).not.toContain("Carol's take");
  });
});

describe("draft v9 server (news feature)", () => {
  const items = [
    { key: "n:000000000002", kind: "update", at: iso(27), game_id: "hellvault", title: "HELLVAULT 1.4.0", summary: "Arena waves", version: "1.4.0",
      source_url: "https://github.com/NOMBER/HELLVAULT/releases/tag/1.4.0", source_kind: "github_release", author: { id: U(9), username: "Owner" }, news_id: 2 },
    { key: "n:000000000001", kind: "patch_notes", at: iso(26), game_id: "mini-old-games", title: "Patch 0.9.1", summary: "Fixes", source_url: "https://example.com/n", source_kind: "owner", news_id: 1 },
  ];
  const gameNews = { items: [
    { id: 2, game_id: "hellvault", kind: "update", title: "HELLVAULT 1.4.0", summary: "Arena waves", body: "Full notes", version: "1.4.0", source_url: "https://github.com/NOMBER/HELLVAULT/releases/tag/1.4.0", source_kind: "github_release", published_at: iso(27), status: "published", author: "Owner" },
  ], next: null, can_publish: false };

  it("feed uses get_feed with the filters, shows version, verified source and no v7 banner", async () => {
    const seen: any[] = [];
    const h = await open({ user: A, catalog, news: { feed: (a) => { seen.push(a); return { items, next: null }; }, game: () => gameNews } });
    await h.go({ section: "news" });
    expect(text(h.el)).not.toContain("need a server update");
    expect(text(h.el)).toContain("HELLVAULT 1.4.0");
    expect(text(h.el)).toContain("Release in the official repository");
    await click(btn(h.el, "My library"));
    expect(seen.at(-1)).toMatchObject({ library: true, friends: false, types: ["new_game", "update", "patch_notes", "announcement", "review"] });
    expect(h.calls).not.toContain("reviewsList");
  });

  it("game Updates tab: latest published version, history, source; never says 'update available'", async () => {
    const h = await open({ user: A, catalog, installed: ["vault-shards"], news: { feed: () => ({ items, next: null }), game: () => gameNews } });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "updates" });
    const t = text(h.el);
    expect(t).toContain("Latest published version");
    expect(t).toContain("1.4.0");
    expect(t).toContain("not compared with the version installed");
    expect(t.toLowerCase()).not.toContain("update available");
    expect(h.el.querySelector(".og-news-form")).toBeNull(); // not a publisher: no form
  });

  it("publishers (server says can_publish) get the form; validation runs before any request", async () => {
    const h = await open({ user: A, catalog, news: { feed: () => ({ items: [], next: null }), game: () => ({ ...gameNews, can_publish: true }) } });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "updates" });
    const form = h.el.querySelector<HTMLElement>(".og-news-form")!;
    expect(form).not.toBeNull();
    await click(btn(form, "Publish"));
    expect(text(form)).toContain("The title needs 3 to 120 characters.");
    expect(h.calls).not.toContain("saveNews");
  });
});

describe("game page, dashboard, layout", () => {
  it("v7: Updates tab says official updates arrive with a server update and shows the real catalog date", async () => {
    const h = await open({ user: A, catalog });
    await h.go({ section: "game", gameId: "hellvault", gameTab: "updates" });
    expect(text(h.el)).toContain("Official updates arrive with a server update");
    expect(text(h.el)).toContain("Added to the catalog on");
    expect(h.calls.some((c) => c.startsWith("gameNews"))).toBe(false);
  });

  it("dashboard shows the latest news block linking to News", async () => {
    const h = await open({ user: A, catalog, reviews: [rev(3, "Carol", "hellvault", iso(25), "Great shooter")] });
    await h.go({ section: "home" });
    const block = h.el.querySelector<HTMLElement>(".og-home-news")!;
    expect(block).not.toBeNull();
    expect(text(block)).toContain("Latest news");
    expect(block.querySelectorAll(".og-feed-card").length).toBeLessThanOrEqual(3);
    await click(btn(block, "All news"));
    expect(h.el.querySelector(".og-feed-list[role=feed]")).not.toBeNull();
  });

  it("RU labels, light theme and a narrow pane keep News in the navigation", async () => {
    const h = await open({ user: A, catalog, settings: { theme: "light", language: "ru" } });
    (h.view as any).size = "compact"; (h.view as any).applyLayout(); (h.view as any).rerender?.();
    await h.go({ section: "news" });
    expect(h.el.classList.contains("og-theme-light")).toBe(true);
    expect(h.el.classList.contains("og-size-compact")).toBe(true);
    expect([...h.el.querySelectorAll(".og-nav-label")].map((e) => e.textContent)).toContain("Новости");
    expect(text(h.el)).toContain("обновления сервера");
  });
});
