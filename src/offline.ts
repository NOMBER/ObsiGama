// What the hub can show without a server: games from the cached (or bundled) catalog, whether they are installed,
// and the progress each game keeps locally in its SDK file. Pure, unit-tested; nothing here touches the network.
import type { CatalogGame } from "./backend";

/** Shown when the hub has never loaded the catalog (fresh install, offline). Same ids as the server catalog. */
export const BUNDLED_CATALOG: CatalogGame[] = [
  {
    id: "mini-old-games", plugin_id: "good-old-games", name: "Mini Old Games",
    description: "Classic mini games inside Obsidian.", repo_url: null, icon_url: null,
    launch_command: "good-old-games:open-hub", in_store: true,
  },
  {
    id: "hellvault", plugin_id: "vault-shards", name: "HELLVAULT",
    description: "A retro shooter in your vault.", repo_url: null, icon_url: null,
    launch_command: "vault-shards:open", in_store: true,
  },
];

export interface LocalProgress {
  /** runs counted locally (stat "runs" if the game has one, else session count is unknown) */
  stats: Record<string, number | string>;
  achievements: number;
  /** events waiting for the server */
  pending: number;
  lastSyncAt: number | null;
  /** the game has "Connect to ObsiGama" switched on */
  connect: boolean;
}

/** Reads an SDK state file (obsigama-sync.json, SDK 0.1.x or 0.2.x). Never throws; garbage gives null. */
export function readLocalProgress(raw: unknown): LocalProgress | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  const stats: Record<string, number | string> = {};
  if (r.stats && typeof r.stats === "object") {
    for (const [k, v] of Object.entries(r.stats as Record<string, unknown>)) {
      if ((typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= 200)) stats[k] = v;
    }
  }
  const ach = r.achievements && typeof r.achievements === "object" ? Object.keys(r.achievements).length : 0;
  return {
    stats,
    achievements: ach,
    pending: Array.isArray(r.queue) ? r.queue.length : 0,
    lastSyncAt: typeof r.lastSyncAt === "number" ? r.lastSyncAt : null,
    connect: r.connect === true,
  };
}

export interface OfflineRow {
  game: CatalogGame;
  installed: boolean;
  enabled: boolean;
  progress: LocalProgress | null;
  lastPlayedAt: number | null;
  favourite: boolean;
}

/**
 * Library rows: favourites first, then installed games by last launch, then the rest by name.
 * `catalog` is the cached server catalog or BUNDLED_CATALOG.
 */
export function buildOfflineLibrary(input: {
  catalog: CatalogGame[];
  state: (pluginId: string) => { installed: boolean; enabled: boolean };
  progress: Record<string, LocalProgress | null>;
  recent: Record<string, number>;
  favourites: string[];
}): OfflineRow[] {
  const fav = new Set(input.favourites);
  const rows = input.catalog.map((game) => {
    const st = input.state(game.plugin_id);
    return {
      game,
      installed: st.installed,
      enabled: st.enabled,
      progress: input.progress[game.id] ?? null,
      lastPlayedAt: input.recent[game.id] ?? null,
      favourite: fav.has(game.id),
    };
  });
  return rows.sort((a, b) =>
    Number(b.favourite) - Number(a.favourite)
    || Number(b.installed) - Number(a.installed)
    || (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)
    || a.game.name.localeCompare(b.game.name));
}

/** "Updated 5 min ago" style label for cached data. */
export function updatedLabel(at: number | null, now: number): string {
  if (!at) return "Never updated";
  const m = Math.max(0, Math.round((now - at) / 60000));
  if (m < 1) return "Updated just now";
  if (m < 60) return `Updated ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `Updated ${h} h ago`;
  return `Updated ${Math.round(h / 24)} days ago`;
}

// ---------- persistent cache file ----------

export interface OfflineCacheData {
  v: 1;
  /** public catalog of the server it came from */
  catalog: { server: string; at: number; games: CatalogGame[] } | null;
  /** private data per account (accountKey); removed on sign-out */
  accounts: Record<string, { at: number; libraryIds: string[] }>;
  /** local launches, per game id */
  recent: Record<string, number>;
  favourites: string[];
}

export function emptyOfflineCache(): OfflineCacheData {
  return { v: 1, catalog: null, accounts: {}, recent: {}, favourites: [] };
}

/** Defensive parse of the cache file (it is a plain file in the vault and may be edited or truncated). */
export function normalizeOfflineCache(raw: unknown): OfflineCacheData {
  const out = emptyOfflineCache();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  const c = r.catalog as { server?: unknown; at?: unknown; games?: unknown } | null | undefined;
  if (c && typeof c.server === "string" && typeof c.at === "number" && Array.isArray(c.games)) {
    const games = c.games.filter(isCatalogGame).slice(0, 500);
    out.catalog = { server: c.server, at: c.at, games };
  }
  if (r.accounts && typeof r.accounts === "object") {
    for (const [k, v] of Object.entries(r.accounts as Record<string, unknown>)) {
      const a = v as { at?: unknown; libraryIds?: unknown };
      if (typeof a?.at === "number" && Array.isArray(a.libraryIds)) {
        out.accounts[k] = { at: a.at, libraryIds: a.libraryIds.filter((x): x is string => typeof x === "string").slice(0, 1000) };
      }
    }
  }
  if (r.recent && typeof r.recent === "object") {
    for (const [k, v] of Object.entries(r.recent as Record<string, unknown>)) if (typeof v === "number") out.recent[k] = v;
  }
  if (Array.isArray(r.favourites)) out.favourites = r.favourites.filter((x): x is string => typeof x === "string").slice(0, 200);
  return out;
}

function isCatalogGame(g: unknown): g is CatalogGame {
  const o = g as Record<string, unknown> | null;
  return !!o && typeof o.id === "string" && typeof o.plugin_id === "string" && typeof o.name === "string";
}

/** Catalog to show offline: the cached one of this server, otherwise the bundled list. */
export function offlineCatalog(cache: OfflineCacheData, server: string): { games: CatalogGame[]; at: number | null; bundled: boolean } {
  if (cache.catalog && cache.catalog.server === server && cache.catalog.games.length) {
    return { games: cache.catalog.games, at: cache.catalog.at, bundled: false };
  }
  return { games: BUNDLED_CATALOG, at: null, bundled: true };
}

/** Sign-out: forget the account's private data on this device. */
export function forgetAccount(cache: OfflineCacheData, accountKey: string): OfflineCacheData {
  const accounts = { ...cache.accounts };
  delete accounts[accountKey];
  return { ...cache, accounts };
}
