// Data loading for the hub screens, separate from rendering. Wraps Backend with the Stage I RequestCache (TTL, LRU,
// in-flight dedupe, per-key generations) scoped to server + account, and keeps the offline cache file up to date.
// Screens ask only for what they show, so a hidden section never causes a request.
import type { StatNames } from "./stat-view";
import { isStale } from "../session-epoch";
import type { AchievementDef, LeaderboardDef, LeaderboardRow, Backend, CatalogGame, FriendRow, GameReviews, Profile, ReviewCursor } from "../backend";
import { parseLevels, type LevelInfo } from "../levels";
import type { ReviewItem, ReviewKey } from "../backend";
import {
  FEED_PAGE, kindsFor, newGameItems, parseFeed, parseGameNews, reviewCursorAfter, reviewToItem, v7Page,
  type FeedCursor, type FeedPage, type FeedQuery, type GameNewsPage,
} from "./feed-model";
import type { OfflineStore } from "../offline-store";
import { offlineCatalog, type LocalProgress } from "../offline";
import { RequestCache } from "../request-cache";

let stampSeq = 0;

export const CACHE_MS = 60_000;
/** the catalog changes rarely; one load per 10 minutes is plenty (Refresh forces a reload) */
export const CATALOG_MS = 10 * 60_000;

export type ReviewPages = { gameId: string; pages: (GameReviews & { next: ReviewCursor | null })[] };

export type BackendLike = Pick<Backend,
  "status" | "serverInfo" | "catalog" | "libraryIds" | "profile" | "friends" | "gameReviewsPage"
  | "gameAchievements" | "myGameAchievements" | "levels" | "supports" | "reviewsPublic" | "gameLeaderboards" | "leaderboard"
  | "reviewsList" | "feed" | "gameNews" | "statNames" | "achievementDefsFor" | "userAchievements">;

export interface GameAchievements {
  defs: AchievementDef[];
  /** ach_id → unlocked_at; empty when signed out */
  mine: Map<string, string>;
}

export type OfflineLike = Pick<OfflineStore, "data" | "load" | "setCatalog" | "setLibrary" | "readProgress">;

export class HubData {
  readonly cache = new RequestCache({ ttlMs: CACHE_MS, max: 100 });
  reviewPages: ReviewPages | null = null;
  private scopeKey = "";
  /** changes whenever cached data may be stale (refresh, account switch, my review / news changed); screens that
   *  keep loaded pages (the feed) start over when it moved */
  /** changes on every scope change / invalidation; unique across views (module-level sequence), so screen state kept
   *  in module variables never matches a stamp of another view or account */
  stamp = ++stampSeq;

  constructor(private backend: BackendLike, private offline: OfflineLike) {}

  /** Cached data belongs to one server + account; switching drops it (and the loaded review pages). */
  scope(): string {
    const st = this.backend.status();
    const key = `${this.backend.serverInfo().url}|${st.accountKey ?? "-"}`;
    if (key !== this.scopeKey) {
      this.scopeKey = key;
      this.cache.scope(key);
      this.reviewPages = null;
      this.stamp = ++stampSeq;
    }
    return key;
  }

  invalidate(prefix?: string): void {
    this.cache.invalidate(prefix);
    if (!prefix) { this.reviewPages = null; this.stamp = ++stampSeq; }
  }

  private canFetch(): boolean {
    const st = this.backend.status();
    return st.online && st.configured;
  }

  /** The server catalog (cached 10 min), saved for offline use. */
  catalog(): Promise<CatalogGame[]> {
    return this.cache.get("catalog", async () => {
      const games = await this.backend.catalog();
      this.offline.setCatalog(this.backend.serverInfo().url, games);
      return games;
    }, CATALOG_MS);
  }

  /** Catalog without the network: this server's cached copy, else the bundled list. */
  async offlineCatalog(): Promise<{ games: CatalogGame[]; at: number | null; bundled: boolean }> {
    await this.offline.load();
    return offlineCatalog(this.offline.data, this.backend.serverInfo().url);
  }

