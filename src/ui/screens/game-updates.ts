// Game page: "Updates" tab and the "Latest news" block. Official posts come only from the server (draft migration
// v9: owner / authorized developer posts, owner-entered releases from the official repository, owner entries with a
// source link). The published version is never compared with the version installed in this vault, so there is no
// "Update available" here, and nothing is shown that the server did not publish.
import type { CatalogGame, NewsInput } from "../../backend";
import { t } from "../../i18n";
import { isStale } from "../../session-epoch";
import { fmtDate } from "../../views/time";
import { button, emptyState, section, select } from "../components";
import type { HubCtx } from "../context";
import { newsCard } from "../feed-card";
import { httpsOnly, latestVersion, type GameNewsPage, type NewsItem, type NewsKind } from "../feed-model";

/** loaded pages per game while the hub is open; reset with the data stamp */
const pagesUi = new Map<string, { stamp: number; pages: GameNewsPage[] }>();
export function resetUpdatesUi(): void { pagesUi.clear(); }

export async function renderUpdatesTab(body: HTMLElement, ctx: HubCtx, g: CatalogGame): Promise<void> {
  body.createDiv({ cls: "og-muted og-feed-hint", text: t("news.notCompared") });
  if (!ctx.data.newsAvailable()) {
    emptyState(body, { icon: "package", title: t("news.v7Title"), body: t("news.v7Body") });
    if (g.created_at) body.createDiv({ cls: "og-muted og-pad", text: t("news.addedOn", { date: fmtDate(g.created_at) }) });
    return;
  }
  let state = pagesUi.get(g.id);
  if (!state || state.stamp !== ctx.data.stamp) {
    const first = await ctx.data.gameNews(g.id);
    if (!ctx.alive()) return;
    state = { stamp: ctx.data.stamp, pages: first ? [first] : [] };
    pagesUi.set(g.id, state);
  }
  const items = state.pages.flatMap((p) => p.items);
  const canPublish = state.pages[0]?.canPublish ?? false;
  const latest = latestVersion(items);
  if (latest?.version) {
    const card = body.createDiv({ cls: "og-card og-latest-version" });
    card.createDiv({ cls: "og-label", text: t("news.latest") });
    card.createDiv({ cls: "og-latest-num", text: latest.version });
    card.createDiv({ cls: "og-muted", text: t("news.publishedOn", { date: fmtDate(latest.published_at) }) });
  }
  if (canPublish) renderNewsForm(body, ctx, g, null);
  if (!items.length) { emptyState(body, { icon: "package", title: t("news.none") }); return; }
  const list = body.createDiv({ cls: "og-feed-list" });
  for (const n of items) {
    newsCard(list, n, canPublish ? (row) => {
      const edit = row.createEl("button", { cls: "og-link-btn", text: t("news.edit"), attr: { type: "button" } });
      edit.addEventListener("click", () => { list.empty(); renderNewsForm(list, ctx, g, n); });
      if (n.status !== "retracted") {
        button(row, {
          text: t("news.retract"), warning: true, cls: "og-btn-sm",
          onClick: async () => {
            try { await ctx.backend.retractNews(n.id); ctx.data.newsChanged(); ctx.rerender(); }
            catch (e) { if (!isStale(e)) ctx.notify((e as Error).message); }
          },
        });
      }
    } : undefined);
  }
  const next = state.pages[state.pages.length - 1]?.next;
  if (next) {
    const more = button(body, {
      text: t("feed.loadMore"), cls: "og-more",
      onClick: async () => {
        more.disabled = true;
        try {
          const pg = await ctx.data.gameNews(g.id, next);
          const cur = pagesUi.get(g.id);
          if (pg && cur && cur === state) {
            const seen = new Set(cur.pages.flatMap((p) => p.items.map((i) => i.id)));
            cur.pages.push({ ...pg, items: pg.items.filter((i) => !seen.has(i.id)) });
          }
          ctx.rerender();
        } catch (e) { more.disabled = false; if (!isStale(e)) ctx.notify((e as Error).message); }
      },
    });
  }
}

