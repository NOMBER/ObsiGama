// @vitest-environment jsdom
// UI & UX quality pass (t65u): regressions for the defects found.
// - one page column: every screen block (the Levels card included) sits in .og-page; no CSS rule can shift a block
//   horizontally (the Levels card started further left on wide panes: `.og-level { margin: X 0 }` overrode the
//   auto margins of `.og-content > *`)
// - profile game cards: all stats kept (the old card cut them to 6), manifest names, "More" disclosure, Open game
// - profile composition order, empty profile; long reviews clamp in place; feed keyboard; Load more keeps the
//   scroll position and moves focus to the first new card; filters keep focus and aria-pressed after re-render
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

describe("P0: one page column, Levels aligned with every other block", () => {
  it("CSS: width and centring only on .og-page; no direct-child rule, no negative margins", () => {
    expect(css).not.toMatch(/\.og-content\s*>\s*\*/);
    expect(css).toMatch(/\.og-page\s*\{[^}]*max-width:\s*1180px;[^}]*margin-inline:\s*auto/);
    // no negative horizontal margin anywhere (left / right / inline / shorthand)
    expect(css).not.toMatch(/margin(-left|-right|-inline(-start|-end)?)?:[^;}]*(\s|:|\()-\d/);
    expect(css).toMatch(/\.og-level\s*\{[^}]*margin-block:/);
    expect(css).not.toMatch(/\.og-level\s*\{[^}]*margin:\s/);
  });

  for (const levels of [null, { [U(1)]: 6400 }]) {
    it(`profile (${levels ? "real XP" : "pending server update"}): the Levels card is a block of the single page column`, async () => {
      const h = await open({ user: A, catalog, profiles: { alice: profileOf({ games: [pg("hellvault", "HELLVAULT")] }) }, levels });
      await h.go({ section: "profile" });
      const pages = h.el.querySelectorAll(".og-content > .og-page");
      expect(pages.length).toBe(1);
      expect(h.el.querySelectorAll(".og-content > :not(.og-page)").length).toBe(0);
      const level = h.el.querySelector(".og-level")!;
      expect(level).not.toBeNull();
      expect(level.parentElement).toBe(pages[0]);
      expect(h.el.querySelector(".og-profile-head")!.parentElement).toBe(pages[0]);
    });
  }

  it("every screen renders into the page column", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf() } });
    for (const section of ["home", "news", "library", "catalog", "friends", "notifications", "profile"]) {
      await h.go({ section });
      expect(h.el.querySelectorAll(".og-content > :not(.og-page)").length).toBe(0);
      expect(h.el.querySelector(".og-content > .og-page")!.children.length).toBeGreaterThan(0);
    }
  });
});

describe("P1: profile game cards", () => {
  const many = { "snake.best": 84, "tetris.best": 12040, "2048.best": 2048, "minesweeper.wins": 7, "snake.runs": 40, "tetris.runs": 31, "pong.wins": 3, "memory.best": 18, "sudoku.wins": 0, "flappy.best": 22, "a_very_long_statistic_name_nobody_translated": 1, notes: "" };
  it("all 13 stats kept: 4 in the grid, 9 under More; manifest names; empty shown as —", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf({ games: [pg("mini-old-games", "Mini Old Games", { stats: many, best: { best_snake: 84 } })] }) },
      statNames: { "mini-old-games": { "snake.best": "Snake: best score", "tetris.best": "Tetris: best score" } } });
    await h.go({ section: "profile" });
    const card = h.el.querySelector<HTMLElement>(".og-pgame")!;
    expect(card.querySelectorAll(".og-stat-cell").length).toBe(4);
    const more = card.querySelector<HTMLDetailsElement>("details.og-stat-more")!;
    expect(more.querySelector("summary")!.textContent).toBe("More (9)");
    expect(card.querySelectorAll(".og-stat-cell, .og-stat-row").length).toBe(13);
    expect(text(card)).toContain("Snake: best score");
    expect(text(card)).toContain("A very long statistic name nobody translated");
    expect(card.querySelector(".og-stat-row.is-empty dd")!.textContent).toBe("—");
    expect(h.calls.filter((c) => c === "statNames").length).toBe(1);
  });

  it("Open game goes to the game page; a game without stats has no grid and no More", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf({ games: [pg("hellvault", "HELLVAULT")] }) } });
    await h.go({ section: "profile" });
    const card = h.el.querySelector<HTMLElement>(".og-pgame")!;
    expect(card.querySelector(".og-stat-grid, details")).toBeNull();
    expect(text(card)).toContain("Achievements 1/4");
    expect(h.calls).not.toContain("statNames"); // nothing to label, no request
    card.querySelector<HTMLButtonElement>(".og-pgame-open")!.click();
    await settle();
    expect(h.el.querySelector(".og-game-hero, .og-game-band")).not.toBeNull();
  });
});

