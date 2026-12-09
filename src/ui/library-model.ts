// The library and dashboard as plain data: which games belong to the player's library on this device, their
// install status, favourites / hidden flags, and search, filters and sorting. Pure and unit-tested (500+ games).
import type { CatalogGame, Profile, ProfileGame } from "../backend";
import type { LocalProgress } from "../offline";
import type { CatalogFilter, CatalogSort, LibraryFilter, LibrarySort, ScopePrefs } from "./prefs";

export type InstallStatus = "installed" | "disabled" | "not-installed";

export interface LibraryItem {
  id: string;
  game: CatalogGame;
  /** false: known only from the account library (the catalog no longer lists it) */
  inCatalog: boolean;
  /** in the account's library on the server (or its cached copy) */
  owned: boolean;
  status: InstallStatus;
  /** installed in this vault: games are offline-first plugins, so they play without ObsiGama or a network */
  availableOffline: boolean;
  favorite: boolean;
  hidden: boolean;
  linked: boolean;
  lastPlayedAt: number | null;
  runs: number;
  playtimeMs: number;
  achievements: number;
  achievementsTotal: number;
  local: LocalProgress | null;
}

export interface LibraryInput {
  catalog: CatalogGame[];
  /** account library with server stats (get_profile), when online and signed in */
  profileGames?: ProfileGame[] | null;
  /** account library ids (live or cached); used when profileGames is not available */
  ownedIds?: string[] | null;
  state: (pluginId: string) => { installed: boolean; enabled: boolean };
  progress?: Record<string, LocalProgress | null>;
  prefs: ScopePrefs;
  linked?: (gameId: string) => boolean;
}

export function statusOf(st: { installed: boolean; enabled: boolean }): InstallStatus {
  return st.enabled ? "installed" : st.installed ? "disabled" : "not-installed";
}

function ts(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : null;
}

function placeholderGame(g: ProfileGame | { game_id: string; name?: string }): CatalogGame {
  return {
    id: g.game_id, plugin_id: "", name: g.name || g.game_id, description: null, repo_url: null,
    icon_url: "icon_url" in g ? g.icon_url : null, launch_command: null, in_store: false,
  };
}

/**
 * Library = games owned by the account ∪ games installed in this vault ∪ favourites.
 * Signed out (or offline without a cached library): installed games and the guest scope's favourites.
 */
export function buildLibrary(input: LibraryInput): LibraryItem[] {
  const byId = new Map(input.catalog.map((g) => [g.id, g]));
  const prof = new Map((input.profileGames ?? []).map((g) => [g.game_id, g]));
  const owned = new Set<string>([...prof.keys(), ...(input.ownedIds ?? [])]);
  const fav = new Set(input.prefs.favorites);
  const hidden = new Set(input.prefs.hidden);
  const ids = new Set<string>(owned);
  for (const g of input.catalog) {
    if (g.plugin_id && input.state(g.plugin_id).installed) ids.add(g.id);
    if (fav.has(g.id) || hidden.has(g.id)) ids.add(g.id);
  }
  const out: LibraryItem[] = [];
  for (const id of ids) {
    const cat = byId.get(id);
    const pg = prof.get(id);
    if (!cat && !pg && !owned.has(id)) continue;
    const game = cat ?? placeholderGame(pg ?? { game_id: id });
    const st = game.plugin_id ? input.state(game.plugin_id) : { installed: false, enabled: false };
    const local = input.progress?.[id] ?? null;
    const lastServer = ts(pg?.last_played_at);
    const lastLocal = input.prefs.recent[id] ?? null;
    out.push({
      id,
      game,
      inCatalog: !!cat,
      owned: owned.has(id),
      status: statusOf(st),
      availableOffline: st.installed,
      favorite: fav.has(id),
      hidden: hidden.has(id),
      linked: input.linked?.(id) ?? false,
      lastPlayedAt: Math.max(lastServer ?? 0, lastLocal ?? 0) || null,
      runs: pg?.runs ?? 0,
      playtimeMs: pg?.playtime_ms ?? 0,
      achievements: pg?.achievements ?? local?.achievements ?? 0,
      achievementsTotal: pg?.achievements_total ?? 0,
      local,
    });
  }
  return out;
}

export interface LibraryQuery {
  search: string;
  sort: LibrarySort;
  filter: LibraryFilter;
}

/** Case- and accent-insensitive "contains" on name, id and description. */
export function matches(g: CatalogGame, q: string): boolean {
  const n = norm(q);
  if (!n) return true;
  return norm(g.name).includes(n) || norm(g.id).includes(n) || norm(g.description ?? "").includes(n);
}

export function norm(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

const STATUS_RANK: Record<InstallStatus, number> = { installed: 0, disabled: 1, "not-installed": 2 };

function byName(a: LibraryItem, b: LibraryItem): number {
  return a.game.name.localeCompare(b.game.name) || a.id.localeCompare(b.id);
}

export function sortLibrary(items: LibraryItem[], sort: LibrarySort): LibraryItem[] {
  const list = [...items];
  const cmp: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
    recent: (a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) || STATUS_RANK[a.status] - STATUS_RANK[b.status] || byName(a, b),
    name: byName,
    playtime: (a, b) => b.playtimeMs - a.playtimeMs || byName(a, b),
    achievements: (a, b) => ratio(b) - ratio(a) || b.achievements - a.achievements || byName(a, b),
    status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || byName(a, b),
  };
  return list.sort((a, b) => Number(b.favorite) - Number(a.favorite) || cmp[sort](a, b));
}