/** About tab block: the three newest published posts (same cached first page as the Updates tab; v9 only). */
export async function renderLatestGameNews(parent: HTMLElement, ctx: HubCtx, g: CatalogGame): Promise<void> {
  if (!ctx.data.newsAvailable()) return;
  let page: GameNewsPage | null = null;
  try { page = await ctx.data.gameNews(g.id); } catch (e) { if (isStale(e)) throw e; return; }
  if (!ctx.alive() || !page) return;
  const items = page.items.filter((i) => i.status === "published").slice(0, 3);
  if (!items.length) return;
  const s = section(parent, t("news.latestNews"), { text: t("news.all"), onClick: () => ctx.go({ section: "game", gameId: g.id, gameTab: "updates" }) });
  const list = s.createDiv({ cls: "og-feed-list og-feed-compact" });
  for (const n of items) newsCard(list, { ...n, body: null });
}

export interface NewsFormValues { kind: NewsKind; title: string; summary: string; body: string; version: string; sourceUrl: string; sourceKind: NewsInput["sourceKind"] }

/** Client-side checks (the server checks the same and the permission). Returns an error message key or null. */
export function checkNews(v: NewsFormValues): "news.eTitle" | "news.eSummary" | "news.eBody" | "news.eVersion" | "news.eSource" | null {
  if (v.title.trim().length < 3 || v.title.trim().length > 120) return "news.eTitle";
  if (v.summary.length > 300) return "news.eSummary";
  if (v.body.length > 8000) return "news.eBody";
  if (v.version && !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/.test(v.version)) return "news.eVersion";
  if (!httpsOnly(v.sourceUrl.trim())) return "news.eSource";
  return null;
}

function renderNewsForm(parent: HTMLElement, ctx: HubCtx, g: CatalogGame, n: NewsItem | null): void {
  const box = parent.createEl("details", { cls: "og-card og-news-form" });
  if (n) box.setAttribute("open", "");
  box.createEl("summary", { text: n ? t("news.editTitle") : t("news.new") });
  box.createDiv({ cls: "og-muted", text: t("news.formHint") });
  let kind: NewsKind = n?.kind ?? "update";
  select<NewsKind>(box, t("news.kind"), [
    { value: "update", label: t("feed.kUpdate") }, { value: "patch_notes", label: t("feed.kPatch") }, { value: "announcement", label: t("feed.kAnnouncement") },
  ], kind, (v) => { kind = v; });
  let sourceKind: NewsInput["sourceKind"] = n?.source_kind === "developer" || n?.source_kind === "github_release" ? n.source_kind : "owner";
  select<NewsInput["sourceKind"]>(box, t("news.sourceKind"), [
    { value: "owner", label: t("feed.srcOwner") }, { value: "developer", label: t("feed.srcDeveloper") }, { value: "github_release", label: t("feed.srcRelease") },
  ], sourceKind, (v) => { sourceKind = v; });
  const field = (label: string, value: string, attrs: Record<string, string>, area = false) => {
    const l = box.createEl("label", { cls: "og-field" });
    l.createSpan({ cls: "og-label", text: label });
    const i = area ? l.createEl("textarea", { cls: "og-input", attr: attrs }) : l.createEl("input", { cls: "og-input", attr: { type: "text", ...attrs } });
    i.value = value;
    return i;
  };
  const title = field(t("news.title"), n?.title ?? "", { maxlength: "120" });
  const version = field(t("news.version"), n?.version ?? "", { maxlength: "40", placeholder: "1.4.0" });
  const summary = field(t("news.summary"), n?.summary ?? "", { maxlength: "300", rows: "2" }, true);
  const bodyEl = field(t("news.body"), n?.body ?? "", { maxlength: "8000", rows: "6" }, true);
  const source = field(t("news.sourceUrl"), n?.source_url ?? g.repo_url ?? "", { maxlength: "500", placeholder: "https://github.com/…/releases/tag/…" });
  const msg = box.createDiv({ cls: "og-muted", attr: { "aria-live": "polite" } });
  button(box, {
    text: n ? t("news.save") : t("news.publish"), cta: true,
    onClick: async () => {
      const v: NewsFormValues = { kind, title: title.value, summary: summary.value, body: bodyEl.value, version: version.value.trim(), sourceUrl: source.value.trim(), sourceKind };
      const err = checkNews(v);
      if (err) { msg.setText(t(err)); return; }
      msg.setText("…");
      try {
        await ctx.backend.saveNews({ id: n?.id ?? null, gameId: g.id, kind, title: v.title.trim(), summary: v.summary.trim(), body: v.body, version: v.version || null, sourceUrl: v.sourceUrl, sourceKind });
        ctx.data.newsChanged();
        ctx.rerender();
      } catch (e) { if (!isStale(e)) msg.setText((e as Error).message); }
    },
  });
}