describe("P2: profile composition", () => {
  it("order: header, level, stats, badges, showcase, games, achievements, reviews, activity", async () => {
    const p = profileOf({
      games: [pg("hellvault", "HELLVAULT")],
      badges: [{ id: "w", name: "Welcome", description: null, icon_url: null, awarded_at: iso(1) }],
      recent_achievements: Array.from({ length: 9 }, (_, i) => ({ game_id: "hellvault", ach_id: "a" + i, name: "Ach " + i, icon: null, unlocked_at: iso(i) })),
      activity: [{ kind: "joined", game_id: null, ref: null, payload: {}, created_at: iso(0), friend: null }],
    });
    const h = await open({ user: A, catalog, profiles: { alice: p }, reviews: [rev(1, "Mine", 5)] });
    await h.go({ section: "profile" });
    const page = h.el.querySelector(".og-page")!;
    const order = Array.from(page.children).map((c) => c.classList.contains("og-section") ? (c.querySelector(".og-section-title")?.textContent ?? "") : c.className.split(" ").find((x) => x.startsWith("og-")) ?? "");
    const idx = (s: string) => order.findIndex((o) => o.includes(s));
    expect(idx("og-profile-head")).toBe(0);
    for (const [a, b] of [["og-profile-head", "og-card"], ["og-card", "og-stats"], ["og-stats", "Badges"], ["Badges", "Showcase"], ["Showcase", "Games"], ["Games", "Recent achievements"], ["Recent achievements", "Reviews"], ["Reviews", "activity"]] as const) {
      expect(idx(a), `${a} before ${b} in ${order.join(" / ")}`).toBeLessThan(idx(b));
    }
    // many achievements: 6 shown, the rest behind "Show all (9)"
    const ach = Array.from(page.querySelectorAll(".og-section")).find((s) => text(s).startsWith("Recent achievements"))!;
    expect(ach.querySelectorAll(":scope > .og-feed .og-feed-item").length).toBe(6);
    expect(ach.querySelector("details summary")!.textContent).toBe("Show all (9)");
  });

  it("empty own profile says how it fills up; privacy of others unchanged (restricted shows only the head)", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf({ counts: { runs: 0, games: 0, achievements: 0, friends: 0 } }), zed: { ...profileOf(), id: U(9), username: "Zed", relation: "none", restricted: true, games: [] } } });
    await h.go({ section: "profile" });
    expect(text(h.el)).toContain("Your profile fills up as you play connected games.");
    await h.go({ section: "profile", profileName: "Zed" });
    expect(h.el.querySelector(".og-pgame, .og-stats, .og-level")).toBeNull();
  });
});

