// News & community feed model (Stage IV-A). Pure functions, no DOM, no network: item shapes, ordering, keyset
// cursors, merging pages without duplicates, and the v7 fallback that builds the feed from what schema 7 already
// exposes (catalog dates + visible reviews). The server version (draft migration v9, get_feed) uses the same keys.
import type { CatalogGame, ReviewItem } from "../backend";

export type FeedKind = "new-game" | "update" | "patch-notes" | "announcement" | "review";
export type FeedType = "all" | "news" | "reviews";
export type NewsKind = "update" | "patch_notes" | "announcement";
export type SourceKind = "owner" | "developer" | "github_release" | "catalog";

export interface FeedAuthor { id: string; username: string; display_name: string | null; avatar_url: string | null }

export interface FeedItem {
  /** unique and totally ordered together with `at`: g:<game>, n:<12-digit id>, r:<user>:<game> */
  key: string;
  kind: FeedKind;
  at: string;
  game_id: string;
  title: string | null;
  summary: string | null;
  body: string | null;
  version: string | null;
  source_url: string | null;
  source_kind: SourceKind | null;
  author: FeedAuthor | null;
  recommend: boolean | null;
  /** review: first posted; differs from `at` (updated_at) when the review was edited */
  created_at: string | null;
  news_id: number | null;
}

export interface FeedCursor { at: string; key: string }
export interface FeedQuery { type: FeedType; friends: boolean; library: boolean }
export interface FeedPage { items: FeedItem[]; next: FeedCursor | null }

export const FEED_PAGE = 20;

/** Kinds a query asks for. "Friends only" is about people: it keeps player reviews by friends only. */
export function kindsFor(q: FeedQuery): FeedKind[] {
  if (q.friends || q.type === "reviews") return ["review"];
  if (q.type === "news") return ["new-game", "update", "patch-notes", "announcement"];
  return ["new-game", "update", "patch-notes", "announcement", "review"];
}

export const isNewsKind = (k: FeedKind) => k !== "review";

