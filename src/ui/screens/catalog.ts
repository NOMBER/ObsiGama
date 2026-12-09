// Catalog: every game the server lists (cached 10 min; offline: the cached or bundled copy), with search, sort and
// filters. Signed in: "Add to library". Requests: the catalog + one small library-ids select (both cached).
import type { CatalogGame } from "../../backend";
import { t, tn } from "../../i18n";
import { isStale } from "../../session-epoch";
import { updatedLabel } from "../../offline";
import { banner, button, emptyState, gameArt, pill, searchField, segmented, select, statusPill } from "../components";
import type { HubCtx } from "../context";
import { queryCatalog, type CatalogEntry } from "../library-model";
import { primaryAction } from "../game-tile";
import type { CatalogFilter, CatalogSort } from "../prefs";
import { PAGE } from "./library";

export const catalogUi = { search: "" };

export async function addToLibrary(ctx: HubCtx, g: CatalogGame): Promise<void> {
  try {
    await ctx.backend.addToLibrary(g.id);
    ctx.data.invalidate("profile:");
    ctx.data.invalidate("library-ids");
    ctx.notify(t("cat.added", { name: g.name }));
    ctx.rerender();
  } catch (e) {
    if (!isStale(e)) ctx.notify((e as Error).message);
  }
}

export function catalogCard(parent: HTMLElement, ctx: HubCtx, e: CatalogEntry, signedIn: boolean, offline: boolean): HTMLElement {
  const g = e.game;
  const card = parent.createEl("article", { cls: "og-card og-cat-card", attr: { "aria-label": g.name } });
  const top = card.createDiv({ cls: "og-cat-top" });
  gameArt(top, g, "og-cat-img", ctx.image);
  const head = top.createDiv({ cls: "og-cat-head" });
  const name = head.createEl("button", { cls: "og-cat-name", text: g.name, attr: { type: "button" } });
  name.addEventListener("click", () => ctx.go({ section: "game", gameId: g.id, gameTab: "about" }));
  const meta = head.createDiv({ cls: "og-tile-meta" });
  statusPill(meta, e.status);
  if (e.owned) pill(meta, t("cat.inLibrary"), "og-pill-owned");
  if (e.status !== "not-installed" && ctx.isLinked(g.id)) pill(meta, t("cat.connected"), "og-pill-linked");
  if (g.description) card.createEl("p", { cls: "og-cat-desc", text: g.description });
  const actions = card.createDiv({ cls: "og-cat-actions" });
  primaryAction(actions, ctx, g, e.status, true);
  if (signedIn && !offline && !e.owned) button(actions, { text: t("cat.add"), icon: "plus", cls: "og-btn-sm", onClick: () => void addToLibrary(ctx, g) });
  if (g.repo_url) actions.createEl("a", { cls: "og-link", text: "GitHub", href: g.repo_url, attr: { target: "_blank", rel: "noopener" } });
  return card;
}

export async function renderCatalog(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const cat = await ctx.data.catalogOrOffline();
  const st = ctx.status();
  const owned = cat.offline && st.accountKey ? new Set(ctx.data.cachedOwnedIds(st.accountKey)) : await ctx.data.ownedIds();
  if (!ctx.alive()) return;
  if (cat.offline && st.online) {
    banner(el, cat.error ? "warn" : "info", cat.bundled ? t("lib.offlineBundled") : t("lib.offlineCached", { when: updatedLabel(cat.at, Date.now()) }),
      cat.error ? [{ text: t("action.retry"), onClick: () => { ctx.data.invalidate(); ctx.rerender(); } }] : []);
  }
  if (!cat.games.length) {
    emptyState(el, { icon: "store", title: t("cat.empty") });
    return;
  }
  const dev = ctx.prefs.device;
  const bar = el.createDiv({ cls: "og-toolbar" });
  searchField(bar, { value: catalogUi.search, placeholder: t("cat.search"), label: t("cat.search"), onInput: (q) => { catalogUi.search = q; draw(); } });
  select<CatalogSort>(bar, t("lib.sort"), [
    { value: "featured", label: t("sort.featured") }, { value: "name", label: t("sort.name") }, { value: "installed", label: t("sort.status") },
    { value: "recent", label: t("sort.recent") },
  ], dev.catalogSort, (v) => { ctx.prefs.setDevice({ catalogSort: v }); draw(); });
  const filters = el.createDiv({ cls: "og-filters" });
  const fOpts: { value: CatalogFilter; label: string }[] = [
    { value: "all", label: t("filter.all") }, { value: "installed", label: t("filter.installed") },
    { value: "not-installed", label: t("filter.notInstalled") },
  ];
  if (st.signedIn) fOpts.push({ value: "in-library", label: t("filter.inLibrary") });
  // only offered when at least one game has the metadata, so a filter never leads to an always-empty list
  if (cat.games.some((g) => ctx.pluginState(g.plugin_id).installed && ctx.isLinked(g.id))) fOpts.push({ value: "connected", label: t("filter.connected") });
  if (cat.games.some((g) => !!g.repo_url)) fOpts.push({ value: "open-source", label: t("filter.openSource") });
  const filter = fOpts.some((o) => o.value === dev.catalogFilter) ? dev.catalogFilter : "all";
  segmented(filters, t("lib.filter"), fOpts, filter, (v) => { ctx.prefs.setDevice({ catalogFilter: v }); ctx.rerender(); });
  const summary = el.createDiv({ cls: "og-muted og-summary", attr: { "aria-live": "polite" } });
  const results = el.createDiv({ cls: "og-results" });
  let limit = PAGE;
  const draw = () => {
    results.empty();
    const list = queryCatalog(cat.games, { search: catalogUi.search, sort: ctx.prefs.device.catalogSort, filter }, (pid) => ctx.pluginState(pid), owned,
      { linked: (id) => ctx.isLinked(id), recent: ctx.prefs.scope(ctx.scopeKey()).recent });
    summary.setText(tn("cat.shown", list.length));
    if (!list.length) { emptyState(results, { icon: "search-x", title: t("lib.noMatch"), body: catalogUi.search ? t("lib.noMatchSearch", { q: catalogUi.search }) : t("lib.noMatchFilter") }); return; }
    const grid = results.createDiv({ cls: "og-grid og-grid-wide" });
    for (const e of list.slice(0, limit)) catalogCard(grid, ctx, e, st.signedIn, cat.offline);
    if (list.length > limit) {
      const more = results.createEl("button", { cls: "og-btn og-more", text: t("lib.showMore", { n: list.length - limit }), attr: { type: "button" } });
      more.addEventListener("click", () => { limit += PAGE; draw(); });
    }
  };
  draw();
}
