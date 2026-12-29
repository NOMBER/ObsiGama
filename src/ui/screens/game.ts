// Game page: hero (cover slot, art, install status, Play / Install / Enable, "Add to library"), then tabs:
// About (description, my progress, details), Achievements, Reviews. Achievements and reviews load only when their tab
// is open; the server applies the friends-only rule for reviews and RLS for achievements. Missing data is shown as
// missing, never filled in.
import type { CatalogGame, GameReviews } from "../../backend";
import { t, tn } from "../../i18n";
import { isStale } from "../../session-epoch";
import { fmtDate, fromNow } from "../../views/time";
import { setIcon } from "obsidian";
import { button, emptyState, fmtDuration, fmtNumber, gameArt, hueOf, pill, progressBar, section, segmented, statTile, statusPill } from "../components";
import type { HubCtx } from "../context";
import { statusOf, type InstallStatus } from "../library-model";
import { primaryAction } from "../game-tile";
import { addToLibrary } from "./catalog";
import { userRow } from "./people";
import type { GameTab } from "../route";
import { loadGameProgress, type GameProgress } from "../game-stats";
import { renderStats, statEntries } from "../stat-view";
import { leaderboardUi, renderLeaderboard } from "../leaderboard";
import { renderLatestGameNews, renderUpdatesTab } from "./game-updates";
import { feedCard } from "../feed-card";
import { reviewToItem } from "../feed-model";

export async function renderGame(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const r = ctx.route();
  const id = r.gameId;
  if (!id) { emptyState(el, { icon: "gamepad-2", title: t("game.none") }); return; }
  const cat = await ctx.data.catalogOrOffline();
  const owned = await ctx.data.ownedIds();
  if (!ctx.alive()) return;
  const g = cat.games.find((x) => x.id === id);
  if (!g) {
    emptyState(el, { icon: "help-circle", title: t("game.notInCatalog"), action: { text: t("nav.catalog"), onClick: () => ctx.go({ section: "catalog" }) } });
    return;
  }
  ctx.setTitle(g.name);
  const st = ctx.status();
  const online = !cat.offline && st.online && st.configured;
  const status = statusOf(ctx.pluginState(g.plugin_id));

  const hero = el.createDiv({ cls: "og-game-hero" });
  // cover slot: the hue band stays when there is no (trusted) cover image
  const band = hero.createDiv({ cls: `og-game-band og-hue-${hueOf(g.id)}`, attr: { "aria-hidden": "true" } });
  const cover = ctx.image(g.cover_url ?? null);
  if (cover) band.createEl("img", { cls: "og-game-cover", attr: { src: cover, alt: "", loading: "lazy" } });
  const head = hero.createDiv({ cls: "og-game-head" });
  gameArt(head, g, "og-game-art", ctx.image);
  const info = head.createDiv({ cls: "og-game-info" });
  info.createEl("h1", { cls: "og-game-title", text: g.name });
  const meta = info.createDiv({ cls: "og-tile-meta" });
  statusPill(meta, status);
  if (status !== "not-installed") pill(meta, t("status.offline"), "og-pill-offline");
  if (owned.has(g.id)) pill(meta, t("cat.inLibrary"), "og-pill-owned");
  if (status !== "not-installed" && ctx.isLinked(g.id)) pill(meta, t("cat.connected"), "og-pill-linked");
  const actions = info.createDiv({ cls: "og-game-actions" });
  primaryAction(actions, ctx, g, status);
  if (st.signedIn && !cat.offline && !owned.has(g.id)) button(actions, { text: t("cat.add"), icon: "plus", onClick: () => void addToLibrary(ctx, g) });
  if (status !== "not-installed" && !ctx.isLinked(g.id)) info.createDiv({ cls: "og-muted", text: t("game.connectHint") });

  const tab: GameTab = r.gameTab ?? "about";
  segmented(el, t("game.sections"), [
    { value: "about", label: t("game.about") },
    { value: "updates", label: t("game.updates") },
    { value: "achievements", label: t("game.achievements") },
    { value: "leaderboards", label: t("game.leaderboards") },
    { value: "reviews", label: t("game.reviews") },
  ], tab, (v) => ctx.go({ section: "game", gameId: g.id, gameTab: v }), "og-tabs");
  const body = el.createDiv({ cls: "og-game-body" });

  if (tab === "about") { await renderAbout(body, ctx, g, status, owned.has(g.id), online); return; }
  if (tab === "updates") {
    if (!online) { body.createDiv({ cls: "og-muted", text: t("news.offline") }); return; }
    await renderUpdatesTab(body, ctx, g);
    return;
  }
  if (tab === "achievements") {
    if (!online) { body.createDiv({ cls: "og-muted", text: t("game.achOffline") }); return; }
    await renderAchievementsTab(body, ctx, g);
    return;
  }
  if (tab === "leaderboards") {
    if (!online) { body.createDiv({ cls: "og-muted", text: t("game.lbOffline") }); return; }
    await renderLeaderboardsTab(body, ctx, g);
    return;
  }
  if (!online) { body.createDiv({ cls: "og-muted", text: t("game.reviewsOffline") }); return; }
  await renderReviewsTab(body, ctx, g, owned.has(g.id));
}

