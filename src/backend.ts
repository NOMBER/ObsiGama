// Everything that talks to Supabase. Created lazily; torn down when OBSIGAMA is switched offline.
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { Plugin } from "obsidian";
import { makeFetch, OfflineError } from "./net";
import { PLATFORM_NAME } from "./brand";
import { accountKey, isSecretKey, issuerUrl, serverOf, sessionKeyFor, syncPaused, type ResolvedServer } from "./server";
import { AccountChangedError, SessionEpoch } from "./session-epoch";
import { freshCaps, isMissingFunction, routeIngest, type ServerCaps } from "./ingest-route";
import type { PluginDataFile } from "./plugin-data";
import type { SSettings } from "./settings";
import { AVATAR_WEBP, toWebp } from "./image/webp";

export interface BackendStatus {
  online: boolean;
  configured: boolean;
  signedIn: boolean;
  userId: string | null;
  username: string | null;
  /** server + user (see PlatformStatus.accountKey); null when signed out */
  accountKey: string | null;
  /** true when the player's own server is used */
  customServer: boolean;
  /** why the custom server fields were ignored (the built-in server is used meanwhile) */
  serverProblem: string | null;
  /** serverProblem is set and the player has not confirmed syncing game progress to the built-in server */
  syncPaused: boolean;
}

export interface CatalogGame {
  id: string;
  plugin_id: string;
  name: string;
  description: string | null;
  repo_url: string | null;
  icon_url: string | null;
  launch_command: string | null;
  in_store: boolean;
  /** when the game was added to the catalog (games.created_at, since migration 1); null in the bundled list */
  created_at?: string | null;
  /** slots for a later server column (not selected today; the page shows them only when present and trusted) */
  cover_url?: string | null;
  screenshots?: string[] | null;
}

export interface NoticeRow {
  id: number;
  kind: "friend_request" | "friend_accepted" | "badge";
  actor_id: string | null;
  actor_username: string | null;
  actor_avatar_url: string | null;
  badge_id: string | null;
  badge_name: string | null;
  created_at: string;
  read_at: string | null;
}

export interface ReviewRow {
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  recommend: boolean;
  body: string | null;
  created_at: string;
  updated_at: string;
}

export interface GameReviews {
  game_id: string;
  up: number;
  down: number;
  total: number;
  mine: { recommend: boolean; body: string | null; created_at: string; updated_at: string } | null;
  reviews: ReviewRow[];
}

export interface ReviewCursor { before: string; before_user: string }

export interface FriendRow {
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  status: "pending" | "accepted";
  direction: "mutual" | "incoming" | "outgoing";
  since: string;
  last_seen_at: string | null;
}

export interface UserCard {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface ProfileGame {
  game_id: string;
  name: string;
  icon_url: string | null;
  runs: number;
  playtime_ms: number;
  last_played_at: string | null;
  achievements: number;
  achievements_total: number;
  stats: Record<string, number | string> | null;
  best: Record<string, number> | null;
}

export interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  bio?: string | null;
  avatar_url: string | null;
  created_at: string;
  privacy: "public" | "friends";
  relation: "self" | "friend" | "request_sent" | "request_received" | "none";
  restricted: boolean;
  last_seen_at?: string | null;
  counts?: { runs: number; games: number; achievements: number; friends: number };
  badges?: { id: string; name: string; description: string | null; icon_url: string | null; awarded_at: string }[];
  games?: ProfileGame[];
  recent_achievements?: { game_id: string; ach_id: string; name: string; icon: string | null; unlocked_at: string }[];
  friends?: { id: string; username: string; avatar_url: string | null }[];
  activity?: { kind: string; game_id: string | null; ref: string | null; payload: Record<string, unknown>; created_at: string; friend: string | null }[];
}

export interface ReviewItem {
  user_id: string;
  game_id: string;
  recommend: boolean;
  body: string | null;
  created_at: string;
  updated_at: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}