  /** Online catalog when possible, otherwise the offline one; never throws for a network problem. */
  async catalogOrOffline(): Promise<{ games: CatalogGame[]; offline: boolean; at: number | null; bundled: boolean; error: unknown }> {
    if (this.canFetch()) {
      try {
        return { games: await this.catalog(), offline: false, at: Date.now(), bundled: false, error: null };
      } catch (e) {
        const off = await this.offlineCatalog();
        return { ...off, offline: true, error: e };
      }
    }
    return { ...(await this.offlineCatalog()), offline: true, error: null };
  }

  /** Ids of my library games: live (cached 60 s) when online, else this account's cached list. */
  async ownedIds(): Promise<Set<string>> {
    const st = this.backend.status();
    if (!st.signedIn || !st.accountKey) return new Set();
    const key = st.accountKey;
    if (!this.canFetch()) return new Set(this.cachedOwnedIds(key));
    try {
      const ids = await this.cache.get("library-ids", async () => {
        const list = await this.backend.libraryIds();
        this.offline.setLibrary(key, list);
        return list;
      });
      return new Set(ids);
    } catch (e) {
      if ((e as { name?: string })?.name === "StaleSessionError") throw e;
      return new Set(this.cachedOwnedIds(key));
    }
  }

  cachedOwnedIds(accountKey: string): string[] {
    return this.offline.data.accounts[accountKey]?.libraryIds ?? [];
  }

  /** My full profile (library with stats, achievements, activity): one request, cached 60 s. */
  async myProfile(): Promise<Profile | null> {
    const st = this.backend.status();
    if (!st.signedIn || !st.username || !st.accountKey || !this.canFetch()) return null;
    const key = st.accountKey;
    const p = await this.profile(st.username);
    // the profile lists the library: keep its ids for offline use (same as the library-ids select)
    if (p?.relation === "self" && p.games) this.offline.setLibrary(key, p.games.map((g) => g.game_id));
    return p;
  }

  profile(name: string): Promise<Profile | null> {
    return this.cache.get("profile:" + name.toLowerCase(), () => this.backend.profile(name));
  }

  friends(): Promise<FriendRow[]> {
    return this.cache.get("friends", () => this.backend.friends());
  }

  /** First reviews page of a game (kept until the game, the account or the data changes). */
  async reviews(gameId: string): Promise<ReviewPages> {
    if (this.reviewPages?.gameId !== gameId) {
      const first = await this.backend.gameReviewsPage(gameId);
      this.reviewPages = { gameId, pages: [first] };
    }
    return this.reviewPages;
  }

  async moreReviews(gameId: string, cursor: ReviewCursor): Promise<void> {
    const pg = await this.backend.gameReviewsPage(gameId, cursor);
    if (this.reviewPages?.gameId === gameId) this.reviewPages.pages.push(pg);
  }

  /** Achievement list of a game (cached 10 min) and mine in it (cached 60 s). Only asked when its tab is open. */
  async achievements(gameId: string): Promise<GameAchievements> {
    const st = this.backend.status();
    const [defs, mine] = await Promise.all([
      this.cache.get("ach:" + gameId, () => this.backend.gameAchievements(gameId), CATALOG_MS),
      st.signedIn ? this.cache.get("my-ach:" + gameId, () => this.backend.myGameAchievements(gameId)) : Promise.resolve([]),
    ]);
    return { defs, mine: new Map(mine.map((r) => [r.ach_id, r.unlocked_at])) };
  }

