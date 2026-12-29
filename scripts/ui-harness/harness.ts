// Screenshot harness: renders the real HubView with a fake plugin (test/helpers/fake-hub.ts) in a browser page.
// Not part of the plugin build. Usage: bash scripts/ui-harness/shoot.sh <out-dir>
/* eslint-disable */
import { installObsidianDom } from "../../test/helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "../../test/helpers/fake-hub";
import { HubView } from "../../src/views/hub-view";
import { setLanguage } from "../../src/i18n";
import type { Profile, ReviewItem } from "../../src/backend";
import { newsUi } from "../../src/ui/screens/news";

installObsidianDom(window);

const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60000).toISOString();

const catalog = [
  game("mini-old-games", "Mini Old Games", { plugin_id: "good-old-games", description: "Classic mini games inside Obsidian: snake, tetris-like blocks, minesweeper and more." }),
  game("hellvault", "HELLVAULT", { plugin_id: "vault-shards", description: "A retro shooter in your vault. Fight through shards of the underworld." }),
  game("star-notes", "Star Notes", { description: "A space trading game made of markdown notes." }),
  game("deep-canvas", "Deep Canvas", { description: "Puzzle rooms drawn on a canvas." }),
  game("rune-cards", "Rune Cards", { description: "A deck builder with runes and spells." }),
  game("tiny-farm", "Tiny Farm", { description: "Grow a farm one daily note at a time." }),
];

const me: Profile = {
  id: "u1", username: "NomberTest", display_name: "Nomber", bio: "Testing ObsiGama 2.0.", avatar_url: null, created_at: iso(60 * 24 * 40),
  privacy: "public", relation: "self", restricted: false,
  counts: { runs: 128, games: 3, achievements: 17, friends: 2 },
  badges: [{ id: "welcome", name: "Welcome", description: "Joined", icon_url: null, awarded_at: iso(60 * 24 * 40) }, { id: "first-run", name: "First run", description: null, icon_url: null, awarded_at: iso(60 * 24 * 39) }],
  games: [
    { game_id: "mini-old-games", name: "Mini Old Games", icon_url: null, runs: 96, playtime_ms: 5.4e6 * 3, last_played_at: iso(30), achievements: 12, achievements_total: 30, stats: { best_snake: 84 }, best: null },
    { game_id: "hellvault", name: "HELLVAULT", icon_url: null, runs: 32, playtime_ms: 4.1e6, last_played_at: iso(60 * 26), achievements: 5, achievements_total: 20, stats: null, best: { kills: 311 } },
    { game_id: "star-notes", name: "Star Notes", icon_url: null, runs: 0, playtime_ms: 0, last_played_at: null, achievements: 0, achievements_total: 8, stats: null, best: null },
  ],
  recent_achievements: [
    { game_id: "mini-old-games", ach_id: "snake50", name: "Snake charmer", icon: "🐍", unlocked_at: iso(35) },
    { game_id: "hellvault", ach_id: "boss1", name: "First boss down", icon: "🔥", unlocked_at: iso(60 * 27) },
  ],
  friends: [{ id: "u2", username: "Ada", avatar_url: null }, { id: "u3", username: "Linus", avatar_url: null }],
  activity: [
    { kind: "achievement", game_id: "mini-old-games", ref: "snake50", payload: { name: "Snake charmer" }, created_at: iso(35), friend: null },
    { kind: "friend", game_id: null, ref: null, payload: {}, created_at: iso(60 * 5), friend: "Ada" },
    { kind: "joined", game_id: null, ref: null, payload: {}, created_at: iso(60 * 24 * 40), friend: null },
  ],
};

function many(n: number) {
  const out = [...catalog];
  for (let i = 0; i < n; i++) out.push(game(`gen-${i}`, `Generated Game ${String(i).padStart(3, "0")}`));
  return out;
}