export interface ReviewKey { at: string; user?: string; game?: string }
export interface ReviewListQuery { gameId?: string; authorId?: string; userIds?: string[]; gameIds?: string[]; before?: ReviewKey | null; limit?: number }
export interface NewsInput {
  id?: number | null; gameId: string; kind: "update" | "patch_notes" | "announcement"; title: string; summary: string; body: string;
  version?: string | null; sourceUrl: string; sourceKind: "owner" | "developer" | "github_release"; publishedAt?: string | null;
}
interface RawReview {
  user_id: string; game_id: string; rating: number; body: string | null; created_at: string; updated_at: string;
  profiles: { username: string; display_name: string | null; avatar_url: string | null } | { username: string; display_name: string | null; avatar_url: string | null }[] | null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GAME_ID = /^[a-z0-9][a-z0-9-]{2,39}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/;
function fromRawReview(r: RawReview): ReviewItem {
  const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
  return {
    user_id: r.user_id, game_id: r.game_id, recommend: r.rating === 5, body: r.body, created_at: r.created_at, updated_at: r.updated_at,
    username: p?.username ?? "?", display_name: p?.display_name ?? null, avatar_url: p?.avatar_url ?? null,
  };
}

export interface LeaderboardDef { lb_id: string; name: string | null; sort: "asc" | "desc" }
export interface LeaderboardRow { rank: number; user_id: string; username: string; avatar_url: string | null; value: number; achieved_at: string }

export interface AchievementDef {
  ach_id: string;
  name: string;
  description: string | null;
  icon: string | null;
  hidden: boolean;
  sort_order: number;
}

const LEGACY_SESSION_KEY = "obsigama-auth";

export class Backend {
  private client: SupabaseClient | null = null;
  private clientKey = "";
  private server: ResolvedServer | null = null;
  /** bumped by every reconfigure/teardown; an older reconfigure that finishes late must not install its client */
  private generation = 0;
  private caps: ServerCaps = freshCaps();
  /** what server_info() reported for the current client (null: not asked yet, old server or offline) */
  private info: { schema: number; features: string[] } | null = null;
  /** changes with the client (server) and with the signed-in user; reads are checked against it after every await */
  readonly epoch = new SessionEpoch();
  private session: Session | null = null;
  private username: string | null = null;
  private listeners = new Set<() => void>();
  private unsubAuth: (() => void) | null = null;
  /** where supabase-js keeps this server's session in the plugin data file */
  private storageKey = "";

  constructor(private plugin: Plugin, private settings: () => SSettings, private data: PluginDataFile) {}