function ratio(i: LibraryItem): number {
  return i.achievementsTotal ? i.achievements / i.achievementsTotal : 0;
}

/** Hidden games appear only under the "Hidden" filter. */
export function queryLibrary(items: LibraryItem[], q: LibraryQuery): LibraryItem[] {
  const f = items.filter((i) => {
    if (q.filter === "hidden") return i.hidden;
    if (i.hidden) return false;
    if (q.filter === "installed") return i.status !== "not-installed";
    if (q.filter === "not-installed") return i.status === "not-installed";
    if (q.filter === "favorites") return i.favorite;
    return true;
  }).filter((i) => matches(i.game, q.search));
  return sortLibrary(f, q.sort);
}

export function libraryCounts(items: LibraryItem[]): Record<LibraryFilter, number> {
  const visible = items.filter((i) => !i.hidden);
  return {
    all: visible.length,
    installed: visible.filter((i) => i.status !== "not-installed").length,
    "not-installed": visible.filter((i) => i.status === "not-installed").length,
    favorites: visible.filter((i) => i.favorite).length,
    hidden: items.length - visible.length,
  };
}

// ---------- dashboard ----------

export interface DashboardModel {
  installed: LibraryItem[];
  recent: LibraryItem[];
  favorites: LibraryItem[];
  overview: { games: number; installed: number; playtimeMs: number; runs: number; achievements: number; achievementsTotal: number; pendingSync: number };
  achievements: NonNullable<Profile["recent_achievements"]>;
  activity: NonNullable<Profile["activity"]>;
  /** nothing at all yet: no game installed, owned or played */
  empty: boolean;
}

export function dashboardModel(items: LibraryItem[], profile: Profile | null, limits = { quick: 8, recent: 6, favorites: 8 }): DashboardModel {
  const visible = items.filter((i) => !i.hidden);
  const installed = sortLibrary(visible.filter((i) => i.status !== "not-installed"), "recent").slice(0, limits.quick);
  const recent = visible.filter((i) => i.lastPlayedAt).sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)).slice(0, limits.recent);
  const favorites = sortLibrary(visible.filter((i) => i.favorite), "name").slice(0, limits.favorites);
  const sum = (f: (i: LibraryItem) => number) => visible.reduce((n, i) => n + f(i), 0);
  return {
    installed, recent, favorites,
    overview: {
      games: visible.length,
      installed: visible.filter((i) => i.status !== "not-installed").length,
      playtimeMs: sum((i) => i.playtimeMs),
      runs: profile?.counts?.runs ?? sum((i) => i.runs),
      achievements: profile?.counts?.achievements ?? sum((i) => i.achievements),
      achievementsTotal: sum((i) => i.achievementsTotal),
      pendingSync: sum((i) => i.local?.pending ?? 0),
    },
    achievements: (profile?.recent_achievements ?? []).slice(0, 6),
    activity: (profile?.activity ?? []).slice(0, 8),
    empty: visible.length === 0,
  };
}

// ---------- catalog ----------

export interface CatalogEntry {
  game: CatalogGame;
  status: InstallStatus;
  owned: boolean;
}

export function queryCatalog(
  games: CatalogGame[], q: { search: string; sort: CatalogSort; filter: CatalogFilter },
  state: (pluginId: string) => { installed: boolean; enabled: boolean }, owned: Set<string>,
  extra: { linked?: (gameId: string) => boolean; recent?: Record<string, number> } = {},
): CatalogEntry[] {
  const recent = extra.recent ?? {};
  const entries = games.map((g, i) => ({ game: g, status: statusOf(state(g.plugin_id)), owned: owned.has(g.id), i }));
  const f = entries.filter((e) => {
    if (q.filter === "installed") return e.status !== "not-installed";
    if (q.filter === "not-installed") return e.status === "not-installed";
    if (q.filter === "in-library") return e.owned;
    // "categories" come only from real metadata: a source repository, or the game being connected in this vault
    if (q.filter === "open-source") return !!e.game.repo_url;
    if (q.filter === "connected") return e.status !== "not-installed" && !!extra.linked?.(e.game.id);
    return true;
  }).filter((e) => matches(e.game, q.search));
  const sorted = f.sort((a, b) => {
    if (q.sort === "name") return a.game.name.localeCompare(b.game.name) || a.game.id.localeCompare(b.game.id);
    if (q.sort === "installed") return STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.i - b.i;
    if (q.sort === "recent") return (recent[b.game.id] ?? 0) - (recent[a.game.id] ?? 0) || a.i - b.i;
    return a.i - b.i; // server order ("featured")
  });
  return sorted.map(({ game, status, owned: o }) => ({ game, status, owned: o }));
}