const base: Scenario = {
  user: { id: "u1", username: "NomberTest" }, catalog, profiles: { nombertest: me },
  installed: ["good-old-games", "vault-shards", "deep-canvas-plugin"], enabled: ["good-old-games", "vault-shards"],
  linked: ["mini-old-games"], libraryIds: ["mini-old-games", "hellvault", "star-notes"],
  notices: [{ id: 1, kind: "friend_request", actor_id: "u4", actor_username: "Grace", actor_avatar_url: null, badge_id: null, badge_name: null, created_at: iso(12), read_at: null }],
  friends: [
    { user_id: "u2", username: "Ada", display_name: "Ada L.", avatar_url: null, status: "accepted", direction: "mutual", since: iso(400), last_seen_at: iso(20) },
    { user_id: "u4", username: "Grace", display_name: null, avatar_url: null, status: "pending", direction: "incoming", since: iso(12), last_seen_at: null },
  ],
};

// ---------- Stage IV-A (news & feed): invented screenshot data, never shipped ----------
const UU = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const datedCatalog = catalog.map((g, i) => ({ ...g, created_at: iso(60 * 24 * (3 + i * 9)) }));
const rv = (u: number, name: string, game: string, minAgo: number, up: boolean, body: string, editedMin = 0): ReviewItem => ({
  user_id: UU(u), game_id: game, recommend: up, body, created_at: iso(minAgo + editedMin), updated_at: iso(minAgo), username: name, display_name: null, avatar_url: null,
});
const reviews: ReviewItem[] = [
  rv(2, "Ada", "hellvault", 50, true, "The arena mode is brutal in the best way. Boss waves feel fair once you learn the patterns.", 600),
  rv(5, "Turing", "mini-old-games", 60 * 7, true, "Snake and minesweeper inside my vault. Perfect for a five-minute break between notes."),
  rv(6, "Hopper", "star-notes", 60 * 30, false, "Nice idea, but trading gets repetitive after an hour. Hoping for more events."),
  { ...rv(1, "NomberTest", "hellvault", 60 * 50, true, "Played it every evening this week. The pixel art is great and the controls feel tight on desktop."), user_id: "u1" },
  { ...rv(1, "NomberTest", "mini-old-games", 60 * 24 * 6, true, "My go-to quick game collection. Tetris-like blocks are my favourite."), user_id: "u1" },
];
const newsRows = [
  { id: 3, game_id: "hellvault", kind: "update", title: "HELLVAULT 1.4.0", summary: "Endless arena gets boss waves every 10 rounds, new shotgun skin, smoother mouse look.", body: "Arena\n- Boss waves every 10 rounds\n- New shotgun skin\n\nFixes\n- Smoother mouse look on high refresh displays", version: "1.4.0", source_url: "https://github.com/NOMBER/HELLVAULT/releases/tag/1.4.0", source_kind: "github_release", published_at: iso(30), status: "published", author: "NomberTest" },
  { id: 2, game_id: "hellvault", kind: "patch_notes", title: "Patch 1.3.2", summary: "Fixes a crash when the vault path contains spaces.", body: null, version: "1.3.2", source_url: "https://github.com/NOMBER/HELLVAULT/releases/tag/1.3.2", source_kind: "github_release", published_at: iso(60 * 24 * 5), status: "published", author: "NomberTest" },
  { id: 1, game_id: "hellvault", kind: "announcement", title: "Story campaign chapter 2 is in the works", summary: "Planned for the next major version. No date yet.", body: null, version: null, source_url: "https://github.com/NOMBER/HELLVAULT/discussions", source_kind: "developer", published_at: iso(60 * 24 * 12), status: "published", author: "NomberTest" },
];
const feedItems = () => {
  const out: any[] = [
    ...newsRows.map((n) => ({ key: "n:" + String(n.id).padStart(12, "0"), kind: n.kind, at: n.published_at, game_id: n.game_id, title: n.title, summary: n.summary, body: n.body, version: n.version, source_url: n.source_url, source_kind: n.source_kind, author: { id: "u1", username: "NomberTest" }, news_id: n.id })),
    ...datedCatalog.map((g) => ({ key: "g:" + g.id, kind: "new_game", at: g.created_at, game_id: g.id, title: g.name, summary: g.description, source_kind: "catalog" })),
    ...reviews.map((r) => ({ key: `r:${r.user_id}:${r.game_id}`, kind: "review", at: r.updated_at, game_id: r.game_id, body: r.body, recommend: r.recommend, created_at: r.created_at, author: { id: r.user_id, username: r.username } })),
  ];
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
};
const v9 = (canPublish = false) => ({
  feed: (a: any) => ({ items: feedItems().filter((i) => a.types.includes(i.kind)).filter((i) => !a.friends || (i.kind === "review" && i.author.id === UU(2))).filter((i) => !a.library || base.libraryIds!.includes(i.game_id)).slice(0, a.limit), next: null }),
  game: (a: any) => ({ items: newsRows.filter((n) => n.game_id === a.id), next: null, can_publish: canPublish }),
});
const s4: Scenario = { ...base, catalog: datedCatalog, reviews, statNames: {
  "mini-old-games": { "snake.best": "Snake: best score", "tetris.best": "Tetris: best score", "2048.best": "2048: best score", "minesweeper.wins": "Minesweeper: wins", "snake.runs": "Snake: games played", "tetris.runs": "Tetris: games played", "pong.wins": "Pong: wins", "memory.best": "Memory: best score", "sudoku.wins": "Sudoku: wins", "flappy.best": "Flappy Bird: best score" },
  hellvault: { k_boss: "Bosses defeated", max_zones: "Zones visited (best run)", lore_pages: "Diary pages found" },
} };

