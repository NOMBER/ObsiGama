// Library: every game of the account and of this vault, in a grid or a list, with search, sort, filters,
// favourites and hidden games. Works offline (cached catalog + cached library ids + the games' local files).
// Search, sort and filter re-render only the results, so typing never loses focus and makes no request.
import { t, tn } from "../../i18n";
import { updatedLabel } from "../../offline";
import { banner, emptyState, searchField, segmented, select } from "../components";
import type { HubCtx } from "../context";
import { libraryCounts, queryLibrary, type LibraryItem } from "../library-model";
import { loadLibrary } from "../library-data";
import { gameRow, gameTile } from "../game-tile";
import type { LibraryFilter, LibrarySort } from "../prefs";

/** Search text survives re-renders of the library (not saved anywhere). */
export const libraryUi = { search: "" };

/** More than this many results render in pages ("Show more") so 500+ games stay fast. */
export const PAGE = 120;

export async function renderLibrary(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const lib = await loadLibrary(ctx);
  if (!ctx.alive()) return;
  const st = ctx.status();

  // the hub-wide offline banner already explains the switch-off case; this one is for a failed or missing connection
  if (lib.offline && st.online) {
    banner(el, "info", lib.bundled ? t("lib.offlineBundled") : t("lib.offlineCached", { when: updatedLabel(lib.catalogAt, Date.now()) }));
  }
  if (!st.signedIn) banner(el, "info", t("lib.guest"), st.online && st.configured ? [{ text: t("auth.signIn"), onClick: () => ctx.go({ section: "auth" }) }] : []);

  if (!lib.items.length) {
    emptyState(el, {
      icon: "library", title: t("lib.emptyTitle"), body: t("lib.emptyBody"),
      action: { text: t("home.browse"), icon: "store", onClick: () => ctx.go({ section: "catalog" }) },
    });
    return;
  }

  const dev = ctx.prefs.device;
  const counts = libraryCounts(lib.items);
  const bar = el.createDiv({ cls: "og-toolbar" });
  searchField(bar, {
    value: libraryUi.search, placeholder: t("lib.search"), label: t("lib.search"),
    onInput: (q) => { libraryUi.search = q; draw(); },
  });
  select<LibrarySort>(bar, t("lib.sort"), [
    { value: "recent", label: t("sort.recent") }, { value: "name", label: t("sort.name") },
    { value: "playtime", label: t("sort.playtime") }, { value: "achievements", label: t("sort.achievements") },
    { value: "status", label: t("sort.status") },
  ], dev.librarySort, (v) => { ctx.prefs.setDevice({ librarySort: v }); draw(); });
  segmented(bar, t("lib.view"), [
    { value: "grid", label: "", icon: "layout-grid" }, { value: "list", label: "", icon: "list" },
  ], dev.libraryView, (v) => { ctx.prefs.setDevice({ libraryView: v }); ctx.rerender(); }, "og-view-toggle");

  const filters = el.createDiv({ cls: "og-filters" });
  const fOpts: { value: LibraryFilter; label: string; count: number }[] = [
    { value: "all", label: t("filter.all"), count: counts.all },
    { value: "installed", label: t("filter.installed"), count: counts.installed },
    { value: "not-installed", label: t("filter.notInstalled"), count: counts["not-installed"] },
    { value: "favorites", label: t("filter.favorites"), count: counts.favorites },
  ];
  if (counts.hidden || dev.libraryFilter === "hidden") fOpts.push({ value: "hidden", label: t("filter.hidden"), count: counts.hidden });
  segmented(filters, t("lib.filter"), fOpts, dev.libraryFilter, (v) => { ctx.prefs.setDevice({ libraryFilter: v }); ctx.rerender(); });

  const summary = el.createDiv({ cls: "og-muted og-summary", attr: { "aria-live": "polite" } });
  const results = el.createDiv({ cls: "og-results" });
  let limit = PAGE;

  const draw = () => {
    results.empty();
    const list = queryLibrary(lib.items, { search: libraryUi.search, sort: ctx.prefs.device.librarySort, filter: ctx.prefs.device.libraryFilter });
    summary.setText(tn("lib.shown", list.length));
    if (!list.length) {
      emptyState(results, { icon: "search-x", title: t("lib.noMatch"), body: libraryUi.search ? t("lib.noMatchSearch", { q: libraryUi.search }) : t("lib.noMatchFilter") });
      return;
    }
    renderItems(results, ctx, list.slice(0, limit), ctx.prefs.device.libraryView);
    if (list.length > limit) {
      const more = results.createEl("button", { cls: "og-btn og-more", text: t("lib.showMore", { n: list.length - limit }), attr: { type: "button" } });
      more.addEventListener("click", () => { limit += PAGE; draw(); });
    }
  };
  draw();
}

function renderItems(parent: HTMLElement, ctx: HubCtx, items: LibraryItem[], view: "grid" | "list"): void {
  if (view === "list") {
    const list = parent.createDiv({ cls: "og-list", attr: { role: "list" } });
    for (const it of items) gameRow(list, ctx, it);
  } else {
    const grid = parent.createDiv({ cls: "og-grid" });
    for (const it of items) gameTile(grid, ctx, it);
  }
}