describe("P3: News", () => {
  it("long review: full text in the DOM, clamped, Read more / Show less in place (aria-expanded, aria-controls)", async () => {
    const long = "Long review sentence. ".repeat(40);
    const h = await open({ user: A, catalog, reviews: [rev(2, long, 50)] });
    await h.go({ section: "news" });
    const p = h.el.querySelector<HTMLElement>(".og-feed-card .og-clamp")!;
    expect(p.textContent).toBe(long);
    const btn = h.el.querySelector<HTMLButtonElement>(".og-clamp-toggle")!;
    expect(btn.getAttribute("aria-controls")).toBe(p.id);
    expect(btn.textContent).toBe("Read more");
    const before = h.calls.length;
    btn.click();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(p.classList.contains("is-open")).toBe(true);
    expect(btn.textContent).toBe("Show less");
    expect(h.calls.length).toBe(before); // no request, no re-render
  });

  it("feed keyboard: Page Down / Page Up move between cards; positions are announced", async () => {
    const h = await open({ user: A, catalog, reviews: [rev(2, "one", 50), rev(3, "two", 40)] });
    await h.go({ section: "news" });
    const cards = Array.from(h.el.querySelectorAll<HTMLElement>(".og-feed-list[role=feed] > .og-feed-card"));
    expect(cards[0].getAttribute("aria-posinset")).toBe("1");
    expect(cards[0].getAttribute("aria-setsize")).toBe(String(cards.length));
    cards[0].focus();
    cards[0].dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    expect(document.activeElement).toBe(cards[1]);
    cards[1].dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    expect(document.activeElement).toBe(cards[0]);
  });

  it("Load more keeps the scroll position and focuses the first new card", async () => {
    const reviews = Array.from({ length: 25 }, (_, i) => rev(10 + i, "R" + i, 100 + i));
    const h = await open({ user: A, catalog, reviews });
    await h.go({ section: "news" });
    const scroller = h.el.querySelector<HTMLElement>(".og-content")!;
    scroller.scrollTop = 500;
    const more = Array.from(h.el.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Load more")!;
    more.focus();
    more.click();
    await settle();
    expect(h.el.querySelector<HTMLElement>(".og-content")!.scrollTop).toBe(500);
    const cards = h.el.querySelectorAll<HTMLElement>(".og-feed-list[role=feed] > .og-feed-card");
    expect(cards.length).toBe(27);
    expect(document.activeElement).toBe(cards[20]);
  });

  it("filter chips: aria-pressed and the focus survive the re-render", async () => {
    const h = await open({ user: A, catalog, reviews: [rev(2, "one", 50)] });
    await h.go({ section: "news" });
    const chip = () => Array.from(h.el.querySelectorAll<HTMLButtonElement>(".og-chip")).find((b) => text(b).includes("My library"))!;
    chip().focus();
    chip().click();
    await settle();
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(chip().classList.contains("is-on")).toBe(true);
    expect(document.activeElement).toBe(chip());
  });

  it("segmented keyboard selection keeps the focus on the chosen option", async () => {
    const h = await open({ user: A, catalog });
    await h.go({ section: "news" });
    const seg = () => Array.from(h.el.querySelectorAll<HTMLButtonElement>(".og-feed-bar .og-seg"));
    seg()[0].focus();
    seg()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle();
    expect(seg()[1].getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(seg()[1]);
  });
});

describe("P4: layout defects found in the audit", () => {
  it("segmented controls and game tabs wrap instead of overflowing a narrow pane", () => {
    expect(css).toMatch(/\.og-segmented\s*\{[^}]*flex-wrap:\s*wrap;[^}]*max-width:\s*100%/);
  });
  it("friends search: the field is not stretched to 240 px tall in its column card", () => {
    expect(css).toMatch(/\.og-friend-search > \.og-search\s*\{[^}]*flex:\s*0 0 auto/);
  });
  it("the scroll area contains absolutely positioned helpers (no document scrollbar from the hidden file input)", () => {
    expect(css).toMatch(/\.og-content\s*\{[^}]*position:\s*relative/);
  });
  it("navigating moves the focus to the new screen's heading (not lost to the body)", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf() } });
    const item = () => h.el.querySelector<HTMLElement>('.og-nav-item[data-section="news"]')!;
    item().focus();
    item().click();
    await settle();
    expect(document.activeElement).toBe(h.el.querySelector(".og-page-title"));
    expect(document.activeElement!.textContent).toBe("News");
  });
});