  /**
   * Achievement definitions of these games, keyed "gameId/achId" (one request per set of games, cached 10 min). Labels
   * only: on failure the map is empty and no description is shown (never invented).
   */
  async achievementDefs(gameIds: string[]): Promise<Map<string, AchievementDef & { game_id: string }>> {
    const out = new Map<string, AchievementDef & { game_id: string }>();
    const ids = [...new Set(gameIds)].sort();
    if (!ids.length) return out;
    let rows: (AchievementDef & { game_id: string })[] = [];
    try { rows = await this.cache.get("achdefs:" + ids.join(","), () => this.backend.achievementDefsFor(ids), CATALOG_MS); }
    catch (e) { if (isStale(e)) throw e; return out; }
    for (const r of rows) out.set(r.game_id + "/" + r.ach_id, r);
    return out;
  }

  /** All achievements of a player the viewer may see (cached 60 s per player). */
  userAchievements(userId: string): Promise<{ game_id: string; ach_id: string; unlocked_at: string }[]> {
    return this.cache.get("uach:" + userId, () => this.backend.userAchievements(userId));
  }

  /** Stat names of these games from their manifests (cached 10 min). Labels only: on failure the raw keys are used. */
  async statNames(gameIds: string[]): Promise<StatNames> {
    const out: StatNames = new Map();
    const ids = [...new Set(gameIds)].sort();
    if (!ids.length) return out;
    let rows: { game_id: string; stat_id: string; name: string }[] = [];
    try { rows = await this.cache.get("statnames:" + ids.join(","), () => this.backend.statNames(ids), CATALOG_MS); }
    catch (e) { if (isStale(e)) throw e; return out; }
    for (const r of rows) {
      let m = out.get(r.game_id);
      if (!m) out.set(r.game_id, m = new Map<string, string>());
      m.set(r.stat_id, r.name);
    }
    return out;
  }

  /** Leaderboards of a game (cached 10 min) — only asked when the Leaderboards tab is open. */
  leaderboards(gameId: string): Promise<LeaderboardDef[]> {
    return this.cache.get("lbs:" + gameId, () => this.backend.gameLeaderboards(gameId), CATALOG_MS);
  }

  /** All-time top 100 of one leaderboard (cached 60 s). */
  leaderboard(gameId: string, lbId: string): Promise<LeaderboardRow[]> {
    return this.cache.get(`lb:${gameId}:${lbId}`, () => this.backend.leaderboard(gameId, lbId));
  }

  // ---------- news & community (Stage IV-A) ----------

  /** Official news / updates need the draft migration v9 ("news" in server_info). False on production v7. */
  newsAvailable(): boolean {
    return this.canFetch() && this.backend.supports("news");
  }

  feedAvailable(): boolean { return this.canFetch(); }

  /**
   * One feed page (20). v9: get_feed. v7: catalog dates (cached catalog, no request) + one page of visible reviews
   * (RLS); official news is missing there and the screen says so. Cached 60 s per query + cursor.
   */
  feedPage(q: FeedQuery, cursor: FeedCursor | null, limit = FEED_PAGE): Promise<FeedPage> {
    const key = `feed:${q.type}|${q.friends ? 1 : 0}|${q.library ? 1 : 0}|${limit}|${cursor ? cursor.at + "|" + cursor.key : "-"}`;
    return this.cache.get(key, async () => {
      const st = this.backend.status();
      const friends = q.friends && st.signedIn;
      const library = q.library && st.signedIn;
      if (this.backend.supports("news")) {
        return parseFeed(await this.backend.feed({ types: kindsFor(q).map((k) => k.replace("-", "_")), friends, library, limit, before: cursor }));
      }
      const kinds = kindsFor(q);
      const owned = library ? [...await this.ownedIds()] : null;
      let catalog = kinds.includes("new-game") ? newGameItems(await this.catalog()) : [];
      if (owned) catalog = catalog.filter((i) => owned.includes(i.game_id));
      let reviews: ReviewItem[] = [];
      if (kinds.includes("review")) {
        const userIds = friends ? (await this.friends()).filter((f) => f.status === "accepted").map((f) => f.user_id) : undefined;
        const skip = (userIds && !userIds.length) || (owned && !owned.length);
        if (!skip) reviews = await this.backend.reviewsList({ userIds, gameIds: owned ?? undefined, before: reviewCursorAfter(cursor), limit });
      }
      return v7Page({ catalog, reviews: reviews.map(reviewToItem), reviewsFull: reviews.length >= limit, cursor, limit });
    });
  }