  /** (Re)creates or drops the client according to the settings. Safe to call concurrently: the newest call wins. */
  async reconfigure(): Promise<void> {
    const s = this.settings();
    const srv = serverOf(s);
    const key = `${s.online}|${srv.url}|${srv.key}`;
    if (key === this.clientKey && (this.client || !s.online)) return;
    this.teardown();
    const gen = this.generation;
    this.clientKey = key;
    this.server = srv;
    if (srv.problem) console.warn(`[${PLATFORM_NAME}] ${srv.problem}`);
    if (s.online && this.configured()) {
      const storageKey = sessionKeyFor(srv.url);
      this.storageKey = storageKey;
      await this.migrateSessions();
      if (gen !== this.generation) return;
      const storage = {
        getItem: (k: string) => this.data.getAuth(k),
        setItem: (k: string, v: string) => this.data.setAuth(k, v),
        removeItem: (k: string) => this.data.removeAuth(k),
      };
      const client = createClient(srv.url, srv.key, {
        auth: { storage, storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
        global: { fetch: makeFetch(() => this.settings().online) },
      });
      this.client = client;
      const { data } = client.auth.onAuthStateChange((_ev, session) => {
        if (gen !== this.generation) return;
        const changed = session?.user.id !== this.session?.user.id;
        this.session = session;
        if (changed) {
          this.epoch.bump();
          this.username = null;
          if (session) { void this.loadUsername(); void this.probeServer(); }
        }
        this.emit();
      });
      this.unsubAuth = () => data.subscription.unsubscribe();
      try {
        const { data: sd } = await client.auth.getSession();
        if (gen !== this.generation) return;
        if (sd.session?.user.id !== this.session?.user.id) this.epoch.bump();
        this.session = sd.session;
        if (this.session) { await this.loadUsername(); void this.probeServer(); }
        else if (this.settings().online) void this.probeServer(); // guests too: the feed and levels depend on server features
      } catch (e) {
        console.warn(`[${PLATFORM_NAME}] session restore failed`, e);
      }
    }
    if (gen === this.generation) this.emit();
  }

  teardown(): void {
    this.generation++;
    this.epoch.bump();
    this.unsubAuth?.();
    this.unsubAuth = null;
    if (this.client) {
      const c = this.client;
      try { void c.auth.stopAutoRefresh().catch(() => undefined); } catch { /* ignore */ }
    }
    this.client = null;
    this.clientKey = "";
    this.session = null;
    this.username = null;
    this.caps = freshCaps();
    this.info = null;
  }

  /**
   * Sessions are kept per server (1.2.0). Moves older sessions where they belong, once:
   * - 1.0.2 kept the session in app localStorage;
   * - 1.1 kept every server's session under "obsigama-auth". It stays there for the built-in server;
   *   a session issued by another server is moved to that server's own key.
   */
  private async migrateSessions(): Promise<void> {
    try {
      if (!(await this.data.getAuth(LEGACY_SESSION_KEY))) {
        const raw: unknown = this.plugin.app.loadLocalStorage(LEGACY_SESSION_KEY);
        const value = raw == null ? "" : typeof raw === "string" ? raw : JSON.stringify(raw);
        if (value && value !== "null") {
          await this.data.setAuth(LEGACY_SESSION_KEY, value);
          this.plugin.app.saveLocalStorage(LEGACY_SESSION_KEY, null);
        }
      }
      const legacy = await this.data.getAuth(LEGACY_SESSION_KEY);
      if (!legacy) return;
      const issuer = issuerUrl(legacy);
      if (!issuer) return;
      const target = sessionKeyFor(issuer);
      if (target === LEGACY_SESSION_KEY) return; // a session of the built-in server: already in place
      if (!(await this.data.getAuth(target))) await this.data.setAuth(target, legacy);
      await this.data.removeAuth(LEGACY_SESSION_KEY);
    } catch (e) {
      console.warn(`[${PLATFORM_NAME}] could not migrate the saved session`, e);
    }
  }

  /** Learns what the server supports (cheap, one anonymous RPC). An old server just lacks it. */
  private async probeServer(): Promise<void> {
    const client = this.client, gen = this.generation;
    if (!client || (this.caps.v2 !== null && this.info !== null)) return;
    try {
      const res: { data: unknown; error: unknown } = await client.rpc("server_info");
      const { data, error } = res;
      if (gen !== this.generation || error) return;
      const schema = Number((data as { schema?: unknown } | null)?.schema ?? 0);
      const feats = (data as { features?: unknown } | null)?.features;
      this.info = { schema, features: Array.isArray(feats) ? feats.filter((f): f is string => typeof f === "string") : [] };
      if (schema >= 7 && this.caps.v2 === null) { this.caps.v2 = true; this.emit(); }
      else if (this.info.features.length) this.emit();
    } catch { /* offline or old server: decided on the first sync */ }
  }

  /** A feature the server listed in server_info() (e.g. "levels" from the draft migration v8). Unknown = false. */
  supports(feature: string): boolean {
    return !!this.info?.features.includes(feature);
  }

  /** ingest_batch_v2 is known to work on this server (PlatformAPI then offers batched events to games). */
  supportsBatchedEvents(): boolean {
    return this.caps.v2 === true;
  }

  /** The server in use and why custom fields were ignored, for settings and the hub. */
  serverInfo(): ResolvedServer {
    return this.server ?? serverOf(this.settings());
  }

  /** Always true with the built-in server; the check stays as a last line of defence against a secret key. */
  configured(): boolean {
    const { url, key } = serverOf(this.settings());
    return /^https?:\/\/.+/.test(url) && key.length > 20 && !isSecretKey(key);
  }

  status(): BackendStatus {
    const srv = this.serverInfo();
    const userId = this.client ? this.session?.user.id ?? null : null;
    return {
      online: this.settings().online,
      configured: this.configured(),
      signedIn: !!this.client && !!this.session,
      userId,
      username: this.username,
      accountKey: userId ? accountKey(srv.url, userId) : null,
      customServer: srv.custom,
      serverProblem: srv.problem,
      syncPaused: syncPaused(this.settings()),
    };
  }

  /** Settings that status() reads changed without a reconnect (e.g. the fallback confirmation). */
  changed(): void { this.emit(); }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) { try { cb(); } catch (e) { console.error(e); } }
  }

