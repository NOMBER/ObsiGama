// Cards for the News & community feed, the game page and the profile: one look for news, new games and reviews.
// Every card is an <article> with a heading, links to the game / author / full text, and a visible source.
import type { CatalogGame } from "../backend";
import { t } from "../i18n";
import type { MessageKey } from "../i18n/en";
import { fmtDate, fromNow } from "../views/time";
import { setIcon } from "obsidian";
import { gameArt, picture, pill } from "./components";
import type { HubCtx } from "./context";
import { isEdited, type FeedItem, type FeedKind, type NewsItem } from "./feed-model";

export const KIND_LABEL: Record<FeedKind, MessageKey> = {
  "new-game": "feed.kNewGame", update: "feed.kUpdate", "patch-notes": "feed.kPatch", announcement: "feed.kAnnouncement", review: "feed.kReview",
};
export const KIND_ICON: Record<FeedKind, string> = {
  "new-game": "sparkles", update: "package", "patch-notes": "file-text", announcement: "megaphone", review: "message-square",
};

const SHORT = 280;

/**
 * Long text: shown in full in the DOM (screen readers and search read everything) but clamped to a few lines with
 * "Read more" / "Show less" (aria-expanded, aria-controls). Short text as is. No re-render, the feed does not move.
 */
let clampSeq = 0;
export function expandable(parent: HTMLElement, text: string, cls = "og-prose"): void {
  const id = `og-clamp-${++clampSeq}`;
  const p = parent.createEl("p", { cls, text, attr: { id } });
  const lines = text.split("\n").length;
  if (text.length <= SHORT && lines <= 5) return;
  p.addClass("og-clamp");
  const btn = parent.createEl("button", { cls: "og-link-btn og-clamp-toggle", attr: { type: "button", "aria-expanded": "false", "aria-controls": id } });
  const paint = (open: boolean) => {
    p.toggleClass("is-open", open);
    btn.setText(open ? t("feed.less") : t("feed.more"));
    btn.setAttribute("aria-expanded", String(open));
  };
  btn.addEventListener("click", () => paint(btn.getAttribute("aria-expanded") !== "true"));
  paint(false);
}

function sourceLine(parent: HTMLElement, item: { source_kind: FeedItem["source_kind"]; source_url: string | null; author?: string | null }): void {
  const line = parent.createDiv({ cls: "og-feed-source" });
  setIcon(line.createSpan({ cls: "og-feed-source-icon", attr: { "aria-hidden": "true" } }), item.source_kind === "github_release" ? "tag" : "badge-check");
  const who = item.source_kind === "github_release" ? t("feed.srcRelease")
    : item.source_kind === "developer" ? t("feed.srcDeveloper")
    : item.source_kind === "catalog" ? t("feed.srcCatalog") : t("feed.srcOwner");
  line.createSpan({ text: item.author ? `${who} · @${item.author}` : who });
  if (item.source_url) {
    line.createSpan({ text: " · " });
    line.createEl("a", { cls: "og-link", text: t("feed.source"), href: item.source_url, attr: { target: "_blank", rel: "noopener" } });
  }
}

function dateEl(parent: HTMLElement, iso: string, label?: string): void {
  parent.createEl("time", { cls: "og-muted og-feed-date", text: (label ? label + " " : "") + fromNow(iso), attr: { datetime: iso, title: fmtDate(iso) } });
}

