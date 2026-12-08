// Per-account UI preferences (favourites, hidden games, local launches) and device-wide view preferences.
// Stored in plugin data (data.json, key "__ui"), never sent anywhere. Pure model + a small store.
// Isolation: every account has its own scope (server + user); signed out uses the server's "guest" scope.
// A scope's data is never shown in another scope, so switching accounts cannot leak favourites or hidden games.

export interface ScopePrefs {
  favorites: string[];
  hidden: string[];
  /** last launch from this hub, per game id (ms) */
  recent: Record<string, number>;
  at: number;
}

export type LibraryView = "grid" | "list";
export type LibrarySort = "recent" | "name" | "playtime" | "achievements" | "status";
export type LibraryFilter = "all" | "installed" | "not-installed" | "favorites" | "hidden";
export type CatalogSort = "featured" | "name" | "installed" | "recent";
export type CatalogFilter = "all" | "installed" | "not-installed" | "in-library" | "connected" | "open-source";

export interface DevicePrefs {
  libraryView: LibraryView;
  librarySort: LibrarySort;
  libraryFilter: LibraryFilter;
  catalogSort: CatalogSort;
  catalogFilter: CatalogFilter;
  navCollapsed: boolean;
}

export interface UiPrefsData {
  v: 1;
  device: DevicePrefs;
  scopes: Record<string, ScopePrefs>;
  /** the device-wide favourites/recent of 1.2.0 (offline-cache.json) were moved into one scope */
  legacyImported: boolean;
}

export const MAX_SCOPES = 40;
const MAX_IDS = 500;

export const DEFAULT_DEVICE: DevicePrefs = {
  libraryView: "grid", librarySort: "recent", libraryFilter: "all",
  catalogSort: "featured", catalogFilter: "all", navCollapsed: false,
};

export function emptyPrefs(): UiPrefsData {
  return { v: 1, device: { ...DEFAULT_DEVICE }, scopes: {}, legacyImported: false };
}

export function emptyScope(now = 0): ScopePrefs {
  return { favorites: [], hidden: [], recent: {}, at: now };
}

/** The scope of the signed-in account, or the server's guest scope. */
export function prefsScope(serverId: string, accountKey: string | null | undefined): string {
  return accountKey ?? `${serverId}:guest`;
}

function oneOf<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : d;
}

function ids(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 100))].slice(0, MAX_IDS);
}

/** Defensive parse (data.json is a plain file and may be edited by hand or by a sync tool). */
export function normalizePrefs(raw: unknown): UiPrefsData {
  const out = emptyPrefs();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  const d = (r.device ?? {}) as Record<string, unknown>;
  out.device = {
    libraryView: oneOf(d.libraryView, ["grid", "list"] as const, DEFAULT_DEVICE.libraryView),
    librarySort: oneOf(d.librarySort, ["recent", "name", "playtime", "achievements", "status"] as const, DEFAULT_DEVICE.librarySort),
    libraryFilter: oneOf(d.libraryFilter, ["all", "installed", "not-installed", "favorites", "hidden"] as const, DEFAULT_DEVICE.libraryFilter),
    catalogSort: oneOf(d.catalogSort, ["featured", "name", "installed", "recent"] as const, DEFAULT_DEVICE.catalogSort),
    catalogFilter: oneOf(d.catalogFilter, ["all", "installed", "not-installed", "in-library", "connected", "open-source"] as const, DEFAULT_DEVICE.catalogFilter),
    navCollapsed: d.navCollapsed === true,
  };
  if (r.scopes && typeof r.scopes === "object") {
    for (const [k, v] of Object.entries(r.scopes as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || k.length > 200) continue;
      const s = v as Record<string, unknown>;
      const recent: Record<string, number> = {};
      if (s.recent && typeof s.recent === "object") {
        for (const [g, ts] of Object.entries(s.recent as Record<string, unknown>)) {
          if (typeof ts === "number" && Number.isFinite(ts) && g.length <= 100) recent[g] = ts;
        }
      }
      out.scopes[k] = { favorites: ids(s.favorites), hidden: ids(s.hidden), recent, at: typeof s.at === "number" ? s.at : 0 };
    }
  }
  out.legacyImported = r.legacyImported === true;
  return pruneScopes(out);
}

/** Keeps the most recently used scopes only (accounts that were used on this device long ago drop out). */
export function pruneScopes(p: UiPrefsData, max = MAX_SCOPES): UiPrefsData {
  const keys = Object.keys(p.scopes);
  if (keys.length <= max) return p;
  const keep = keys.sort((a, b) => p.scopes[b].at - p.scopes[a].at).slice(0, max);
  const scopes: Record<string, ScopePrefs> = {};
  for (const k of keep) scopes[k] = p.scopes[k];
  return { ...p, scopes };
}

export function getScope(p: UiPrefsData, scope: string): ScopePrefs {
  return p.scopes[scope] ?? emptyScope();
}

function withScope(p: UiPrefsData, scope: string, fn: (s: ScopePrefs) => ScopePrefs, now: number): UiPrefsData {
  const next = fn({ ...getScope(p, scope) });
  return pruneScopes({ ...p, scopes: { ...p.scopes, [scope]: { ...next, at: now } } });
}

function toggleIn(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id].slice(-MAX_IDS);
}

export function toggleFavorite(p: UiPrefsData, scope: string, gameId: string, now = Date.now()): UiPrefsData {
  return withScope(p, scope, (s) => ({ ...s, favorites: toggleIn(s.favorites, gameId) }), now);
}

/** Hiding a game also removes it from favourites (a hidden favourite would be invisible on the dashboard). */
export function toggleHidden(p: UiPrefsData, scope: string, gameId: string, now = Date.now()): UiPrefsData {
  return withScope(p, scope, (s) => {
    const hidden = toggleIn(s.hidden, gameId);
    const favorites = hidden.includes(gameId) ? s.favorites.filter((x) => x !== gameId) : s.favorites;
    return { ...s, hidden, favorites };
  }, now);
}

export function touchRecent(p: UiPrefsData, scope: string, gameId: string, now = Date.now()): UiPrefsData {
  return withScope(p, scope, (s) => {
    const recent = { ...s.recent, [gameId]: now };
    const keys = Object.keys(recent);
    if (keys.length > MAX_IDS) {
      for (const k of keys.sort((a, b) => recent[a] - recent[b]).slice(0, keys.length - MAX_IDS)) delete recent[k];
    }
    return { ...s, recent };
  }, now);
}

/**
 * 1.2.0 kept favourites and recent launches device-wide in offline-cache.json. They move once into the scope that is
 * active the first time 2.0 opens the hub (on an existing install that is the account the player is signed in with).
 * Other accounts start empty, so nothing of one account appears in another.
 */
export function importLegacy(p: UiPrefsData, scope: string, legacy: { favourites: string[]; recent: Record<string, number> }, now = Date.now()): UiPrefsData {
  if (p.legacyImported) return p;
  const next = withScope(p, scope, (s) => ({
    ...s,
    favorites: ids([...s.favorites, ...legacy.favourites]),
    recent: { ...legacy.recent, ...s.recent },
  }), now);
  return { ...next, legacyImported: true };
}
