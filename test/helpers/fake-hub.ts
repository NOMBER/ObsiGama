// A fake plugin (backend, offline store, prefs, API) to render the real HubView in jsdom and in the screenshot
// harness. Everything is in memory; no network. Data is invented for tests only and never leaves the process.
/* eslint-disable */
import type { AchievementDef, BackendStatus, CatalogGame, FriendRow, NoticeRow, Profile } from "../../src/backend";
import { emptyOfflineCache, type LocalProgress } from "../../src/offline";
import { PrefsStore } from "../../src/ui/prefs-store";
import { DEFAULT_SETTINGS, type SSettings } from "../../src/settings";
import { SessionEpoch } from "../../src/session-epoch";

export const SERVER = "https://example-test.supabase.co";

export interface Scenario {
  online?: boolean;
  configured?: boolean;
  user?: { id: string; username: string } | null;
  catalog?: CatalogGame[];
  /** profiles by lower-case username */
  profiles?: Record<string, Profile>;
  libraryIds?: string[];
  friends?: FriendRow[];
  notices?: NoticeRow[];
  /** plugin ids installed / enabled in the fake vault */
  installed?: string[];
  enabled?: string[];
  progress?: Record<string, LocalProgress>;
  linked?: string[];
  /** every server call rejects with this message */
  networkError?: string | null;
  settings?: Partial<SSettings>;
  /** ms delay for every server call */
  delayMs?: number;
  /** achievement lists and my unlocks per game id */
  achievements?: Record<string, AchievementDef[]>;
  myAchievements?: Record<string, { ach_id: string; unlocked_at: string }[]>;
  /** the server lists "levels" (draft migration v8); xp per user id */
  levels?: Record<string, number> | null;
  reviewsPublic?: boolean;
  leaderboards?: Record<string, { lb_id: string; name: string | null; sort: "asc" | "desc" }[]>;
  /** rows per "gameId:lbId" */
  boards?: Record<string, { rank: number; user_id: string; username: string; avatar_url: string | null; value: number; achieved_at: string }[]>;
}

export function game(id: string, name: string, extra: Partial<CatalogGame> = {}): CatalogGame {
  return { id, plugin_id: id + "-plugin", name, description: `${name}: a game for tests.`, repo_url: null, icon_url: null, launch_command: null, in_store: true, ...extra };
}

export function makeFakePlugin(sc: Scenario) {
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  const epoch = new SessionEpoch();
  let user = sc.user ?? null;
  const data: Record<string, unknown> = {};
  const delay = () => new Promise((r) => setTimeout(r, sc.delayMs ?? 0));
  const call = async <T>(name: string, v: () => T): Promise<T> => {
    calls.push(name);
    await delay();
    if (sc.networkError) throw new Error(sc.networkError);
    return v();
  };
  const status = (): BackendStatus => ({
    online: sc.online !== false, configured: sc.configured !== false, signedIn: !!user, userId: user?.id ?? null,
    username: user?.username ?? null, accountKey: user ? `srv1:${user.id}` : null, customServer: false, serverProblem: null, syncPaused: false,
  });
  const backend: any = {
    epoch,
    status,
    serverInfo: () => ({ url: SERVER, key: "sb_publishable_test", custom: false, problem: null }),
    onChange: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
    emit: () => { for (const cb of listeners) cb(); },
    catalog: () => call("catalog", () => sc.catalog ?? []),
    libraryIds: () => call("libraryIds", () => sc.libraryIds ?? []),
    profile: (name: string) => call("profile:" + name.toLowerCase(), () => sc.profiles?.[name.toLowerCase()] ?? null),
    friends: () => call("friends", () => sc.friends ?? []),
    notificationSummary: () => call("notificationSummary", () => ({ unread: (sc.notices ?? []).filter((n) => !n.read_at).length, items: sc.notices ?? [] })),
    markNotificationsRead: () => call("markRead", () => 0),
    gameReviewsPage: (id: string) => call("reviews:" + id, () => ({ game_id: id, up: 0, down: 0, total: 0, mine: null, reviews: [], next: null })),
    searchUsers: () => call("searchUsers", () => []),
    reviewsPublic: () => call("reviewsPublic", () => sc.reviewsPublic ?? false),
    gameLeaderboards: (id: string) => call("lbs:" + id, () => sc.leaderboards?.[id] ?? []),
    leaderboard: (id: string, lb: string) => call(`lb:${id}:${lb}`, () => sc.boards?.[`${id}:${lb}`] ?? []),
    supports: (f: string) => f === "levels" && !!sc.levels,
    gameAchievements: (id: string) => call("ach:" + id, () => sc.achievements?.[id] ?? []),
    myGameAchievements: (id: string) => call("myAch:" + id, () => sc.myAchievements?.[id] ?? []),
    levels: (ids: string[]) => sc.levels ? call("levels", () => ids.filter((i) => sc.levels![i] !== undefined).map((i) => ({ id: i, xp: sc.levels![i], level: 0 }))) : Promise.resolve(null),
    addToLibrary: (id: string) => call("addToLibrary:" + id, () => undefined),
    signOut: async () => { calls.push("signOut"); user = null; epoch.bump(); backend.emit(); },
    signIn: async () => { calls.push("signIn"); },
    signUp: async () => "confirm-email",
    /** test helper: switch the signed-in account */
    switchTo: (u: { id: string; username: string } | null) => { user = u; epoch.bump(); backend.emit(); },
  };
  const offline: any = {
    data: emptyOfflineCache(),
    load: async () => undefined,
    setCatalog: (server: string, games: CatalogGame[]) => { offline.data.catalog = { server, at: Date.now(), games }; },
    setLibrary: (key: string, ids: string[]) => { offline.data.accounts[key] = { at: Date.now(), libraryIds: ids }; },
    readProgress: async (pid: string) => {
      const g = (sc.catalog ?? []).find((x) => x.plugin_id === pid);
      return (g && sc.progress?.[g.id]) ?? null;
    },
    clearLegacy: () => { offline.data.favourites = []; offline.data.recent = {}; },
    flushPending: async () => undefined,
  };
  const host = { loadData: async () => data, dataFile: { merge: async (p: Record<string, unknown>) => { Object.assign(data, p); } } };
  const prefs = new PrefsStore(host);
  const settings: SSettings = { ...DEFAULT_SETTINGS, ...(sc.settings ?? {}) };
  const plugin: any = {
    settings, backend, offline, prefs, dataFile: host.dataFile,
    api: { isLinked: (id: string) => (sc.linked ?? []).includes(id) },
    openSettings: () => calls.push("openSettings"),
    setOnline: async (on: boolean) => { sc.online = on; backend.emit(); },
    confirmFallback: async () => undefined,
  };
  const app: any = {
    plugins: { manifests: Object.fromEntries((sc.installed ?? []).map((id) => [id, {}])), enabledPlugins: new Set(sc.enabled ?? []) },
    commands: { listCommands: () => [], executeCommandById: () => false },
  };
  return { plugin, app, backend, offline, prefs, calls, data, scenario: sc };
}
