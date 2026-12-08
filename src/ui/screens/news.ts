// News & community: one feed of new games, official updates / patch notes / announcements and player reviews.
// 20 items per page, "Load more" (no infinite loading, no polling). Filters: type (All / Game news / Reviews) plus
// "Friends only" and "My library", combinable. On production v7 the server has no news yet: the feed shows what
// v7 can answer safely (new catalog games, visible reviews) and says that official news needs a server update.
import type { CatalogGame } from "../../backend";
import { t } from "../../i18n";
import type { MessageKey } from "../../i18n/en";
import { isStale } from "../../session-epoch";
import { setIcon } from "obsidian";
import { banner, button, emptyState, segmented } from "../components";
import type { HubCtx } from "../context";
import { feedCard } from "../feed-card";
import { mergePages, type FeedCursor, type FeedItem, type FeedQuery, type FeedType } from "../feed-model";

export interface NewsUiState {
  query: FeedQuery;
  items: FeedItem[];
  next: FeedCursor | null;
  /** the query + data stamp the items belong to */
  loadedFor: string;
}

export const newsUi: NewsUiState = { query: { type: "all", friends: false, library: false }, items: [], next: null, loadedFor: "" };

export function resetNewsUi(): void {
  newsUi.query = { type: "all", friends: false, library: false };
  newsUi.items = []; newsUi.next = null; newsUi.loadedFor = "";
}

export function toggleChip(parent: HTMLElement, label: string, icon: string, on: boolean, onChange: (on: boolean) => void): HTMLButtonElement {
  const b = parent.createEl("button", { cls: "og-chip" + (on ? " is-on" : ""), attr: { type: "button", "aria-pressed": String(on) } });
  setIcon(b.createSpan({ cls: "og-chip-icon", attr: { "aria-hidden": "true" } }), on ? "check" : icon);
  b.createSpan({ text: label });
  b.addEventListener("click", () => onChange(!on));
  return b;
}

function emptyKey(q: FeedQuery): MessageKey {
  if (q.friends) return "feed.emptyFriends";
  if (q.library) return "feed.emptyLibrary";
  if (q.type === "news") return "feed.emptyNews";
  if (q.type === "reviews") return "feed.emptyReviews";
  return "feed.empty";
}

export async function renderNews(el: HTMLElement, ctx: HubCtx): Promise<void> {
  if (!ctx.data.feedAvailable()) {
    emptyState(el, { icon: "wifi-off", title: t("feed.offline"), body: t("feed.offlineBody") });
    return;
  }
  const st = ctx.status();
  const q = newsUi.query;
  if (!st.signedIn) { q.friends = false; q.library = false; }
  if (!ctx.data.newsAvailable()) banner(el, "info", t("feed.v7"));

  const bar = el.createDiv({ cls: "og-toolbar og-feed-bar" });
  segmented<FeedType>(bar, t("feed.type"), [
    { value: "all", label: t("feed.fAll") }, { value: "news", label: t("feed.fNews") }, { value: "reviews", label: t("feed.fReviews") },
  ], q.friends ? "reviews" : q.type, (v) => { newsUi.query = { ...q, type: v, friends: v === "news" ? false : q.friends }; ctx.rerender(); });
  if (st.signedIn) {
    const chips = bar.createDiv({ cls: "og-chips", attr: { role: "group", "aria-label": t("feed.moreFilters") } });
    toggleChip(chips, t("feed.fFriends"), "users", q.friends, (on) => { newsUi.query = { ...q, friends: on, type: on ? "reviews" : q.type }; ctx.rerender(); });
    toggleChip(chips, t("feed.fLibrary"), "library", q.library, (on) => { newsUi.query = { ...q, library: on }; ctx.rerender(); });
  }
  if (q.friends) el.createDiv({ cls: "og-muted og-feed-hint", text: t("feed.friendsHint") });

  const list = el.createDiv({ cls: "og-feed-list", attr: { role: "feed", "aria-busy": "false", "aria-label": t("nav.news") } });
  const key = `${q.type}|${q.friends}|${q.library}|${ctx.data.stamp}`;
  if (newsUi.loadedFor !== key) {
    const first = await ctx.data.feedPage(q, null);
    if (!ctx.alive()) return;
    newsUi.items = first.items; newsUi.next = first.next; newsUi.loadedFor = key;
  }
  const cat = await ctx.data.catalogOrOffline();
  if (!ctx.alive()) return;
  const games = new Map<string, CatalogGame>(cat.games.map((g) => [g.id, g]));
  if (!newsUi.items.length) {
    emptyState(list, { icon: "newspaper", title: t(emptyKey(q)), body: ctx.data.newsAvailable() ? undefined : t("feed.emptyV7") });
    return;
  }
  for (const i of newsUi.items) feedCard(list, ctx, i, games.get(i.game_id));
  if (newsUi.next) {
    const more = button(el, {
      text: t("feed.loadMore"), cls: "og-more",
      onClick: async () => {
        more.disabled = true;
        list.setAttribute("aria-busy", "true");
        try {
          const cur = newsUi.next;
          const pg = await ctx.data.feedPage(q, cur);
          if (newsUi.loadedFor !== key || newsUi.next !== cur) return; // the filter or the account changed meanwhile
          newsUi.items = mergePages(newsUi.items, pg.items);
          newsUi.next = pg.next;
          ctx.rerender();
        } catch (e) { more.disabled = false; if (!isStale(e)) ctx.notify((e as Error).message); }
        finally { list.setAttribute("aria-busy", "false"); }
      },
    });
  }
}

/** Dashboard block: the three newest items of the default feed (same cached page as News). Silent on errors. */
export async function renderLatestNews(el: HTMLElement, ctx: HubCtx, title: string): Promise<void> {
  if (!ctx.data.feedAvailable()) return;
  let items: FeedItem[] = [];
  try { items = (await ctx.data.feedPage({ type: "all", friends: false, library: false }, null)).items.slice(0, 3); }
  catch (e) { if (isStale(e)) throw e; return; }
  if (!ctx.alive() || !items.length) return;
  const cat = await ctx.data.catalogOrOffline();
  if (!ctx.alive()) return;
  const games = new Map<string, CatalogGame>(cat.games.map((g) => [g.id, g]));
  const s = el.createEl("section", { cls: "og-section og-home-news" });
  const head = s.createDiv({ cls: "og-section-head" });
  head.createEl("h2", { cls: "og-section-title", text: title });
  const all = head.createEl("button", { cls: "og-link-btn", text: t("feed.openAll"), attr: { type: "button" } });
  all.addEventListener("click", () => ctx.go({ section: "news" }));
  const list = s.createDiv({ cls: "og-feed-list og-feed-compact" });
  for (const i of items) feedCard(list, ctx, i, games.get(i.game_id));
}
