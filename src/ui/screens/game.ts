// Game page: header with art, install status and Play / Install / Enable, "Add to library", About and Reviews tabs.
// Reviews load only when their tab is open (20 per page, "Show more"); the server applies the friends-only rule.
import type { CatalogGame, GameReviews } from "../../backend";
import { t, tn } from "../../i18n";
import { isStale } from "../../session-epoch";
import { fromNow } from "../../views/time";
import { button, emptyState, gameArt, pill, segmented, statusPill } from "../components";
import type { HubCtx } from "../context";
import { statusOf } from "../library-model";
import { primaryAction } from "../game-tile";
import { addToLibrary } from "./catalog";
import { userRow } from "./people";
import type { GameTab } from "../route";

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
  const status = statusOf(ctx.pluginState(g.plugin_id));

  const head = el.createDiv({ cls: "og-game-head" });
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
  if (g.repo_url) actions.createEl("a", { cls: "og-link", text: "GitHub", href: g.repo_url, attr: { target: "_blank", rel: "noopener" } });
  if (status !== "not-installed" && !ctx.isLinked(g.id)) info.createDiv({ cls: "og-muted", text: t("game.connectHint") });

  const tab: GameTab = r.gameTab ?? "about";
  segmented(el, t("game.sections"), [
    { value: "about", label: t("game.about") }, { value: "reviews", label: t("game.reviews") },
  ], tab, (v) => ctx.go({ section: "game", gameId: g.id, gameTab: v }), "og-tabs");
  const body = el.createDiv({ cls: "og-game-body" });

  if (tab === "about") {
    if (g.description) body.createEl("p", { cls: "og-prose", text: g.description });
    else body.createDiv({ cls: "og-muted", text: t("game.noDescription") });
    return;
  }
  if (cat.offline || !st.online || !st.configured) { body.createDiv({ cls: "og-muted", text: t("game.reviewsOffline") }); return; }
  await renderReviewsTab(body, ctx, g, owned.has(g.id));
}

export async function renderReviewsTab(body: HTMLElement, ctx: HubCtx, g: CatalogGame, inLibrary: boolean): Promise<void> {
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
        try { await ctx.backend.upsertReview(g.id, recommend, text.value); ctx.data.reviewPages = null; ctx.rerender(); }
        catch (e) { msg.setText((e as Error).message); }
      },
    });
    if (data.mine) {
      button(actions, {
        text: t("rev.delete"), warning: true,
        onClick: async () => {
          try { await ctx.backend.deleteReview(g.id); ctx.data.reviewPages = null; ctx.rerender(); }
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