// profile with many stats per game (raw keys + metadata names), many achievements and badges
const richMe: Profile = {
  ...me,
  games: [
    { game_id: "mini-old-games", name: "Mini Old Games", icon_url: null, runs: 96, playtime_ms: 5.4e6 * 3, last_played_at: iso(30), achievements: 12, achievements_total: 30,
      stats: { "snake.best": 84, "tetris.best": 12040, "2048.best": 2048, "minesweeper.wins": 7, "snake.runs": 40, "tetris.runs": 31, "pong.wins": 3, "memory.best": 18, "sudoku.wins": 0, "flappy.best": 22, "an_extremely_long_statistic_name_without_any_label_at_all": 1, notes: "" },
      best: { best_snake: 84 } },
    { game_id: "hellvault", name: "HELLVAULT", icon_url: null, runs: 32, playtime_ms: 4.1e6, last_played_at: iso(60 * 26), achievements: 5, achievements_total: 20, stats: { k_boss: 2, max_zones: 4, lore_pages: 7, got_shotgun: 1 }, best: { best_floor: 9, kills: 311 } },
    { game_id: "star-notes", name: "Star Notes", icon_url: null, runs: 0, playtime_ms: 0, last_played_at: null, achievements: 0, achievements_total: 8, stats: null, best: null },
  ],
  recent_achievements: Array.from({ length: 14 }, (_, i) => ({ game_id: i % 2 ? "hellvault" : "mini-old-games", ach_id: "a" + i, name: ["Snake charmer", "First boss down", "Iron will", "Speedrunner", "Cartographer", "Chronicler", "Double brackets"][i % 7] + (i > 6 ? " II" : ""), icon: ["🐍", "🔥", "🛡", "⏱", "🗺️", "📜", "[["][i % 7], unlocked_at: iso(35 + i * 300) })),
  badges: [...me.badges!, { id: "b3", name: "Collector", description: "Own 3 games", icon_url: null, awarded_at: iso(60 * 24 * 20) }, { id: "b4", name: "Achievement hunter with a long name", description: null, icon_url: null, awarded_at: iso(60 * 24 * 10) }],
};
const longMe: Profile = {
  ...richMe, id: "u7", username: "A_very_long_nick_20", display_name: "Display name that is quite long for a header", avatar_url: null, relation: "friend",
  games: [{ ...richMe.games![1], name: "A game with an exceptionally long title that keeps going and going" }, richMe.games![0]],
};

