// Game tile (grid) and game row (list) used by the dashboard, library and catalog.
import type { CatalogGame } from "../backend";
import { t, tn } from "../i18n";
import { button, fmtDuration, gameArt, iconButton, pill, progressBar, statusPill } from "./components";
import type { HubCtx } from "./context";
import type { InstallStatus, LibraryItem } from "./library-model";
import { syncButton } from "./game-sync";

/** Play when enabled, Enable when installed but off, Install otherwise. Games unknown to the catalog get none. */
export function primaryAction(parent: HTMLElement, ctx: HubCtx, g: CatalogGame, status: InstallStatus, compact = false): HTMLButtonElement | null {
  if (!g.plugin_id) return null;
  if (status === "installed") {
    return button(parent, { text: t("action.play"), icon: "play", cta: true, cls: compact ? "og-btn-sm" : "", label: t("action.playName", { name: g.name }), onClick: () => ctx.play(g) });
  }
  if (status === "disabled") {
    return button(parent, {
      text: t("action.enable"), icon: "power", cls: compact ? "og-btn-sm" : "", label: t("action.enableName", { name: g.name }),
      onClick: async () => {
        try { await ctx.enable(g); ctx.rerender(); } catch (e) { ctx.notify((e as Error).message); }
      },
    });
  }
  return button(parent, { text: t("action.install"), icon: "download", cls: compact ? "og-btn-sm" : "", label: t("action.installName", { name: g.name }), onClick: () => ctx.install(g) });
}

function settingsButton(parent: HTMLElement, ctx: HubCtx, item: LibraryItem): void {
  const pid = item.game.plugin_id;
  if (!pid || item.status !== "installed") return;
  iconButton(parent, "settings", t("lib.gameSettings", { name: item.game.name }), (ev) => {
    ev.stopPropagation();
    ctx.openGameSettings(pid);
  }, "og-game-settings");
}

function prefButtons(parent: HTMLElement, ctx: HubCtx, item: LibraryItem): void {
  const scope = ctx.scopeKey();
  const fav = iconButton(parent, "star", item.favorite ? t("lib.unfavorite") : t("lib.favorite"), (ev) => {
    ev.stopPropagation();
    ctx.prefs.toggleFavorite(scope, item.id);
    ctx.rerender();
  }, "og-fav" + (item.favorite ? " is-on" : ""));
  fav.setAttribute("aria-pressed", String(item.favorite));
  const hide = iconButton(parent, item.hidden ? "eye" : "eye-off", item.hidden ? t("lib.unhide") : t("lib.hide"), (ev) => {
    ev.stopPropagation();
    ctx.prefs.toggleHidden(scope, item.id);
    ctx.rerender();
  }, "og-hide");
  hide.setAttribute("aria-pressed", String(item.hidden));
}

function meta(item: LibraryItem): string {
  const bits: string[] = [];
  if (item.playtimeMs) bits.push(fmtDuration(item.playtimeMs));
  if (item.runs) bits.push(tn("lib.runs", item.runs));
  if (!item.inCatalog) bits.push(t("lib.notInCatalog"));
  return bits.join(" · ");
}

function openGame(ctx: HubCtx, id: string): void {
  ctx.go({ section: "game", gameId: id, gameTab: "about" });
}

export function gameTile(parent: HTMLElement, ctx: HubCtx, item: LibraryItem, opts: { prefs?: boolean } = {}): HTMLElement {
  const tile = parent.createEl("article", { cls: "og-tile" + (item.hidden ? " is-hidden" : ""), attr: { "aria-label": item.game.name } });
  const art = tile.createDiv({ cls: "og-tile-art" });
  gameArt(art, item.game, "og-tile-img", ctx.image);
  const flags = art.createDiv({ cls: "og-tile-flags" });
  if (item.favorite) pill(flags, "★", "og-pill-fav").setAttribute("aria-label", t("lib.favorite"));
  if (item.availableOffline) pill(flags, t("status.offline"), "og-pill-offline");
  const body = tile.createDiv({ cls: "og-tile-body" });
  const name = body.createEl("button", { cls: "og-tile-name", text: item.game.name, attr: { type: "button" } });
  name.addEventListener("click", () => openGame(ctx, item.id));
  const sub = body.createDiv({ cls: "og-tile-meta" });
  statusPill(sub, item.status);
  const m = meta(item);
  if (m) sub.createSpan({ cls: "og-muted", text: m });
  if (item.achievementsTotal) progressBar(body, item.achievements, item.achievementsTotal);
  const actions = tile.createDiv({ cls: "og-tile-actions" });
  primaryAction(actions, ctx, item.game, item.status, true);
  syncButton(actions, ctx, item);
  settingsButton(actions, ctx, item);
  if (opts.prefs !== false) prefButtons(actions, ctx, item);
  return tile;
}

export function gameRow(parent: HTMLElement, ctx: HubCtx, item: LibraryItem, opts: { prefs?: boolean } = {}): HTMLElement {
  const row = parent.createDiv({ cls: "og-row" + (item.hidden ? " is-hidden" : ""), attr: { role: "listitem" } });
  gameArt(row, item.game, "og-row-img", ctx.image);
  const info = row.createDiv({ cls: "og-row-info" });
  const name = info.createEl("button", { cls: "og-row-name", text: (item.favorite ? "★ " : "") + item.game.name, attr: { type: "button" } });
  name.addEventListener("click", () => openGame(ctx, item.id));
  const sub = info.createDiv({ cls: "og-row-meta" });
  statusPill(sub, item.status);
  if (item.availableOffline) pill(sub, t("status.offline"), "og-pill-offline");
  const m = meta(item);
  if (m) sub.createSpan({ cls: "og-muted", text: m });
  if (item.local?.pending) sub.createSpan({ cls: "og-muted", text: t("lib.pending", { n: item.local.pending }) });
  const ach = row.createDiv({ cls: "og-row-ach" });
  if (item.achievementsTotal) {
    ach.createDiv({ cls: "og-muted", text: t("ach.count", { n: item.achievements, total: item.achievementsTotal }) });
    progressBar(ach, item.achievements, item.achievementsTotal);
  }
  const actions = row.createDiv({ cls: "og-row-actions" });
  primaryAction(actions, ctx, item.game, item.status, true);
  syncButton(actions, ctx, item);
  settingsButton(actions, ctx, item);
  if (opts.prefs !== false) prefButtons(actions, ctx, item);
  return row;
}