  /** Official news of one game (draft v9), 20 per page. Null without the server feature (no request). */
  async gameNews(gameId: string, before: { at: string; id: number } | null = null, limit = 20): Promise<GameNewsPage | null> {
    if (!this.newsAvailable()) return null;
    const key = `gnews:${gameId}|${limit}|${before ? before.at + "|" + before.id : "-"}`;
    return this.cache.get(key, async () => parseGameNews(await this.backend.gameNews(gameId, before, limit)));
  }

  /** Visible reviews of one author (profile "Reviews"), newest first. RLS decides what the caller may see. */
  userReviews(authorId: string, before: ReviewKey | null, limit = 10): Promise<ReviewItem[]> {
    return this.cache.get(`ureviews:${authorId}|${limit}|${before ? `${before.at}|${before.user}|${before.game}` : "-"}`,
      () => this.backend.reviewsList({ authorId, before, limit }));
  }

  /** Reviews of one game by my friends (game page "Friends" filter). */
  async friendReviews(gameId: string, before: ReviewKey | null, limit = 20): Promise<ReviewItem[]> {
    const ids = (await this.friends()).filter((f) => f.status === "accepted").map((f) => f.user_id);
    if (!ids.length) return [];
    return this.cache.get(`greviews:${gameId}|${limit}|${before ? `${before.at}|${before.user}|${before.game}` : "-"}`,
      () => this.backend.reviewsList({ gameId, userIds: ids, before, limit }));
  }

  /** After my review was posted, edited or deleted: every view that can show reviews is reloaded. */
  reviewsChanged(): void {
    this.reviewPages = null;
    this.stamp = ++stampSeq;
    for (const p of ["feed:", "ureviews:", "greviews:", "profile:"]) this.cache.invalidate(p);
  }

  /** After a news post was saved or retracted. */
  newsChanged(): void {
    this.stamp = ++stampSeq;
    for (const p of ["feed:", "gnews:"]) this.cache.invalidate(p);
  }

  /** Whether the server can report levels (draft migration v8). False on production today: no request at all. */
  levelsAvailable(): boolean {
    return this.canFetch() && this.backend.supports("levels");
  }

  /** Levels of these players (cached 60 s per set); null when the server has no levels yet or the call failed. */
  async levels(ids: string[]): Promise<Map<string, LevelInfo> | null> {
    if (!this.levelsAvailable() || !ids.length) return null;
    const key = "levels:" + [...new Set(ids)].sort().join(",");
    try {
      return parseLevels(await this.cache.get(key, () => this.backend.levels(ids)));
    } catch (e) {
      if ((e as { name?: string })?.name === "StaleSessionError") throw e;
      return null;
    }
  }

  /** My "reviews visible to everyone" switch (cached 60 s), for the note on the review form. */
  async reviewsPublic(): Promise<boolean | null> {
    if (!this.canFetch() || !this.backend.status().signedIn) return null;
    try { return await this.cache.get("reviews-public", () => this.backend.reviewsPublic()); }
    catch (e) { if ((e as { name?: string })?.name === "StaleSessionError") throw e; return null; }
  }

  /** Local progress of installed games from their SDK files (no network). */
  async localProgress(games: CatalogGame[], installed: (pluginId: string) => boolean): Promise<Record<string, LocalProgress | null>> {
    const out: Record<string, LocalProgress | null> = {};
    await Promise.all(games.filter((g) => g.plugin_id && installed(g.plugin_id)).slice(0, 100).map(async (g) => {
      out[g.id] = await this.offline.readProgress(g.plugin_id);
    }));
    return out;
  }
}