/** One feed card. `game` is the catalog entry if the game is still listed (else the id is shown). */
export function feedCard(parent: HTMLElement, ctx: HubCtx, item: FeedItem, game: CatalogGame | undefined, opts: { showGame?: boolean } = {}): HTMLElement {
  const showGame = opts.showGame !== false;
  const name = game?.name ?? item.title ?? item.game_id;
  const card = parent.createEl("article", { cls: `og-card og-feed-card og-feed-${item.kind}`, attr: { "aria-label": `${t(KIND_LABEL[item.kind])}: ${name}`, tabindex: "-1", "data-key": item.key } });
  const head = card.createDiv({ cls: "og-feed-head" });
  if (showGame) {
    gameArt(head, { id: item.game_id, name, icon_url: game?.icon_url ?? null }, "og-feed-art", ctx.image);
  }
  const meta = head.createDiv({ cls: "og-feed-meta" });
  const top = meta.createDiv({ cls: "og-feed-top" });
  const kind = top.createSpan({ cls: `og-pill og-feed-kind og-kind-${item.kind}` });
  setIcon(kind.createSpan({ cls: "og-pill-icon", attr: { "aria-hidden": "true" } }), KIND_ICON[item.kind]);
  kind.createSpan({ text: t(KIND_LABEL[item.kind]) });
  if (showGame) {
    const g = top.createEl("button", { cls: "og-feed-game", text: name, attr: { type: "button" } });
    g.addEventListener("click", () => ctx.go({ section: "game", gameId: item.game_id, gameTab: "about" }));
  }
  dateEl(top, item.at, item.kind === "review" && isEdited(item) ? t("feed.edited") : undefined);

  if (item.kind === "review") {
    const a = item.author;
    const who = card.createDiv({ cls: "og-feed-author" });
    if (a) {
      const b = who.createEl("button", { cls: "og-feed-user", attr: { type: "button", "aria-label": t("people.open", { name: a.username }) } });
      picture(b, a.avatar_url, a.username, "og-avatar-xs", ctx.image);
      b.createSpan({ text: a.display_name ? `${a.display_name} (@${a.username})` : "@" + a.username });
      b.addEventListener("click", () => ctx.go({ section: "profile", profileName: a.username }));
    }
    pill(who, item.recommend ? "👍 " + t("rev.up") : "👎 " + t("rev.down"), item.recommend ? "og-pill-up" : "og-pill-down");
    if (item.body) expandable(card, item.body);
    const links = card.createDiv({ cls: "og-feed-links" });
    const all = links.createEl("button", { cls: "og-link-btn", text: t("feed.allReviews"), attr: { type: "button" } });
    all.addEventListener("click", () => ctx.go({ section: "game", gameId: item.game_id, gameTab: "reviews" }));
    return card;
  }

  if (item.kind === "new-game") {
    card.createEl("h3", { cls: "og-feed-title", text: t("feed.newGameTitle", { name }) });
    if (item.summary) card.createEl("p", { cls: "og-prose og-feed-summary", text: item.summary });
    sourceLine(card, { source_kind: item.source_kind, source_url: null });
    const links = card.createDiv({ cls: "og-feed-links" });
    const open = links.createEl("button", { cls: "og-link-btn", text: t("feed.openGame"), attr: { type: "button" } });
    open.addEventListener("click", () => ctx.go({ section: "game", gameId: item.game_id, gameTab: "about" }));
    return card;
  }

  const title = card.createEl("h3", { cls: "og-feed-title", text: item.title ?? "" });
  if (item.version) title.createSpan({ cls: "og-pill og-version", text: item.version });
  if (item.summary) card.createEl("p", { cls: "og-prose og-feed-summary", text: item.summary });
  sourceLine(card, { ...item, author: item.author?.username ?? null });
  const links = card.createDiv({ cls: "og-feed-links" });
  const open = links.createEl("button", { cls: "og-link-btn", text: item.kind === "patch-notes" ? t("feed.readNotes") : t("feed.readMore"), attr: { type: "button" } });
  open.addEventListener("click", () => ctx.go({ section: "game", gameId: item.game_id, gameTab: "updates" }));
  return card;
}

/** A post on the game's Updates tab (full text, never a guess: missing version / date are simply not shown). */
export function newsCard(parent: HTMLElement, item: NewsItem, actions?: (row: HTMLElement) => void): HTMLElement {
  const kind: FeedKind = item.kind === "patch_notes" ? "patch-notes" : item.kind;
  const card = parent.createEl("article", { cls: `og-card og-feed-card og-feed-${kind}`, attr: { "aria-label": `${t(KIND_LABEL[kind])}: ${item.title}` } });
  const top = card.createDiv({ cls: "og-feed-top" });
  const k = top.createSpan({ cls: `og-pill og-feed-kind og-kind-${kind}` });
  setIcon(k.createSpan({ cls: "og-pill-icon", attr: { "aria-hidden": "true" } }), KIND_ICON[kind]);
  k.createSpan({ text: t(KIND_LABEL[kind]) });
  if (item.status !== "published") pill(top, item.status === "draft" ? t("news.draft") : t("news.retracted"), "og-pill-warn");
  top.createEl("time", { cls: "og-muted og-feed-date", text: fmtDate(item.published_at), attr: { datetime: item.published_at } });
  const title = card.createEl("h3", { cls: "og-feed-title", text: item.title });
  if (item.version) title.createSpan({ cls: "og-pill og-version", text: item.version });
  if (item.summary) card.createEl("p", { cls: "og-prose og-feed-summary", text: item.summary });
  if (item.body) expandable(card, item.body, "og-prose og-news-body");
  sourceLine(card, item);
  if (actions) actions(card.createDiv({ cls: "og-feed-links" }));
  return card;
}