const scenarios: Record<string, { sc: Scenario; route?: any; prefs?: any; lang?: string; news?: any }> = {
  "news-feed": { sc: { ...s4, news: v9() }, route: { section: "news" } },
  "news-filters": { sc: { ...s4, news: v9() }, route: { section: "news" }, news: { type: "reviews", friends: true, library: false } },
  "news-library": { sc: { ...s4, news: v9() }, route: { section: "news" }, news: { type: "news", friends: false, library: true } },
  "news-v7": { sc: s4, route: { section: "news" } },
  "news-light": { sc: { ...s4, news: v9(), settings: { theme: "light" } }, route: { section: "news" } },
  "news-ru": { sc: { ...s4, news: v9() }, lang: "ru", route: { section: "news" } },
  "news-compact": { sc: { ...s4, news: v9() }, route: { section: "news" } },
  "news-offline": { sc: { ...s4, online: false }, route: { section: "news" } },
  "game-updates": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "hellvault", gameTab: "updates" } },
  "game-updates-publisher": { sc: { ...s4, news: v9(true) }, route: { section: "game", gameId: "hellvault", gameTab: "updates" } },
  "game-updates-v7": { sc: s4, route: { section: "game", gameId: "hellvault", gameTab: "updates" } },
  "game-about-news": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "hellvault", gameTab: "about" } },
  "game-reviews-friends": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "hellvault", gameTab: "reviews" } },
  "profile-reviews": { sc: { ...s4, news: v9() }, route: { section: "profile" } },
  "home-news": { sc: { ...s4, news: v9() } },
  "home-news-v7": { sc: s4 },
  home: { sc: base },
  library: { sc: base, route: { section: "library" } },
  "library-list": { sc: base, route: { section: "library" }, prefs: { libraryView: "list" } },
  catalog: { sc: base, route: { section: "catalog" } },
  game: { sc: base, route: { section: "game", gameId: "hellvault", gameTab: "about" } },
  "game-achievements": { sc: { ...base, achievements: { hellvault: [
    { ach_id: "boss1", name: "First boss down", description: "Defeat the first guardian.", icon: "🔥", hidden: false, sort_order: 1 },
    { ach_id: "noheal", name: "Iron will", description: "Clear a floor without healing.", icon: "🛡", hidden: false, sort_order: 2 },
    { ach_id: "secret", name: "Secret", description: "spoiler", icon: "👹", hidden: true, sort_order: 3 },
    { ach_id: "speed", name: "Speedrunner", description: "Finish in under 10 minutes.", icon: "⏱", hidden: false, sort_order: 4 },
  ] }, myAchievements: { hellvault: [{ ach_id: "boss1", unlocked_at: iso(60 * 27) }] } }, route: { section: "game", gameId: "hellvault", gameTab: "achievements" } },
  "game-offline": { sc: { ...base, online: false, progress: { hellvault: { stats: { runs: 32, kills: 311, best_floor: 9 }, achievements: 5, pending: 2, lastSyncAt: null, connect: true } } }, route: { section: "game", gameId: "hellvault", gameTab: "about" } },
  "game-leaderboards": { sc: { ...base,
    leaderboards: { hellvault: [{ lb_id: "best_floor", name: "Best floor", sort: "desc" }, { lb_id: "kills", name: "Kills", sort: "desc" }] },
    boards: { "hellvault:best_floor": [
      { rank: 1, user_id: "u2", username: "Ada", avatar_url: null, value: 14, achieved_at: iso(60) },
      { rank: 2, user_id: "u5", username: "Turing", avatar_url: null, value: 12, achieved_at: iso(600) },
      { rank: 3, user_id: "u1", username: "NomberTest", avatar_url: null, value: 9, achieved_at: iso(60 * 26) },
      { rank: 4, user_id: "u6", username: "Hopper", avatar_url: null, value: 7, achieved_at: iso(60 * 50) },
    ] } }, route: { section: "game", gameId: "hellvault", gameTab: "leaderboards" } },
  "profile-level": { sc: { ...base, levels: { u1: 6400 } }, route: { section: "profile" } },
  profile: { sc: base, route: { section: "profile" } },
  friends: { sc: base, route: { section: "friends" } },
  light: { sc: { ...base, settings: { theme: "light" } } },
  native: { sc: { ...base, settings: { theme: "native" } }, route: { section: "library" } },
  ru: { sc: base, lang: "ru" },
  "ru-library": { sc: base, lang: "ru", route: { section: "library" } },
  empty: { sc: { user: { id: "u9", username: "Newbie" }, catalog, profiles: { newbie: { ...me, id: "u9", username: "Newbie", games: [], counts: { runs: 0, games: 0, achievements: 0, friends: 0 }, recent_achievements: [], activity: [], badges: [], friends: [] } } } },
  guest: { sc: { ...base, user: null } },
  offline: { sc: { ...base, online: false }, route: { section: "library" } },
  "network-error": { sc: { ...base, networkError: "Failed to fetch" }, route: { section: "catalog" } },
  "many-games": { sc: { ...base, catalog: many(520), installed: [...base.installed!, ...Array.from({ length: 520 }, (_, i) => `gen-${i}-plugin`)] }, route: { section: "library" } },
  auth: { sc: { ...base, user: null }, route: { section: "auth" } },
  compact: { sc: base },
  // ---------- QA pass (t65u): every screen, edge cases ----------
  "qa-home": { sc: s4 },
  "qa-news": { sc: { ...s4, news: v9() }, route: { section: "news" } },
  "qa-news-long": { sc: { ...s4, reviews: [rv(7, "A_very_long_nickname", "hellvault", 20, true, ("This review is long on purpose to check that the feed stays readable. ").repeat(12)), ...reviews] }, route: { section: "news" } },
  "qa-news-active": { sc: { ...s4, news: v9() }, route: { section: "news" }, news: { type: "reviews", friends: true, library: true } },
  "qa-library": { sc: s4, route: { section: "library" } },
  "qa-catalog": { sc: s4, route: { section: "catalog" } },
  "qa-game": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "hellvault", gameTab: "about" } },
  "qa-game-mog": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "mini-old-games", gameTab: "about" } },
  "qa-game-updates": { sc: { ...s4, news: v9() }, route: { section: "game", gameId: "hellvault", gameTab: "updates" } },
  "qa-game-reviews": { sc: s4, route: { section: "game", gameId: "hellvault", gameTab: "reviews" } },
  "qa-friends": { sc: s4, route: { section: "friends" } },
  "qa-notifications": { sc: s4, route: { section: "notifications" } },
  "qa-profile": { sc: { ...s4, profiles: { nombertest: richMe } }, route: { section: "profile" } },
  "qa-profile-level": { sc: { ...s4, profiles: { nombertest: richMe }, levels: { u1: 6400 } }, route: { section: "profile" } },
  "qa-profile-long": { sc: { ...s4, profiles: { nombertest: richMe, [longMe.username.toLowerCase()]: longMe } }, route: { section: "profile", profileName: longMe.username } },
  "qa-profile-empty": { sc: { user: { id: "u9", username: "Newbie" }, catalog: datedCatalog, profiles: { newbie: { ...me, id: "u9", username: "Newbie", display_name: null, bio: null, games: [], counts: { runs: 0, games: 0, achievements: 0, friends: 0 }, recent_achievements: [], activity: [], badges: [], friends: [] } } }, route: { section: "profile" } },
  "qa-auth": { sc: { ...base, user: null }, route: { section: "auth" } },
  "qa-offline": { sc: { ...s4, online: false }, route: { section: "library" } },
  "qa-offline-news": { sc: { ...s4, online: false }, route: { section: "news" } },
  medium: { sc: base, route: { section: "library" } },
};

