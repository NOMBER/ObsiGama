// Home: greeting, quick launch of installed games, recently played, favourites, a library overview, and the
// account's achievements and activity when that data exists. Every block has an empty state.
import { t, tn } from "../../i18n";
import { fromNow } from "../../views/time";
import { activityText } from "../text";
import { button, emptyState, fmtDuration, fmtNumber, gameArt, section, statTile } from "../components";
import type { HubCtx } from "../context";
import { dashboardModel, type LibraryItem } from "../library-model";
import { loadLibrary } from "../library-data";
import { gameTile, primaryAction } from "../game-tile";
import { renderLatestNews } from "./news";
import { playState } from "../play-state";

export function greetingKey(hour: number): "home.morning" | "home.afternoon" | "home.evening" | "home.night" {
  if (hour >= 5 && hour < 12) return "home.morning";
  if (hour >= 12 && hour < 18) return "home.afternoon";
  if (hour >= 18 && hour < 23) return "home.evening";
  return "home.night";
}

function quickCard(parent: HTMLElement, ctx: HubCtx, item: LibraryItem): void {
  const card = parent.createDiv({ cls: "og-quick" });
  gameArt(card, item.game, "og-quick-img", ctx.image);
  const info = card.createDiv({ cls: "og-quick-info" });
  const name = info.createEl("button", { cls: "og-quick-name", text: item.game.name, attr: { type: "button" } });
  name.addEventListener("click", () => ctx.go({ section: "game", gameId: item.id, gameTab: "about" }));
  info.createDiv({
    cls: "og-muted",
    text: item.lastPlayedAt ? t("home.lastPlayed", { when: fromNow(new Date(item.lastPlayedAt).toISOString()) })
      : playState({ runs: item.runs, achievements: item.achievements, playtimeMs: item.playtimeMs, stats: item.local?.stats ?? null }) === "history" ? t("home.noSessions") : t("home.notPlayed"),
  });
  primaryAction(card, ctx, item.game, item.status, true);
}

export async function renderDashboard(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const st = ctx.status();
  const lib = await loadLibrary(ctx);
  if (!ctx.alive()) return;
  const m = dashboardModel(lib.items, lib.profile);

  const hero = el.createDiv({ cls: "og-hero" });
  const hello = hero.createDiv({ cls: "og-hero-text" });
  const who = st.username ? "@" + st.username : t("home.guest");
  hello.createEl("h1", { cls: "og-hero-title", text: t(greetingKey(new Date().getHours()), { name: who }) });
  hello.createDiv({
    cls: "og-hero-sub",
    text: m.empty ? t("home.subEmpty") : tn("home.subGames", m.overview.installed),
  });
  const heroActions = hero.createDiv({ cls: "og-hero-actions" });
  if (!st.signedIn && st.online && st.configured) button(heroActions, { text: t("auth.signIn"), cta: true, icon: "log-in", onClick: () => ctx.go({ section: "auth" }) });
  button(heroActions, { text: t("home.browse"), icon: "store", onClick: () => ctx.go({ section: "catalog" }) });

  if (m.empty) {
    emptyState(el, {
      icon: "gamepad-2", title: t("home.emptyTitle"), body: t("home.emptyBody"),
      action: { text: t("home.browse"), icon: "store", onClick: () => ctx.go({ section: "catalog" }) },
    });
    await renderLatestNews(el, ctx, t("home.news"));
    return;
  }

  // library overview
  const ov = section(el, t("home.overview"), { text: t("home.openLibrary"), onClick: () => ctx.go({ section: "library" }) });
  const stats = ov.createDiv({ cls: "og-stats" });
  statTile(stats, fmtNumber(m.overview.games), t("home.statGames"), "library");
  statTile(stats, fmtNumber(m.overview.installed), t("home.statInstalled"), "hard-drive");
  if (st.signedIn) {
    statTile(stats, fmtDuration(m.overview.playtimeMs), t("home.statPlaytime"), "clock");
    statTile(stats, fmtNumber(m.overview.achievements), t("home.statAchievements"), "trophy");
  }
  if (m.overview.pendingSync) statTile(stats, fmtNumber(m.overview.pendingSync), t("home.statPending"), "cloud-off");

  // quick access
  const quick = section(el, t("home.quick"));
  if (m.installed.length) {
    const row = quick.createDiv({ cls: "og-quick-row" });
    for (const it of m.installed) quickCard(row, ctx, it);
  } else {
    emptyState(quick, { icon: "download", title: t("home.noInstalled"), body: t("home.noInstalledBody") });
  }

  // recently played
  const rec = section(el, t("home.recent"));
  if (m.recent.length) {
    const grid = rec.createDiv({ cls: "og-grid og-grid-sm" });
    for (const it of m.recent) gameTile(grid, ctx, it, { prefs: false });
  } else {
    rec.createDiv({ cls: "og-muted og-pad", text: t("home.noRecent") });
  }

  // favourites
  const fav = section(el, t("home.favorites"));
  if (m.favorites.length) {
    const grid = fav.createDiv({ cls: "og-grid og-grid-sm" });
    for (const it of m.favorites) gameTile(grid, ctx, it, { prefs: false });
  } else {
    fav.createDiv({ cls: "og-muted og-pad", text: t("home.noFavorites") });
  }

  // achievements and activity: only with account data
  if (lib.profile) {
    const cols = el.createDiv({ cls: "og-columns" });
    const ach = section(cols, t("home.achievements"));
    if (m.achievements.length) {
      const list = ach.createDiv({ cls: "og-feed", attr: { role: "list" } });
      for (const a of m.achievements) {
        const r = list.createDiv({ cls: "og-feed-item", attr: { role: "listitem" } });
        r.createSpan({ cls: "og-feed-icon", text: a.icon ?? "🏆", attr: { "aria-hidden": "true" } });
        r.createSpan({ cls: "og-feed-text", text: a.name });
        r.createSpan({ cls: "og-muted", text: fromNow(a.unlocked_at) });
      }
    } else ach.createDiv({ cls: "og-muted og-pad", text: t("home.noAchievements") });
    const act = section(cols, t("home.activity"));
    if (m.activity.length) {
      const list = act.createDiv({ cls: "og-feed", attr: { role: "list" } });
      for (const a of m.activity) {
        const r = list.createDiv({ cls: "og-feed-item", attr: { role: "listitem" } });
        r.createSpan({ cls: "og-feed-text", text: activityText(a) });
        r.createSpan({ cls: "og-muted", text: fromNow(a.created_at) });
      }
    } else act.createDiv({ cls: "og-muted og-pad", text: t("home.noActivity") });
  } else if (!st.signedIn) {
    el.createDiv({ cls: "og-muted og-pad", text: t("home.signInForStats") });
  }
  await renderLatestNews(el, ctx, t("home.news"));
}