async function renderAbout(body: HTMLElement, ctx: HubCtx, g: CatalogGame, status: InstallStatus, inLibrary: boolean, online: boolean): Promise<void> {
  const cols = body.createDiv({ cls: "og-game-cols" });
  const main = cols.createDiv({ cls: "og-game-main" });
  const side = cols.createDiv({ cls: "og-game-side" });

  if (g.description) main.createEl("p", { cls: "og-prose", text: g.description });
  else main.createDiv({ cls: "og-muted", text: t("game.noDescription") });

  const shots = (g.screenshots ?? []).map((u) => ctx.image(u)).filter((u): u is string => !!u);
  if (shots.length) {
    const s = section(main, t("game.media"));
    const strip = s.createDiv({ cls: "og-shots" });
    for (const src of shots.slice(0, 8)) strip.createEl("img", { cls: "og-shot", attr: { src, alt: "", loading: "lazy" } });
  }

  if (online) await renderLatestGameNews(main, ctx, g);
  if (!ctx.alive()) return;
  const progress = await loadGameProgress(ctx, g, online);
  if (!ctx.alive()) return;
  // stat labels from the game's manifest only when online (the vault source works offline with readable raw keys)
  const names = online && progress?.stats.length ? (await ctx.data.statNames([g.id])).get(g.id) : undefined;
  if (!ctx.alive()) return;
  renderProgress(main, progress, ctx.status().signedIn, names, g.id);

  const d = section(side, t("game.details"));
  const dl = d.createEl("dl", { cls: "og-details" });
  const row = (k: string, v: string | HTMLElement | null) => {
    if (v === null) return;
    dl.createEl("dt", { text: k });
    const dd = dl.createEl("dd");
    if (typeof v === "string") dd.setText(v); else dd.appendChild(v);
  };
  row(t("game.dStatus"), t(status === "installed" ? "status.installed" : status === "disabled" ? "status.disabled" : "status.notInstalled"));
  row(t("game.dOffline"), status === "not-installed" ? t("game.no") : t("game.yes"));
  row(t("game.dLibrary"), inLibrary ? t("game.yes") : t("game.no"));
  if (status !== "not-installed") row(t("game.dSync"), ctx.isLinked(g.id) ? t("cat.connected") : t("game.notConnected"));
  if (g.created_at) row(t("game.dAdded"), fmtDate(g.created_at));
  if (g.plugin_id) row(t("game.dPlugin"), g.plugin_id);
  if (g.repo_url) {
    const a = createEl("a", { cls: "og-link", text: g.repo_url.replace(/^https:\/\/github\.com\//, ""), href: g.repo_url, attr: { target: "_blank", rel: "noopener" } });
    row(t("game.dSource"), a);
  }
}

function renderProgress(parent: HTMLElement, p: GameProgress | null, signedIn: boolean, names?: Map<string, string>, gameId?: string): void {
  const s = section(parent, t("game.progress"));
  if (!p) {
    s.createDiv({ cls: "og-muted", text: signedIn ? t("game.noProgress") : t("game.noProgressGuest") });
    return;
  }
  s.createDiv({ cls: "og-muted og-source", text: p.source === "account" ? t("game.fromAccount") : t("game.fromVault") });
  const tiles = s.createDiv({ cls: "og-stats" });
  if (p.runs !== null) statTile(tiles, fmtNumber(p.runs), t("profile.runs"), "repeat");
  if (p.playtimeMs !== null) statTile(tiles, fmtDuration(p.playtimeMs), t("home.statPlaytime"), "clock");
  if (p.achievements !== null) statTile(tiles, p.achievementsTotal ? `${p.achievements}/${p.achievementsTotal}` : fmtNumber(p.achievements), t("profile.achievements"), "trophy");
  if (p.pending) statTile(tiles, fmtNumber(p.pending), t("home.statPending"), "upload-cloud");
  if (p.achievementsTotal && p.achievements !== null) progressBar(s, p.achievements, p.achievementsTotal);
  if (p.lastPlayedAt !== null) {
    const iso = typeof p.lastPlayedAt === "number" ? new Date(p.lastPlayedAt).toISOString() : p.lastPlayedAt;
    s.createDiv({ cls: "og-muted", text: t("home.lastPlayed", { when: fromNow(iso) }) });
  }
  if (p.stats.length) {
    renderStats(s, statEntries(null, Object.fromEntries(p.stats), names, {}, gameId), 6);
  }
}

export async function renderLeaderboardsTab(body: HTMLElement, ctx: HubCtx, g: CatalogGame): Promise<void> {
  const boards = await ctx.data.leaderboards(g.id);
  if (!ctx.alive()) return;
  if (!boards.length) { emptyState(body, { icon: "bar-chart-3", title: t("game.lbNone") }); return; }
  const st = ctx.status();
  const state = leaderboardUi.get(g.id) ?? { board: boards[0].lb_id, scope: "everyone" as const, period: "all" as const };
  const board = boards.some((b) => b.lb_id === state.board) ? state.board! : boards[0].lb_id;
  const rows = await ctx.data.leaderboard(g.id, board);
  // friends are asked only for the Friends view (one cached my_friends_page)
  const friendIds = st.signedIn && state.scope === "friends"
    ? new Set((await ctx.data.friends()).filter((f) => f.status === "accepted").map((f) => f.user_id)) : new Set<string>();
  if (!ctx.alive()) return;
  renderLeaderboard(body, {
    boards, state: { ...state, board }, rows, myId: st.userId, friendIds, signedIn: st.signedIn, image: ctx.image,
    onChange: (s) => { leaderboardUi.set(g.id, s); ctx.rerender(); },
    onOpenPlayer: (name) => ctx.go({ section: "profile", profileName: name }),
  });
}

export async function renderAchievementsTab(body: HTMLElement, ctx: HubCtx, g: CatalogGame): Promise<void> {
  const data = await ctx.data.achievements(g.id);
  if (!ctx.alive()) return;
  if (!data.defs.length) { emptyState(body, { icon: "trophy", title: t("game.achNone") }); return; }
  const signedIn = ctx.status().signedIn;
  const got = data.defs.filter((a) => data.mine.has(a.ach_id)).length;
  const head = body.createDiv({ cls: "og-ach-summary" });
  head.createDiv({ text: signedIn ? t("ach.progress", { n: got, total: data.defs.length }) : tn("game.achTotal", data.defs.length) });
  if (signedIn) progressBar(head, got, data.defs.length);
  else head.createDiv({ cls: "og-muted", text: t("game.achSignIn") });
  const sorted = [...data.defs].sort((a, b) => Number(data.mine.has(b.ach_id)) - Number(data.mine.has(a.ach_id)) || a.sort_order - b.sort_order);
  const list = body.createDiv({ cls: "og-ach-list", attr: { role: "list" } });
  for (const a of sorted) {
    const at = data.mine.get(a.ach_id);
    const secret = a.hidden && !at;
    const item = list.createDiv({ cls: "og-ach" + (at ? " is-unlocked" : " is-locked"), attr: { role: "listitem" } });
    const icon = item.createDiv({ cls: "og-ach-icon", attr: { "aria-hidden": "true" } });
    const img = a.icon && /^https:\/\//.test(a.icon) ? ctx.image(a.icon) : null;
    if (secret) setIcon(icon, "lock");
    else if (img) icon.createEl("img", { attr: { src: img, alt: "", loading: "lazy" } });
    else if (a.icon && a.icon.length <= 4) icon.setText(a.icon);
    else setIcon(icon, "trophy");
    const txt = item.createDiv({ cls: "og-ach-text" });
    txt.createDiv({ cls: "og-ach-name", text: secret ? t("game.achHidden") : a.name });
    const desc = secret ? t("game.achHiddenBody") : a.description;
    if (desc) txt.createDiv({ cls: "og-muted", text: desc });
    item.createDiv({ cls: "og-ach-state", text: at ? t("game.achUnlocked", { date: fmtDate(at) }) : t("game.achLocked") });
  }
}

/** "All" / "Friends" on the game's reviews (remembered while the hub is open, reset on account change). */
export const reviewScopeUi = { friends: false };

export async function renderReviewsTab(body: HTMLElement, ctx: HubCtx, g: CatalogGame, inLibrary: boolean): Promise<void> {
  if (ctx.status().signedIn) {
    segmented<"all" | "friends">(body, t("rev.scope"), [{ value: "all", label: t("feed.fAll") }, { value: "friends", label: t("lb.friends") }],
      reviewScopeUi.friends ? "friends" : "all", (v) => { reviewScopeUi.friends = v === "friends"; ctx.rerender(); }, "og-rev-scope");
    if (reviewScopeUi.friends) { await renderFriendReviews(body, ctx, g); return; }
  }
  const rp = await ctx.data.reviews(g.id);
  if (!ctx.alive()) return;
  const pages = rp.pages;
  const merged: GameReviews = { ...pages[0], reviews: pages.flatMap((pg) => pg.reviews) };
  renderReviews(body, ctx, g, merged, inLibrary, ctx.status().signedIn);
  const next = pages[pages.length - 1].next;
  if (next) {
    const more = button(body, {
      text: t("rev.more"), cls: "og-more",
      onClick: async () => {
        more.disabled = true;
        try { await ctx.data.moreReviews(g.id, next); ctx.rerender(); } catch (e) { more.disabled = false; if (!isStale(e)) ctx.notify((e as Error).message); }
      },
    });
  }
}

async function renderFriendReviews(body: HTMLElement, ctx: HubCtx, g: CatalogGame): Promise<void> {
  const rows = await ctx.data.friendReviews(g.id, null, 50);
  if (!ctx.alive()) return;
  if (!rows.length) { body.createDiv({ cls: "og-muted og-pad", text: t("rev.noFriends") }); return; }
  const list = body.createDiv({ cls: "og-feed-list" });
  for (const r of rows) feedCard(list, ctx, reviewToItem(r), g, { showGame: false });
}

function renderReviews(body: HTMLElement, ctx: HubCtx, g: CatalogGame, data: GameReviews, inLibrary: boolean, signedIn: boolean): void {
  const sum = body.createDiv({ cls: "og-review-summary" });
  if (data.total) {
    const pct = Math.round((data.up / data.total) * 100);
    sum.createDiv({ cls: "og-review-score", text: `${pct}%` });
    sum.createDiv({ cls: "og-muted", text: `${tn("rev.total", data.total)} · 👍 ${data.up} · 👎 ${data.down}` });
  } else sum.createDiv({ cls: "og-muted", text: t("rev.none") });

  if (signedIn && inLibrary) {
    const box = body.createDiv({ cls: "og-card og-review-form" });
    box.createDiv({ cls: "og-label", text: data.mine ? t("rev.yours") : t("rev.write") });
    const note = box.createDiv({ cls: "og-muted og-review-privacy" });
    void ctx.data.reviewsPublic().then((pub) => {
      if (pub === null) return;
      note.setText(pub ? t("rev.visibleAll") : t("rev.visibleFriends"));
    }).catch(() => undefined);
    let recommend = data.mine?.recommend ?? true;
    const thumbs = box.createDiv({ cls: "og-row-inline", attr: { role: "radiogroup", "aria-label": t("rev.recommend") } });
    const up = thumbs.createEl("button", { cls: "og-btn og-thumb", text: "👍 " + t("rev.up"), attr: { type: "button", role: "radio" } });
    const down = thumbs.createEl("button", { cls: "og-btn og-thumb", text: "👎 " + t("rev.down"), attr: { type: "button", role: "radio" } });
    const paint = () => {
      up.toggleClass("is-on", recommend); up.setAttribute("aria-checked", String(recommend));
      down.toggleClass("is-on", !recommend); down.setAttribute("aria-checked", String(!recommend));
    };
    paint();
    up.addEventListener("click", () => { recommend = true; paint(); });
    down.addEventListener("click", () => { recommend = false; paint(); });
    const text = box.createEl("textarea", { cls: "og-input", attr: { maxlength: "1000", rows: "4", placeholder: t("rev.placeholder"), "aria-label": t("rev.write") } });
    text.value = data.mine?.body ?? "";
    const counter = box.createDiv({ cls: "og-muted", text: `${text.value.length}/1000` });
    text.addEventListener("input", () => counter.setText(`${text.value.length}/1000`));
    const msg = box.createDiv({ cls: "og-muted", attr: { "aria-live": "polite" } });
    const actions = box.createDiv({ cls: "og-row-inline" });
    button(actions, {
      text: data.mine ? t("rev.update") : t("rev.post"), cta: true,
      onClick: async () => {
        msg.setText("…");
        try { await ctx.backend.upsertReview(g.id, recommend, text.value); ctx.data.reviewsChanged(); ctx.rerender(); }
        catch (e) { msg.setText((e as Error).message); }
      },
    });
    if (data.mine) {
      button(actions, {
        text: t("rev.delete"), warning: true,
        onClick: async () => {
          try { await ctx.backend.deleteReview(g.id); ctx.data.reviewsChanged(); ctx.rerender(); }
          catch (e) { msg.setText((e as Error).message); }
        },
      });
    }
  } else {
    body.createDiv({ cls: "og-muted og-pad", text: signedIn ? t("rev.needLibrary") : t("rev.needSignIn") });
  }

  const list = body.createDiv({ cls: "og-reviews", attr: { role: "list" } });
  for (const r of data.reviews) {
    const card = list.createDiv({ cls: "og-card og-review", attr: { role: "listitem" } });
    const row = userRow(card, ctx, r.username, r.avatar_url, r.display_name);
    row.createSpan({ cls: "og-pill " + (r.recommend ? "og-pill-up" : "og-pill-down"), text: r.recommend ? "👍 " + t("rev.up") : "👎 " + t("rev.down") });
    row.createSpan({ cls: "og-muted", text: fromNow(r.updated_at) });
    if (r.body) card.createEl("p", { cls: "og-prose", text: r.body });
  }
}