/** Feed order: newest first, ties broken by key (descending), the same as the SQL `(at, key) desc`. */
export function compareFeed(a: { at: string; key: string }, b: { at: string; key: string }): number {
  const ta = Date.parse(a.at), tb = Date.parse(b.at);
  if (ta !== tb) return tb - ta;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/** strictly after the cursor in feed order (= older) */
export function olderThan(item: { at: string; key: string }, c: FeedCursor | null): boolean {
  return !c || compareFeed(item, c) > 0;
}

export function cursorOf(item: FeedItem): FeedCursor { return { at: item.at, key: item.key }; }

/** Appends a page, dropping anything already shown (a review edited between two pages moves up, never twice). */
export function mergePages(shown: FeedItem[], page: FeedItem[]): FeedItem[] {
  const seen = new Set(shown.map((i) => i.key));
  const out = [...shown];
  for (const i of page) if (!seen.has(i.key)) { seen.add(i.key); out.push(i); }
  return out;
}

export function reviewKey(r: Pick<ReviewItem, "user_id" | "game_id">): string { return `r:${r.user_id}:${r.game_id}`; }

/** a review counts as edited when it was changed more than a minute after posting */
export function isEdited(i: Pick<FeedItem, "at" | "created_at">): boolean {
  return !!i.created_at && Date.parse(i.at) - Date.parse(i.created_at) > 60_000;
}

export function reviewToItem(r: ReviewItem): FeedItem {
  return {
    key: reviewKey(r), kind: "review", at: r.updated_at, game_id: r.game_id, title: null, summary: null, body: r.body,
    version: null, source_url: null, source_kind: null,
    author: { id: r.user_id, username: r.username, display_name: r.display_name, avatar_url: r.avatar_url },
    recommend: r.recommend, created_at: r.created_at, news_id: null,
  };
}

/** "New in the catalog" items from the catalog's own creation dates (no extra table, no extra request). */
export function newGameItems(games: CatalogGame[]): FeedItem[] {
  return games.filter((g) => typeof g.created_at === "string" && !Number.isNaN(Date.parse(g.created_at))).map((g) => ({
    key: `g:${g.id}`, kind: "new-game" as const, at: g.created_at as string, game_id: g.id, title: g.name, summary: g.description,
    body: null, version: null, source_url: null, source_kind: "catalog" as const, author: null, recommend: null, created_at: null, news_id: null,
  }));
}

/**
 * One v7 page: catalog items (local) merged with one page of visible reviews older than the cursor.
 * `reviews` must be the server's next page (at most `limit`, keyset after the cursor); `reviewsFull` = it was full.
 */
export function v7Page(input: {
  catalog: FeedItem[]; reviews: FeedItem[]; reviewsFull: boolean; cursor: FeedCursor | null; limit: number;
}): FeedPage {
  const all = [...input.catalog.filter((i) => olderThan(i, input.cursor)), ...input.reviews.filter((i) => olderThan(i, input.cursor))]
    .sort(compareFeed);
  const items = all.slice(0, input.limit);
  const more = all.length > input.limit || input.reviewsFull;
  return { items, next: more && items.length ? cursorOf(items[items.length - 1]) : null };
}

/** The review keyset that continues after a feed cursor (see Backend.reviewsList). */
export function reviewCursorAfter(c: FeedCursor | null): { at: string; user?: string; game?: string } | null {
  if (!c) return null;
  const m = /^r:([0-9a-f-]{36}):(.+)$/.exec(c.key);
  // a review key: exact keyset; any other key ("g:", "n:") sorts below "r:", so every review at the same time
  // was already shown: continue strictly before that time
  return m ? { at: c.at, user: m[1], game: m[2] } : { at: c.at };
}

const KINDS: Record<string, FeedKind> = { "new-game": "new-game", new_game: "new-game", update: "update", patch_notes: "patch-notes", "patch-notes": "patch-notes", announcement: "announcement", review: "review" };
const SOURCES = new Set(["owner", "developer", "github_release", "catalog"]);

/** Server feed rows (draft v9). Malformed rows are dropped, nothing is filled in. */
export function parseFeed(raw: unknown): FeedPage {
  const o = (raw ?? {}) as { items?: unknown; next?: unknown };
  const items: FeedItem[] = [];
  for (const r of Array.isArray(o.items) ? o.items as Record<string, unknown>[] : []) {
    const kind = KINDS[String(r?.kind)];
    if (!kind || typeof r.key !== "string" || typeof r.at !== "string" || typeof r.game_id !== "string") continue;
    const a = r.author as Record<string, unknown> | null | undefined;
    items.push({
      key: r.key, kind, at: r.at, game_id: r.game_id,
      title: str(r.title), summary: str(r.summary), body: str(r.body), version: str(r.version),
      source_url: httpsOnly(str(r.source_url)), source_kind: SOURCES.has(String(r.source_kind)) ? r.source_kind as SourceKind : null,
      author: a && typeof a.id === "string" && typeof a.username === "string"
        ? { id: a.id, username: a.username, display_name: str(a.display_name), avatar_url: str(a.avatar_url) } : null,
      recommend: typeof r.recommend === "boolean" ? r.recommend : null,
      created_at: str(r.created_at), news_id: typeof r.news_id === "number" ? r.news_id : null,
    });
  }
  const n = o.next as { at?: unknown; key?: unknown } | null | undefined;
  return { items, next: n && typeof n.at === "string" && typeof n.key === "string" ? { at: n.at, key: n.key } : null };
}

function str(v: unknown): string | null { return typeof v === "string" && v.length ? v : null; }
/** only https links are rendered as sources */
export function httpsOnly(u: string | null): string | null { return u && /^https:\/\/[^\s]+$/.test(u) ? u : null; }

// ---------- per-game news (draft v9) ----------

export interface NewsItem {
  id: number; game_id: string; kind: NewsKind; title: string; summary: string | null; body: string | null;
  version: string | null; source_url: string | null; source_kind: SourceKind | null; published_at: string;
  author: string | null; status: "published" | "draft" | "retracted";
}
export interface GameNewsPage { items: NewsItem[]; next: { at: string; id: number } | null; canPublish: boolean }

export function parseGameNews(raw: unknown): GameNewsPage {
  const o = (raw ?? {}) as { items?: unknown; next?: unknown; can_publish?: unknown };
  const items: NewsItem[] = [];
  for (const r of Array.isArray(o.items) ? o.items as Record<string, unknown>[] : []) {
    const kind = r?.kind;
    if (typeof r.id !== "number" || typeof r.title !== "string" || typeof r.published_at !== "string"
      || (kind !== "update" && kind !== "patch_notes" && kind !== "announcement")) continue;
    const status = r.status === "draft" || r.status === "retracted" ? r.status : "published";
    items.push({
      id: r.id, game_id: typeof r.game_id === "string" ? r.game_id : "", kind, title: r.title, summary: str(r.summary), body: str(r.body),
      version: str(r.version), source_url: httpsOnly(str(r.source_url)),
      source_kind: SOURCES.has(String(r.source_kind)) ? r.source_kind as SourceKind : null,
      published_at: r.published_at, author: str(r.author), status,
    });
  }
  const n = o.next as { at?: unknown; id?: unknown } | null | undefined;
  return { items, next: n && typeof n.at === "string" && typeof n.id === "number" ? { at: n.at, id: n.id } : null, canPublish: o.can_publish === true };
}

/** Latest published version: the newest published "update" that names a version. Null if none says so. */
export function latestVersion(items: NewsItem[]): NewsItem | null {
  return items.filter((i) => i.status === "published" && i.kind === "update" && !!i.version)
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at) || b.id - a.id)[0] ?? null;
}

export function newsKindToFeed(k: NewsKind): FeedKind { return k === "patch_notes" ? "patch-notes" : k; }