  /** The client, or an error explaining why there is none. */
  sb(): SupabaseClient {
    if (!this.settings().online) throw new OfflineError();
    if (!this.client) {
      const p = this.serverInfo().problem;
      throw new Error(p ?? `${PLATFORM_NAME} is still connecting to the server. Try again in a moment.`);
    }
    return this.client;
  }

  private async loadUsername(): Promise<void> {
    const uid = this.session?.user.id;
    if (!uid || !this.client) return;
    const at = this.epoch.current;
    const { data } = await this.client.from("profiles").select("username").eq("id", uid).maybeSingle();
    if (at !== this.epoch.current || this.session?.user.id !== uid) return; // another account by now
    this.username = (data as { username?: string } | null)?.username ?? null;
    this.emit();
  }

  // ---------- auth ----------
  async signUp(email: string, password: string, username: string): Promise<"signed-in" | "confirm-email"> {
    const sb = this.sb(); // offline / not connected: fail before touching the current session
    // Decision: creating an account never leaves another account signed in behind it. The signed-in account is signed
    // out first (the same signOut() as the menu uses), so the hub cannot keep showing A while B is being created, and
    // a sign-up that needs email confirmation leaves a plainly signed-out hub. The hub's form is only reachable when
    // signed out; this keeps the rule for any other caller.
    if (this.session) await this.signOut();
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username } } });
    if (error) throw error;
    if (data.session) return "signed-in"; // supabase-js saved the new session and announced it: the hub switches to it
    // with confirmations on, an address that is already registered comes back as a user without identities
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error("This email is already registered. Sign in instead.");
    }
    return "confirm-email";
  }
  async signIn(email: string, password: string): Promise<void> {
    const { error } = await this.sb().auth.signInWithPassword({ email, password });
    if (error) throw error;
  }
  async sendCode(email: string): Promise<void> {
    const { error } = await this.sb().auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) throw error;
  }
  async verifyCode(email: string, code: string): Promise<void> {
    const { error } = await this.sb().auth.verifyOtp({ email, token: code.trim(), type: "email" });
    if (error) throw error;
  }
  /** Called with the account key right before an explicit sign-out (the hub drops that account's offline cache). */
  beforeSignOut: ((accountKey: string) => Promise<void>) | null = null;

  async signOut(): Promise<void> {
    const key = this.status().accountKey;
    if (key && this.beforeSignOut) { try { await this.beforeSignOut(key); } catch (e) { console.warn(e); } }
    this.epoch.bump(); // answers still in flight belong to the account that is signing out
    const c = this.client;
    let clean = !c;
    if (c) {
      try {
        // "local": this device only, and the saved session is removed before the network is asked. The default
        // ("global") stops at a network error and leaves the session saved: a restart would sign the account back in.
        const { error } = await c.auth.signOut({ scope: "local" });
        if (error) console.warn(`[${PLATFORM_NAME}] sign-out`, error);
        clean = !error;
      } catch (e) {
        console.warn(`[${PLATFORM_NAME}] sign-out`, e);
      }
    }
    // whatever supabase-js said, this device must not stay signed in, now or after a restart
    if (this.storageKey) {
      try { await this.data.removeAuth(this.storageKey); } catch (e) { console.warn(`[${PLATFORM_NAME}] could not clear the saved session`, e); }
    }
    this.session = null;
    this.username = null;
    this.epoch.bump();
    this.emit();
    if (!clean) { this.clientKey = ""; await this.reconfigure(); } // a fresh client that reads the (now empty) saved session
  }

  /** A read: its answer is dropped (StaleSessionError) if the account or server changed while it was running. */
  private rpcRead<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    return this.epoch.guard(this.rpc<T>(fn, args));
  }

  /** Typed wrapper: supabase-js without generated types returns `any` data. */
  private async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    const res: { data: unknown; error: unknown } = await this.sb().rpc(fn, args);
    if (res.error) throw toError(res.error);
    return res.data as T;
  }

  // ---------- reads ----------
  async catalog(): Promise<CatalogGame[]> {
    const { data, error } = await this.epoch.guard(this.sb().from("games")
      .select("id, plugin_id, name, description, repo_url, icon_url, launch_command, in_store, created_at").eq("status", "listed").order("sort_order").order("name"));
    if (error) throw error;
    const rows = (data ?? []) as CatalogGame[];
    return rows.map((g) => ({
      ...g,
      launch_command: g.launch_command ?? null,
      in_store: !!g.in_store,
      created_at: typeof g.created_at === "string" ? g.created_at : null,
    }));
  }
  async profile(username: string): Promise<Profile | null> {
    return (await this.rpcRead<Profile | null>("get_profile", { p_username: username })) ?? null;
  }
  async searchUsers(q: string): Promise<UserCard[]> {
    return (await this.rpcRead<UserCard[] | null>("search_users", { p_query: q, p_limit: 20 })) ?? [];
  }
  /** Up to `limit` friends and requests (my_friends_page, migration 7; older servers: the whole my_friends list). */
  async friends(limit = 200, offset = 0): Promise<FriendRow[]> {
    try {
      return (await this.rpcRead<FriendRow[] | null>("my_friends_page", { p_limit: limit, p_offset: offset })) ?? [];
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
      const all = (await this.rpcRead<FriendRow[] | null>("my_friends")) ?? [];
      return all.slice(offset, offset + limit);
    }
  }

  /** Ids of the games in my library: a tiny select instead of the whole profile. */
  async libraryIds(): Promise<string[]> {
    const uid = this.requireUser();
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("user_library").select("game_id").eq("user_id", uid).limit(1000));
    if (res.error) throw toError(res.error);
    return ((res.data ?? []) as { game_id: string }[]).map((r) => r.game_id);
  }

  /** A game's achievement list (public table, read only). */
  async gameAchievements(gameId: string): Promise<AchievementDef[]> {
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("achievements")
      .select("ach_id, name, description, icon, hidden, sort_order").eq("game_id", gameId).order("sort_order").limit(500));
    if (res.error) throw toError(res.error);
    return (res.data ?? []) as AchievementDef[];
  }

  /**
   * Achievement definitions of several games in one request (public table, like gameAchievements). Used to show the
   * description and game of achievements in a profile without one request per achievement.
   */
  async achievementDefsFor(gameIds: string[]): Promise<(AchievementDef & { game_id: string })[]> {
    const ids = [...new Set(gameIds)].filter((id) => GAME_ID.test(id)).slice(0, 50);
    if (!ids.length) return [];
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("achievements")
      .select("game_id, ach_id, name, description, icon, hidden, sort_order").in("game_id", ids).limit(5000));
    if (res.error) throw toError(res.error);
    return (res.data ?? []) as (AchievementDef & { game_id: string })[];
  }

  /**
   * All unlocked achievements of one player that the viewer may see (RLS "achievements visible" = can_view), newest
   * first, at most 2000. get_profile (v7) returns only the newest 12; this is the full list for "Show all".
   */
  async userAchievements(userId: string): Promise<{ game_id: string; ach_id: string; unlocked_at: string }[]> {
    if (!UUID.test(userId)) return [];
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("user_achievements")
      .select("game_id, ach_id, unlocked_at").eq("user_id", userId).order("unlocked_at", { ascending: false }).limit(2000));
    if (res.error) throw toError(res.error);
    return (res.data ?? []) as { game_id: string; ach_id: string; unlocked_at: string }[];
  }

  /** Human-readable stat names from the games' manifests (stat_defs.name, public), for up to 50 games. */
  async statNames(gameIds: string[]): Promise<{ game_id: string; stat_id: string; name: string }[]> {
    const ids = [...new Set(gameIds)].filter((id) => GAME_ID.test(id)).slice(0, 50);
    if (!ids.length) return [];
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("stat_defs")
      .select("game_id, stat_id, name").in("game_id", ids).not("name", "is", null).limit(2000));
    if (res.error) throw toError(res.error);
    return ((res.data ?? []) as { game_id: unknown; stat_id: unknown; name: unknown }[])
      .filter((r) => typeof r.game_id === "string" && typeof r.stat_id === "string" && typeof r.name === "string" && r.name.trim())
      .map((r) => ({ game_id: r.game_id as string, stat_id: r.stat_id as string, name: (r.name as string).trim().slice(0, 80) }));
  }

  /** My unlocked achievements in one game (RLS: only rows the viewer may see). */
  async myGameAchievements(gameId: string): Promise<{ ach_id: string; unlocked_at: string }[]> {
    const uid = this.requireUser();
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("user_achievements")
      .select("ach_id, unlocked_at").eq("user_id", uid).eq("game_id", gameId).limit(500));
    if (res.error) throw toError(res.error);
    return (res.data ?? []) as { ach_id: string; unlocked_at: string }[];
  }

  /** Active leaderboards of a game (public table). */
  async gameLeaderboards(gameId: string): Promise<LeaderboardDef[]> {
    const res: { data: unknown; error: unknown } = await this.epoch.guard(this.sb().from("leaderboards")
      .select("lb_id, name, sort").eq("game_id", gameId).eq("retired", false).order("lb_id").limit(50));
    if (res.error) throw toError(res.error);
    return (res.data ?? []) as LeaderboardDef[];
  }

  /** All-time top of one leaderboard (existing get_leaderboard: privacy by can_view, flagged scores left out). */
  async leaderboard(gameId: string, lbId: string, limit = 100): Promise<LeaderboardRow[]> {
    return (await this.rpcRead<LeaderboardRow[] | null>("get_leaderboard", { p_game_id: gameId, p_lb_id: lbId, p_limit: limit })) ?? [];
  }

  /**
   * Visible reviews, newest first (v7: direct read of `reviews`; RLS "reviews visible" = can_view_reviews, the same
   * rule as the review RPCs, so nothing hidden can come back). Keyset paging by (updated_at, user_id, game_id).
   */
  async reviewsList(q: ReviewListQuery): Promise<ReviewItem[]> {
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50);
    let b = this.sb().from("reviews")
      .select("user_id, game_id, rating, body, created_at, updated_at, profiles(username, display_name, avatar_url)");
    if (q.gameId) { if (!GAME_ID.test(q.gameId)) return []; b = b.eq("game_id", q.gameId); }
    if (q.authorId) { if (!UUID.test(q.authorId)) return []; b = b.eq("user_id", q.authorId); }
    if (q.userIds) { const ids = q.userIds.filter((x) => UUID.test(x)).slice(0, 200); if (!ids.length) return []; b = b.in("user_id", ids); }
    if (q.gameIds) { const ids = q.gameIds.filter((x) => GAME_ID.test(x)).slice(0, 500); if (!ids.length) return []; b = b.in("game_id", ids); }
    const c = q.before;
    if (c) {
      if (!ISO.test(c.at)) return [];
      const at = `"${c.at}"`;
      if (c.user && c.game && UUID.test(c.user) && GAME_ID.test(c.game)) {
        b = b.or(`updated_at.lt.${at},and(updated_at.eq.${at},user_id.lt.${c.user}),and(updated_at.eq.${at},user_id.eq.${c.user},game_id.lt.${c.game})`);
      } else b = b.lt("updated_at", c.at);
    }
    const res: { data: unknown; error: unknown } = await this.epoch.guard(b
      .order("updated_at", { ascending: false }).order("user_id", { ascending: false }).order("game_id", { ascending: false }).limit(limit));
    if (res.error) throw toError(res.error);
    return ((res.data ?? []) as RawReview[]).map(fromRawReview);
  }

  /** Unified feed (draft migration v9). Never called unless server_info() lists "news". */
  async feed(q: { types: string[]; friends: boolean; library: boolean; limit: number; before: { at: string; key: string } | null }): Promise<unknown> {
    if (!this.supports("news")) return null;
    return this.rpcRead<unknown>("get_feed", {
      p_types: q.types, p_friends: q.friends, p_library: q.library, p_limit: q.limit,
      p_before_at: q.before?.at ?? null, p_before_key: q.before?.key ?? null,
    });
  }

  /** One game's official news (draft v9) with can_publish for the caller. */
  async gameNews(gameId: string, before: { at: string; id: number } | null, limit = 20): Promise<unknown> {
    if (!this.supports("news")) return null;
    return this.rpcRead<unknown>("get_game_news", { p_game_id: gameId, p_limit: limit, p_before_at: before?.at ?? null, p_before_id: before?.id ?? null });
  }

  /** Owner / authorized developer only (checked on the server). Returns the news id. */
  async saveNews(n: NewsInput): Promise<number> {
    return this.rpc<number>("upsert_game_news", {
      p_id: n.id ?? null, p_game_id: n.gameId, p_kind: n.kind, p_title: n.title, p_summary: n.summary, p_body: n.body,
      p_version: n.version || null, p_source_url: n.sourceUrl, p_source_kind: n.sourceKind, p_published_at: n.publishedAt ?? null,
    });
  }
  async retractNews(id: number): Promise<void> {
    await this.rpc("retract_game_news", { p_id: id });
  }

  /**
   * Levels of up to 50 players (draft migration v8). Returns null without any request when the server does not list
   * the "levels" feature, so production (schema 7) never gets a call for a function it does not have.
   */
  async levels(ids: string[]): Promise<unknown> {
    if (!this.supports("levels") || !ids.length) return null;
    return this.rpcRead<unknown>("get_levels", { p_ids: [...new Set(ids)].slice(0, 50) });
  }

  // ---------- writes ----------
  async sendFriendRequest(username: string): Promise<string> {
    return this.rpc<string>("send_friend_request", { p_username: username });
  }
  async respondFriend(userId: string, accept: boolean): Promise<void> {
    const { error } = await this.sb().rpc("respond_friend_request", { p_user: userId, p_accept: accept });
    if (error) throw error;
  }
  async removeFriend(userId: string): Promise<void> {
    const { error } = await this.sb().rpc("remove_friend", { p_user: userId });
    if (error) throw error;
  }
  async addToLibrary(gameId: string): Promise<void> {
    const uid = this.requireUser();
    const { error } = await this.sb().from("user_library").insert({ user_id: uid, game_id: gameId });
    if (error && error.code !== "23505") throw error; // already in library
  }
  /**
   * The own "show my reviews to everyone" switch (migration 7). Only matters for "friends only" profiles.
   * null: the server does not have it yet (older schema) — the switch is hidden.
   */
  async reviewsPublic(): Promise<boolean | null> {
    const uid = this.requireUser();
    const res: { data: unknown; error: { code?: string } | null } =
      await this.epoch.guard(this.sb().from("profiles").select("reviews_public").eq("id", uid).maybeSingle());
    if (res.error) {
      if (res.error.code === "42703" || res.error.code === "PGRST204" || res.error.code === "42501") return null;
      throw toError(res.error);
    }
    const v = (res.data as { reviews_public?: unknown } | null)?.reviews_public;
    return typeof v === "boolean" ? v : null;
  }

  async updateProfile(p: {
    username?: string; display_name?: string | null; bio?: string | null; privacy?: "public" | "friends"; reviews_public?: boolean;
  }): Promise<void> {
    const uid = this.requireUser();
    const { error } = await this.sb().from("profiles").update(p).eq("id", uid);
    if (error) {
      if (error.code === "23505") throw new Error("This nickname is taken.");
      if (error.code === "23514") throw new Error("Check the fields: nickname 3–20 letters, digits or _, bio up to 300 characters.");
      throw error;
    }
    if (p.username) { this.username = p.username; this.emit(); }
  }

  /** Converts any image to a small WebP (256 px, < 50 KB) and makes it the avatar. */
  async uploadAvatar(file: Blob): Promise<string> {
    const uid = this.requireUser();
    const webp = await toWebp(file, AVATAR_WEBP);
    const sb = this.sb();
    const path = `${uid}/avatar.webp`;
    const { error } = await sb.storage.from("avatars").upload(path, webp.blob, { upsert: true, contentType: "image/webp", cacheControl: "31536000" });
    if (error) throw error;
    const url = `${sb.storage.from("avatars").getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
    const { error: e2 } = await sb.from("profiles").update({ avatar_url: url }).eq("id", uid);
    if (e2) throw e2;
    return url;
  }

  /** Unread count and the newest notifications in one request (migration 7); two requests on older servers. */
  async notificationSummary(limit = 20, before?: number): Promise<{ unread: number; items: NoticeRow[] }> {
    try {
      const r = await this.rpcRead<{ unread?: number; items?: NoticeRow[] } | null>("my_notifications_summary", { p_limit: limit, p_before: before ?? null });
      return { unread: Number(r?.unread ?? 0), items: r?.items ?? [] };
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
      const [items, unread] = await Promise.all([this.notifications(limit), this.unreadNotificationCount()]);
      return { unread, items };
    }
  }

  async notifications(limit = 40): Promise<NoticeRow[]> {
    return (await this.rpcRead<NoticeRow[] | null>("my_notifications", { p_limit: limit })) ?? [];
  }
  async unreadNotificationCount(): Promise<number> {
    return (await this.rpcRead<number | null>("unread_notification_count")) ?? 0;
  }
  async markNotificationsRead(ids?: number[]): Promise<number> {
    return (await this.rpc<number | null>("mark_notifications_read", { p_ids: ids ?? null })) ?? 0;
  }

  /**
   * One page of reviews (newest first). `next` is the cursor for the following page, or null at the end.
   * Older servers (no get_game_reviews_page) return their first 50 reviews and no cursor.
   */
  async gameReviewsPage(gameId: string, cursor?: ReviewCursor | null, limit = 20): Promise<GameReviews & { next: ReviewCursor | null }> {
    try {
      const r = await this.rpcRead<(GameReviews & { next?: ReviewCursor | null }) | null>("get_game_reviews_page", {
        p_game_id: gameId, p_limit: limit, p_before: cursor?.before ?? null, p_before_user: cursor?.before_user ?? null,
      });
      if (!r) return { game_id: gameId, up: 0, down: 0, total: 0, mine: null, reviews: [], next: null };
      return { ...r, next: r.next ?? null };
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
      if (cursor) return { game_id: gameId, up: 0, down: 0, total: 0, mine: null, reviews: [], next: null };
      return { ...(await this.gameReviews(gameId)), next: null };
    }
  }

  async gameReviews(gameId: string): Promise<GameReviews> {
    return (await this.rpcRead<GameReviews | null>("get_game_reviews", { p_game_id: gameId, p_limit: 50 })) ?? {
      game_id: gameId, up: 0, down: 0, total: 0, mine: null, reviews: [],
    };
  }
  async upsertReview(gameId: string, recommend: boolean, body: string): Promise<void> {
    await this.rpc("upsert_review", { p_game_id: gameId, p_recommend: recommend, p_body: body });
  }
  async deleteReview(gameId: string): Promise<void> {
    await this.rpc("delete_review", { p_game_id: gameId });
  }

  /** Sync RPC used by game plugins through the PlatformAPI. */
  /**
   * Sends one batch for exactly `expectedAccountKey` (the account the game's events belong to).
   * The client, the user and the access token are pinned when this starts: every RPC of the batch (v2 and the v1
   * fallback) carries that account's token explicitly, and none is started once the account or server changed
   * (AccountChangedError, the game keeps the events and re-sends them with the same idem keys).
   * A request already on the wire stays with the account it was sent for.
   */
  async ingest(gameId: string, manifestVersion: number, events: unknown[], client: Record<string, unknown> = {},
    expectedAccountKey?: string): Promise<Record<string, unknown>> {
    const c = this.client, session = this.session;
    const key = this.status().accountKey;
    if (!c || !session || !key) throw new AccountChangedError("Signed out.");
    if (expectedAccountKey !== undefined && expectedAccountKey !== key) throw new AccountChangedError();
    const epoch = this.epoch.current, gen = this.generation;
    const call = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
      if (this.client !== c || this.generation !== gen || this.epoch.current !== epoch || this.session?.user.id !== session.user.id) {
        throw new AccountChangedError();
      }
      // same user: a token refreshed meanwhile is fine; never the token of whoever is signed in when fetch() runs
      const token = this.session?.access_token ?? session.access_token;
      const res: { data: unknown; error: unknown } = await c.rpc(fn, args).setHeader("Authorization", `Bearer ${token}`);
      if (res.error) throw toError(res.error);
      return res.data;
    };
    const before = this.caps.v2;
    const data = await routeIngest(call, this.caps, Date.now(), gameId, manifestVersion, events, client);
    if (before !== this.caps.v2) this.emit();
    return data;
  }

  private requireUser(): string {
    const uid = this.session?.user.id;
    if (!uid) throw new Error("Sign in first.");
    return uid;
  }
}

/** PostgREST errors are plain objects; keep message and code on a real Error. */
function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  const o = (e ?? {}) as { message?: string; code?: string };
  return Object.assign(new Error(o.message ?? "Request failed"), { code: o.code });
}