async function main() {
  const q = new URLSearchParams(location.search);
  const name = q.get("s") ?? "home";
  const s = scenarios[name];
  (globalThis as any).__ogLang = s.lang ?? "en";
  const themeQ = q.get("theme");
  const langQ = q.get("lang");
  const sc: Scenario = themeQ ? { ...s.sc, settings: { ...(s.sc.settings ?? {}), theme: themeQ as any } } : s.sc;
  const lang = langQ ?? s.lang ?? "en";
  (globalThis as any).__ogLang = lang;
  const f = makeFakePlugin(sc);
  setLanguage(f.plugin.settings.language, lang);
  await f.prefs.load();
  if (s.prefs) f.prefs.setDevice(s.prefs);
  if (name === "home" || name === "library") { f.prefs.toggleFavorite("srv1:u1", "hellvault"); }
  const view = new HubView({ app: f.app } as any, f.plugin);
  document.getElementById("pane")!.appendChild(view.containerEl);
  view.containerEl.addClass("workspace-leaf-content");
  view.containerEl.setAttribute("data-type", "obsigama-hub");
  await view.onOpen();
  if (s.news) newsUi.query = { ...s.news };
  if (name === "game-reviews-friends") (await import("../../src/ui/screens/game")).reviewScopeUi.friends = true;
  if (s.route) (view as any).go(s.route);
  if (name === "profile-reviews" || name.startsWith("home-news")) {
    await new Promise((r) => setTimeout(r, 300));
    const sel = name === "profile-reviews" ? ".og-profile-reviews" : ".og-home-news";
    const target = document.querySelector<HTMLElement>(sel);
    let box = target?.parentElement ?? null;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (target && box) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
  }
  await new Promise((r) => setTimeout(r, 200));
  if (q.get("qa")) qaReport(view.contentEl);
  document.body.setAttribute("data-ready", "1");
}
/** Layout facts for scripts/ui-harness/qa.sh: horizontal overflow and the left edges of the page column's blocks. */
function qaReport(root: HTMLElement): void {
  const content = root.querySelector<HTMLElement>(".og-content");
  const over: string[] = [];
  const cw = content?.clientWidth ?? 0;
  if (content && content.scrollWidth > content.clientWidth + 1) over.push(`og-content ${content.scrollWidth}>${content.clientWidth}`);
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) over.push(`document ${document.documentElement.scrollWidth}>${document.documentElement.clientWidth}`);
  // any element sticking out of the content column (ignores visually hidden helpers)
  if (content) {
    const r = content.getBoundingClientRect();
    for (const el of Array.from(content.querySelectorAll<HTMLElement>("*"))) {
      const b = el.getBoundingClientRect();
      if (!b.width || el.closest(".og-visually-hidden, details:not([open]) > :not(summary)")) continue;
      if (b.right > r.right + 1 || b.left < r.left - 1) { over.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${Math.round(b.left)}..${Math.round(b.right)} vs ${Math.round(r.left)}..${Math.round(r.right)}`); if (over.length > 8) break; }
    }
  }
  const page = content?.querySelector<HTMLElement>(":scope > .og-page") ?? content;
  const lefts: Record<string, number> = {};
  for (const el of Array.from(page?.children ?? []) as HTMLElement[]) {
    if (el.classList.contains("og-visually-hidden") || !el.getBoundingClientRect().width) continue;
    lefts[[...el.classList].slice(0, 3).join(".") || el.tagName] = Math.round(el.getBoundingClientRect().left);
  }
  const pre = document.createElement("pre");
  pre.id = "qa-out";
  pre.textContent = JSON.stringify({ cw, over, lefts });
  document.body.appendChild(pre);
}

void main();
