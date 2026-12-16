// Data loading for the hub screens, separate from rendering. Wraps Backend with the Stage I RequestCache (TTL, LRU,
// in-flight dedupe, per-key generations) scoped to server + account, and keeps the offline cache file up to date.
// Screens ask only for what they show, so a hidden section never causes a request.
import type { Backend, CatalogGame, FriendRow, GameReviews, Profile, ReviewCursor } from "../backend";
import type { OfflineStore } from "../offline-store";
import { offlineCatalog, type LocalProgress } from "../offline";
import { RequestCache } from "../request-cache";

export const CACHE_MS = 60_000;
/** the catalog changes rarely; one load per 10 minutes is plenty (Refresh forces a reload) */
export const CATALOG_MS = 10 * 60_000;

export type ReviewPages = { gameId: string; pages: (GameReviews & { next: ReviewCursor | null })[] };

export type BackendLike = Pick<Backend,
  "status" | "serverInfo" | "catalog" | "libraryIds" | "profile" | "friends" | "gameReviewsPage">;

export type OfflineLike = Pick<OfflineStore, "data" | "load" | "setCatalog" | "setLibrary" | "readProgress">;

export class HubData {
  readonly cache = new RequestCache({ ttlMs: CACHE_MS, max: 100 });
  reviewPages: ReviewPages | null = null;
  private scopeKey = "";

  constructor(private backend: BackendLike, private offline: OfflineLike) {}

  /** Cached data belongs to one server + account; switching drops it (and the loaded review pages). */
  scope(): string {
    const st = this.backend.status();
    const key = `${this.backend.serverInfo().url}|${st.accountKey ?? "-"}`;
    if (key !== this.scopeKey) {
      this.scopeKey = key;
      this.cache.scope(key);
      this.reviewPages = null;
    }
    return key;
  }

  invalidate(prefix?: string): void {
    this.cache.invalidate(prefix);
    if (!prefix) this.reviewPages = null;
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

  /** Local progress of installed games from their SDK files (no network). */
  async localProgress(games: CatalogGame[], installed: (pluginId: string) => boolean): Promise<Record<string, LocalProgress | null>> {
    const out: Record<string, LocalProgress | null> = {};
    await Promise.all(games.filter((g) => g.plugin_id && installed(g.plugin_id)).slice(0, 100).map(async (g) => {
      out[g.id] = await this.offline.readProgress(g.plugin_id);
    }));
    return out;
  }
}
