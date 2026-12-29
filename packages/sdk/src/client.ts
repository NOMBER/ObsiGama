// SClient: the one object a game plugin creates. Offline-first: every call updates local
// progress immediately and works without OBSIGAMA. When the player turns on "Connect to OBSIGAMA",
// the SDK links to OBSIGAMA (in the same vault) and sends each finished run in one batch.

import type { GameManifest, StatDef } from "./manifest";
import { findAchievement, findBoard, findStat, validateManifest } from "./manifest";
import {
  FEATURE_BATCHED_EVENTS, FEATURE_LINK_CHOICES, type GameSyncInfo, PLATFORM_PLUGIN_ID, PLATFORM_READY_EVENT, PLATFORM_UNLOAD_EVENT, PROTOCOL_VERSION, SDK_VERSION,
  type AwardedBadge, type EventResult, type PlatformAPI, type PlatformStatus, type StatValue, type SyncEvent,
} from "./protocol";
import {
  applyResults, backoffMs, compact, insertSnapshot, newIdem, pendingDeltas, relieve, ROLLUP_AT, SERVER_DEFAULT_MAX_DELTA, takeBatch,
} from "./queue";
import {
  accountSnapshot, applyAchievement, applyScore, applyStat, attributeEvents, emptyAccount, evaluateRules, importableCounts, importIntoAccount,
  normalizeState, type SnapshotExclusions, type LocalState,
} from "./state";
import { pluginFileStorage, type PluginLike, type SdkStorage } from "./storage";

export type SyncState =
  | "off" // "Connect to OBSIGAMA" is off: local only
  | "no-platform" // OBSIGAMA is not installed / not enabled in this vault
  | "platform-disabled" // OBSIGAMA's "Online / sync" switch is off
  | "not-configured" // OBSIGAMA has no server configured
  | "signed-out" // nobody is signed in to OBSIGAMA
  | "needs-link" // player must approve this game in OBSIGAMA (press "Sync now")
  | "link-denied"
  | "syncing"
  | "synced" // nothing pending
  | "pending" // something queued, will be sent after the next run / when OBSIGAMA is back
  | "error";

export interface SyncStatus {
  state: SyncState;
  /** events waiting for the account that is signed in now */
  pending: number;
  /**
   * Results kept on this device that belong to no account yet: played while the toggle was off, while signed out,
   * or while another account than the linked one was signed in. Never sent by themselves: the player adds them to
   * an account explicitly (assignUnassigned(), or by allowing the game for an account in the hub's dialog).
   */
  unassigned: number;
  lastSyncAt: number | null;
  lastError: string | null;
  platformName: string;
  username: string | null;
  /**
   * SDK 0.2.3: local progress of this device that is not attributed to the signed-in account (what "Import local
   * progress" would add, counted per stat / best score / achievement). 0 when nothing can be imported, or when the
   * hub has no `link-choices` dialog to confirm it.
   */
  importable: number;
  /** SDK 0.2.3: client time this device's local progress was explicitly imported into the signed-in account */
  importedAt: number | null;
}

/** Result of one finished match/run. Everything optional. */
export interface RunResult {
  durationMs?: number;
  /** sum/count stats: deltas for this run; max/min/latest: values */
  stats?: Record<string, StatValue>;
  /** leaderboard id -> score of this run */
  scores?: Record<string, number>;
  /** claim-type achievements the game unlocked during this run */
  achievements?: string[];
  /**
   * SDK 0.2.1: optional id of this logical operation, 1-48 characters `[A-Za-z0-9:_.-]`, unique for the player across
   * games, e.g. `hv:<runId>:final`. With it endRun() is idempotent on this device and on the server:
   * - the events get keys derived from the id (`<opId>#0`, `<opId>#1`, … in a fixed order), so a resend of the same
   *   operation carries the same keys and the server answers "duplicate";
   * - the id and a fingerprint of the result are stored in the same file write as the events (both or neither);
   * - a repeated call with the same id adds nothing; with a different result it is refused (`conflict`).
   * Pass `at` and `acct` too when the game may repeat the call later (after a restart), so the repeat is identical.
   */
  opId?: string;
  /** SDK 0.2.1: client time of the result (ms). Default: now. Pass the original time when repeating an operation. */
  at?: number;
  /**
   * SDK 0.2.1: the account the result belongs to, as returned by accountForNewEvents() when the game prepared it
   * (`null` = unassigned). Default: decided now. Lets a repeated operation keep its owner after an account switch.
   */
  acct?: string | null;
}

/**
 * What endRun() did (SDK 0.2.1; 0.2.0 returned nothing).
 * - `saved`: the operation is confirmed written to the local state file. `false` = only in memory so far (the write
 *   failed or is still running); call endRun() again with the same `opId` to retry the write.
 * - `duplicate`: this `opId` was already known; nothing new was added.
 * - `conflict`: this `opId` is known with a different result; nothing was changed.
 */
export interface EndRunResult {
  status: "saved" | "save-failed" | "conflict" | "error";
  queued: boolean;
  duplicate: boolean;
  saved: boolean;
  conflict: boolean;
}

/**
 * Where an operation stands (SDK 0.2.1), see getOp():
 * - `prepared`: applied in memory, the first write is still running;
 * - `save-failed`: applied in memory, the last write failed (waits for the next successful write or a retry);
 * - `queued`: confirmed on disk, some of its events still wait for the server;
 * - `acknowledged`: confirmed on disk and the server answered for all its events (or it had none left to send).
 */
export interface OpInfo {
  state: "prepared" | "save-failed" | "queued" | "acknowledged";
  /** confirmed written to the local state file */
  durable: boolean;
  /** client time the operation was recorded */
  at: number;
}

/** Completed operations are kept at least this many (newest)… */
export const MAX_DONE_OPS = 1000;
/** …and at least this long (the shortest retention the server schema allows for its idempotency keys: 30 days). */
export const DONE_OP_KEEP_MS = 30 * 24 * 3600_000;
const OP_ID = /^[A-Za-z0-9:_.-]{1,48}$/;

/** Small stable string hash (cyrb53) for the result fingerprint. */
function fingerprint(v: unknown): string {
  const str = JSON.stringify(v);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const byKey = <T>(o: Record<string, T> | undefined): [string, T][] => Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

export interface SClientOptions {
  plugin: PluginLike;
  manifest: GameManifest;
  storage?: SdkStorage;
  /** for tests */
  now?: () => number;
  /** for tests: replaces discovery through app.plugins */
  platform?: () => PlatformAPI | null;
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  /** log rejected events etc. Default: console.warn */
  log?: (...a: unknown[]) => void;
}

type Events = {
  status: SyncStatus;
  achievement: { id: string; source: "local" | "server" };
  badge: AwardedBadge;
  synced: { accepted: number; rejected: EventResult[] };
};

const DEFAULT_PLATFORM_NAME = "OBSIGAMA";

export class SClient {
  readonly manifest: GameManifest;
  private state: LocalState = normalizeState(null);
  private storage: SdkStorage;
  private now: () => number;
  private listeners: Partial<Record<keyof Events, Set<(d: never) => void>>> = {};
  private flushing = false;
  private running: Promise<void> | null = null;
  private wantInteractive = false;
  private again = false;
  private retryTimer: unknown = null;
  private saveTimer: unknown = null;
  private saving: Promise<void> = Promise.resolve();
  /** operations applied in memory whose write is not confirmed yet */
  private unsaved = new Set<string>();
  /** …of those, the ones whose last write failed */
  private saveFailed = new Set<string>();
  /** endRun() calls with an opId still running (concurrent calls with the same id wait for the first) */
  private inflight = new Map<string, Promise<EndRunResult>>();
  private unsubPlatform: (() => void) | null = null;
  private boundApi: PlatformAPI | null = null;
  private destroyed = false;
  private busy = false;
  /** SDK 0.2.3: what the next consent dialog is for (see LinkRequest.intent) */
  private linkIntent: "connect" | "import" | "assign" = "connect";
  private lastStatusKey = "";

  private constructor(private opts: SClientOptions) {
    this.manifest = opts.manifest;
    this.storage = opts.storage ?? pluginFileStorage(opts.plugin);
    this.now = opts.now ?? Date.now;
    const errs = validateManifest(opts.manifest);
    if (errs.length) this.log("[OBSIGAMA SDK] manifest problems:", errs);
  }

  /** Creates the client and loads local progress. Never throws. */
  static async create(opts: SClientOptions): Promise<SClient> {
    const c = new SClient(opts);
    try {
      c.state = normalizeState(await c.storage.load());
    } catch (e) {
      c.log("[OBSIGAMA SDK] could not load local state", e);
    }
    c.watchPlatform();
    opts.plugin.register?.(() => c.destroy());
    if (c.state.connect && c.state.queue.length) void c.flush();
    return c;
  }

  // ---------- local progress (works offline, without OBSIGAMA) ----------

  getStats(): Readonly<Record<string, StatValue>> { return this.state.stats; }
  getAchievements(): Readonly<Record<string, number>> { return this.state.achievements; }
  getBest(lb: string): number | null { return this.state.best[lb]?.value ?? null; }
  /** account-wide values from the last sync (empty until synced) */
  getServerStats(): Readonly<Record<string, StatValue>> { return this.state.server; }

  /** Report a stat outside a run. Sent with the next run end / sync. */
  reportStat(id: string, value: StatValue): void {
    this.safe(() => {
      const at = this.now();
      if (!applyStat(this.state, this.manifest, id, value, at)) return this.log(`[OBSIGAMA SDK] unknown or invalid stat "${id}"`);
      this.queue([{ idem: newIdem(at), at, type: "stat", payload: { id, value } }]);
      this.afterLocalChange(at);
    });
  }

  submitScore(lb: string, value: number): void {
    this.safe(() => {
      const at = this.now();
      if (applyScore(this.state, this.manifest, lb, value, at) === "invalid") return this.log(`[OBSIGAMA SDK] invalid score for "${lb}"`);
      this.queue([{ idem: newIdem(at), at, type: "score", payload: { lb, value } }]);
      this.saveSoon();
    });
  }

  unlockAchievement(id: string): void {
    this.safe(() => {
      const at = this.now();
      const owner = this.accountForNewEvents();
      // SDK 0.2.4: another account's device-wide unlock must not stop this account from earning the same achievement.
      const freshForOwner = owner != null && !this.state.accounts[owner]?.achievements[id] && !!findAchievement(this.manifest, id);
      const freshGlobal = applyAchievement(this.state, this.manifest, id, at);
      if (!freshGlobal && !freshForOwner) return;
      this.queue([{ idem: newIdem(at), at, type: "achievement", payload: { id, unlockedAt: at } }], owner);
      if (freshGlobal) this.emit("achievement", { id, source: "local" });
      this.saveSoon();
    });
  }

  /**
   * Call once when a match/run ends. Applies the results locally and, when connected,
   * sends them right away in one request. If OBSIGAMA is off or offline they wait in the queue
   * and go out with the next run or when OBSIGAMA comes back. Never throws.
   */
  async endRun(r: RunResult): Promise<EndRunResult> {
    const res = (status: EndRunResult["status"], o: Partial<EndRunResult> = {}): EndRunResult =>
      ({ status, queued: false, duplicate: false, saved: false, conflict: false, ...o });
    try {
      const op = r.opId != null && typeof r.opId === "string" && OP_ID.test(r.opId) ? r.opId : null;
      if (r.opId != null && !op) this.log(`[OBSIGAMA SDK] invalid opId "${String(r.opId).slice(0, 60)}" (ignored)`);
      const at = r.at != null && Number.isFinite(r.at) && r.at > 0 ? Math.round(r.at) : this.now();
      const acct = r.acct === undefined ? undefined : typeof r.acct === "string" && r.acct.length <= 200 ? r.acct : null;
      const dur = r.durationMs != null && Number.isFinite(r.durationMs) ? Math.max(0, Math.round(r.durationMs)) : 0;
      // stable order: session, stats, scores, achievements (each sorted), so the same result always gets the same keys
      const stats = byKey(r.stats), scores = byKey(r.scores);
      const achs = [...new Set(r.achievements ?? [])].sort();
      const h = op ? fingerprint({ d: dur, s: stats, c: scores, a: achs, t: r.at === undefined ? null : at, o: acct === undefined ? "~" : acct }) : "";
      if (op) {
        const known = this.state.ops[op];
        if (known) {
          if (known.h && known.h !== h) {
            this.log(`[OBSIGAMA SDK] opId "${op}" was already used for a different result: refused, nothing changed`);
            return res("conflict", { conflict: true });
          }
          const running = this.inflight.get(op);
          if (running) { const first = await running; return { ...first, queued: false, duplicate: true }; }
          if (!this.unsaved.has(op)) return res("saved", { duplicate: true, saved: true });
          // applied in memory, but its write failed: write again; success only when the disk confirms it
          const saved = await this.persist();
          return res(saved ? "saved" : "save-failed", { duplicate: true, saved });
        }
      }
      const run = (async (): Promise<EndRunResult> => {
        const ev: SyncEvent[] = [];
        // SDK 0.2.2: every input item has a fixed position, used or not. A key never depends on the current local state
        // (an achievement already unlocked, a stat the manifest refuses), so a repeat after a restore gets the same keys.
        let n = 0;
        const key = () => (op ? `${op}#${n++}` : newIdem(at));
        ev.push({ idem: key(), at, type: "session", payload: { durationMs: dur } });
        for (const [id, v] of stats) {
          const k = key();
          if (applyStat(this.state, this.manifest, id, v, at)) ev.push({ idem: k, at, type: "stat", payload: { id, value: v } });
          else this.log(`[OBSIGAMA SDK] unknown or invalid stat "${id}"`);
        }
        for (const [lb, v] of scores) {
          const k = key();
          if (applyScore(this.state, this.manifest, lb, v, at) !== "invalid") ev.push({ idem: k, at, type: "score", payload: { lb, value: v } });
          else this.log(`[OBSIGAMA SDK] invalid score for "${lb}"`);
        }
        const owner = acct !== undefined ? acct : this.accountForNewEvents();
        for (const id of achs) {
          const k = key();
          // SDK 0.2.4: check per-account unlock too so account B can earn an achievement account A already has on this device.
          const freshForOwner = owner != null && !this.state.accounts[owner]?.achievements[id] && !!findAchievement(this.manifest, id);
          const freshGlobal = applyAchievement(this.state, this.manifest, id, at);
          if (freshGlobal || freshForOwner) {
            ev.push({ idem: k, at, type: "achievement", payload: { id, unlockedAt: at } });
            if (freshGlobal) this.emit("achievement", { id, source: "local" });
          }
        }
        if (op) for (const e of ev) e.ops = [op];
        this.queue(ev, acct);
        // the operation is recorded in the same state (and so the same file write) as its events
        if (op) {
          this.state.ops[op] = { h, at: this.now() };
          this.unsaved.add(op);
          this.pruneOps();
        }
        this.afterLocalChange(at, false);
        const saved = await this.persist();
        if (this.state.connect) await this.flush();
        return res(saved ? "saved" : "save-failed", { queued: true, saved });
      })();
      if (!op) return await run;
      this.inflight.set(op, run);
      try { return await run; } finally { this.inflight.delete(op); }
    } catch (e) {
      this.log("[OBSIGAMA SDK] endRun failed", e);
      return res("error");
    }
  }

  /**
   * The account a result made now would belong to (SDK 0.2.1): the linked account while it is (or may be) the one
   * signed in, otherwise null (unassigned). Store it with an operation you may repeat and pass it as RunResult.acct.
   */
  accountForNewEvents(): string | null {
    const api = this.platform();
    return accountForNewEvents(this.state.connect, this.state.linkedUserId, api ? safe(() => api.getStatus()) ?? null : null);
  }

  /** Where the operation `opId` stands on this device (SDK 0.2.1); null = unknown here (never applied, or pruned). */
  getOp(opId: string): OpInfo | null {
    const rec = this.state.ops[opId];
    if (!rec) return null;
    if (this.unsaved.has(opId)) return { state: this.saveFailed.has(opId) ? "save-failed" : "prepared", durable: false, at: rec.at };
    return { state: this.queuedOps().has(opId) ? "queued" : "acknowledged", durable: true, at: rec.at };
  }

  /** True if endRun() with this operation id was applied on this device (in memory; see getOp() for durability). */
  hasOp(opId: string): boolean {
    return this.state.ops[opId] != null;
  }

  private queuedOps(): Set<string> {
    const out = new Set<string>();
    for (const e of this.state.queue) for (const o of e.ops ?? []) out.add(o);
    return out;
  }

  /**
   * Retention: an operation id is kept while any of its events is queued, while its write is unconfirmed or running,
   * and otherwise for at least DONE_OP_KEEP_MS and as one of the newest MAX_DONE_OPS. Only completed operations older
   * than both limits are removed (oldest first).
   */
  private pruneOps(): void {
    const ids = Object.keys(this.state.ops);
    if (ids.length <= MAX_DONE_OPS) return;
    const busy = this.queuedOps();
    const old = this.now() - DONE_OP_KEEP_MS;
    const removable = ids
      .filter((id) => !busy.has(id) && !this.unsaved.has(id) && !this.inflight.has(id) && this.state.ops[id].at < old)
      .sort((a, b) => this.state.ops[a].at - this.state.ops[b].at);
    let extra = ids.length - MAX_DONE_OPS;
    for (const id of removable) {
      if (extra-- <= 0) break;
      delete this.state.ops[id];
    }
  }

  /**
   * One-time import of progress the game already had before it used the SDK (totals, bests,
   * unlocked achievements). Merge rules: totals and maxima take the larger value, achievements union.
   */
  importTotals(data: { stats?: Record<string, StatValue>; best?: Record<string, number>; achievements?: Record<string, number> | string[] }): void {
    this.safe(() => {
      const at = this.now();
      let changed = false;
      for (const [id, v] of Object.entries(data.stats ?? {})) {
        const before = this.state.stats[id];
        applyStat(this.state, this.manifest, id, v, at, true);
        changed ||= before !== this.state.stats[id];
      }
      for (const [lb, v] of Object.entries(data.best ?? {})) changed = applyScore(this.state, this.manifest, lb, v, at) === "best" || changed;
      const ach = Array.isArray(data.achievements) ? Object.fromEntries(data.achievements.map((id) => [id, at])) : data.achievements ?? {};
      for (const [id, t] of Object.entries(ach)) changed = applyAchievement(this.state, this.manifest, id, Number.isFinite(t) ? t : at) || changed;
      evaluateRules(this.state, this.manifest, at);
      if (changed) {
        this.state.snapshotFor = null; // next sync backfills the new totals
        this.saveSoon();
      }
    });
  }

  // ---------- connection to OBSIGAMA ----------

  isConnectEnabled(): boolean { return this.state.connect; }

  /** The game's own "Connect to OBSIGAMA" toggle. Turning it on asks OBSIGAMA for consent and backfills everything. */
  async setConnect(on: boolean): Promise<void> {
    this.state.connect = on;
    this.state.linkDenied = false;
    this.state.snapshotFor = null; // resend a full snapshot: covers anything played while off
    if (!on) this.clearRetry();
    await this.persist();
    this.notifyStatus(true);
    if (on) await this.flush({ interactive: true });
  }

  /**
   * The player's explicit choice: add the unassigned results (see SyncStatus.unassigned) to the account signed in
   * in OBSIGAMA now. If the game is not allowed for that account yet, OBSIGAMA's consent dialog asks first (and
   * names the account and the number of results). Returns how many results were assigned.
   */
  async assignUnassigned(): Promise<number> {
    if (!this.state.connect || this.destroyed) return 0;
    const api = this.platform();
    const ps = api ? safe(() => api.getStatus()) : undefined;
    if (!api || !ps || !ps.enabled || !ps.configured || !ps.signedIn || !ps.userId) return 0;
    const before = this.state.queue.filter((e) => e.acct == null).length;
    if (!before) return 0;
    this.state.linkDenied = false;
    if (sameAccount(this.state.linkedUserId, ps) && safeBool(() => api.isLinked(this.manifest.gameId))) {
      const key = accountKeyOf(ps)!;
      this.adoptAccountKey(ps);
      this.assignTo(key);
      await this.persist();
      this.notifyStatus();
      await this.flush();
    } else {
      this.linkIntent = "assign";
      await this.flush({ interactive: true }); // the consent dialog assigns them when the player allows it
    }
    return before - this.state.queue.filter((e) => e.acct == null).length;
  }

  /**
   * SDK 0.2.3: the player's explicit "Import local progress": adds this device's local totals, best scores and
   * achievements to the account signed in now, after OBSIGAMA's dialog names the account and what is imported.
   * Never called by the SDK itself. Returns true when imported (false: denied, not possible, or an older hub).
   */
  async importLocalProgress(): Promise<boolean> {
    if (!this.state.connect || this.destroyed) return false;
    const api = this.platform();
    const ps = api ? safe(() => api.getStatus()) : undefined;
    if (!api || !ps || !ps.enabled || !ps.configured || !ps.signedIn || !ps.userId) return false;
    if (!safeBool(() => (api.features ?? []).includes(FEATURE_LINK_CHOICES))) return false;
    const key = accountKeyOf(ps)!;
    const importable = importableCounts(this.state, this.manifest, key);
    const res = await api.requestLink({ gameId: this.manifest.gameId, pluginId: this.manifest.pluginId, name: this.manifest.name, manifest: this.manifest,
      importLocal: true, unassigned: 0, intent: "import", importable });
    if (!res.ok || res.importLocal !== true) return false;
    const now = safe(() => api.getStatus());
    if (!now || accountKeyOf(now) !== key) return false; // the account changed while the dialog was open
    this.adoptAccountKey(now);
    this.state.linkedUserId = key;
    this.state.linkDenied = false;
    importIntoAccount(this.state, this.manifest, key, this.now());
    this.state.snapshotFor = null;
    await this.persist();
    this.notifyStatus(true);
    await this.flush();
    return true;
  }

  /** Manual "Sync now" (may show OBSIGAMA's consent dialog). */
  syncNow(): Promise<void> {
    this.state.linkDenied = false;
    return this.flush({ interactive: true });
  }

  openPlatform(): void {
    try { this.platform()?.openHub(); } catch { /* ignore */ }
  }

  get platformName(): string {
    try { return this.platform()?.platformName ?? DEFAULT_PLATFORM_NAME; } catch { return DEFAULT_PLATFORM_NAME; }
  }

  getStatus(): SyncStatus {
    // Before the first link, results without an account simply wait for the consent dialog (which names the account
    // and the count): they count as pending. Once linked, they need an explicit choice: unassigned.
    const firstLink = this.state.linkedUserId == null;
    const noAcct = this.state.queue.filter((e) => e.acct == null).length;
    const unassigned = firstLink ? 0 : noAcct;
    const base = { pending: this.state.queue.length - unassigned, unassigned, lastSyncAt: this.state.lastSyncAt, lastError: this.state.lastError, platformName: this.platformName, username: null as string | null, importable: 0, importedAt: null as number | null };
    if (!this.state.connect) return { ...base, state: "off" };
    const api = this.platform();
    if (!api) return { ...base, state: "no-platform" };
    let ps: PlatformStatus;
    try { ps = api.getStatus(); } catch { return { ...base, state: "no-platform" }; }
    base.username = ps.username;
    if (!ps.enabled) return { ...base, state: "platform-disabled" };
    if (!ps.configured) return { ...base, state: "not-configured" };
    if (!ps.signedIn) return { ...base, state: "signed-out" };
    if (this.state.linkDenied) return { ...base, state: "link-denied" };
    const key = accountKeyOf(ps);
    if (key && safeBool(() => (api.features ?? []).includes(FEATURE_LINK_CHOICES))) { // older hubs: no import dialog
      const c = importableCounts(this.state, this.manifest, key);
      base.importable = c.stats + c.best + c.achievements;
      base.importedAt = this.state.accounts[key]?.importedAt ?? null;
    }
    base.pending = this.state.queue.filter((e) => e.acct != null && sameAccount(e.acct, ps)).length + (firstLink ? noAcct : 0);
    if (!sameAccount(this.state.linkedUserId, ps) || !safeBool(() => api.isLinked(this.manifest.gameId))) return { ...base, state: "needs-link" };
    if (this.busy) return { ...base, state: "syncing" };
    if (this.state.lastError && base.pending) return { ...base, state: "error" };
    return { ...base, state: base.pending || !sameAccount(this.state.snapshotFor, ps) || key == null ? "pending" : "synced" };
  }

  on<K extends keyof Events>(ev: K, cb: (d: Events[K]) => void): () => void {
    const set = (this.listeners[ev] ??= new Set()) as unknown as Set<(d: Events[K]) => void>;
    set.add(cb);
    return () => { set.delete(cb); };
  }

  /** Sends what is queued. Safe to call any time; does nothing when not connected. */
  async flush(o: { interactive?: boolean } = {}): Promise<void> {
    if (!this.state.connect || this.destroyed) return this.notifyStatus();
    if (o.interactive) this.wantInteractive = true;
    // a flush is running: it loops once more (with the dialog allowed if asked) and callers wait for the same promise
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      this.flushing = true;
      try {
        do {
          this.again = false;
          const interactive = this.wantInteractive;
          this.wantInteractive = false;
          await this.flushOnce(interactive);
        } while (this.again && !this.destroyed);
      } finally {
        this.flushing = false;
        this.busy = false;
        this.running = null;
        this.notifyStatus();
      }
    })();
    return this.running;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearRetry();
    if (this.saveTimer != null) { this.clear(this.saveTimer); this.saveTimer = null; void this.persist(); }
    this.unsubPlatform?.();
    this.unsubPlatform = null;
  }

  // ---------- internals ----------

  private async flushOnce(interactive: boolean): Promise<void> {
    const api = this.platform();
    if (!api) return;
    const ps = safe(() => api.getStatus());
    if (!ps || !ps.enabled || !ps.configured || !ps.signedIn || !ps.userId) return;
    if (this.state.linkDenied && !interactive) return;
    const key = accountKeyOf(ps)!;

    if (!sameAccount(this.state.linkedUserId, ps) || !safeBool(() => api.isLinked(this.manifest.gameId))) {
      if (!interactive) return; // never pop a dialog by itself after a run, never send to a new account by itself
      const importLocal = this.state.linkedUserId != null && !sameAccount(this.state.linkedUserId, ps);
      const unassigned = this.state.queue.filter((e) => e.acct == null).length;
      const intent = this.linkIntent;
      this.linkIntent = "connect";
      const choices = safeBool(() => (api.features ?? []).includes(FEATURE_LINK_CHOICES));
      const importable = importableCounts(this.state, this.manifest, key);
      const res = await api.requestLink({ gameId: this.manifest.gameId, pluginId: this.manifest.pluginId, name: this.manifest.name, manifest: this.manifest, importLocal, unassigned, intent, importable });
      if (!res.ok) {
        if (res.error === "denied") this.state.linkDenied = true;
        this.state.lastError = res.message ?? res.error;
        await this.persist();
        return;
      }
      // the account may have changed while the dialog was open: only accept the link for the account it was asked for
      const now = safe(() => api.getStatus());
      if (!now || accountKeyOf(now) !== key) return;
      this.state.linkedUserId = key;
      this.state.linkDenied = false;
      this.state.snapshotFor = null;
      // SDK 0.2.3: allowing the game is not consent to import. Unassigned results go to this account only if the player
      // chose so (hubs with link-choices; older hubs named them in the same dialog). Local progress is imported only by
      // an explicit choice in a hub with link-choices; older hubs: never (the player can use "Import local progress").
      if (choices ? res.assignUnassigned === true : true) this.assignTo(key);
      if (choices && res.importLocal === true) importIntoAccount(this.state, this.manifest, key, this.now());
    }
    this.adoptAccountKey(ps);
    // Unassigned results (acct null) are not touched here: they wait for an explicit choice (assignUnassigned()).

    if (!sameAccount(this.state.snapshotFor, ps)) {
      const at = this.now();
      // SDK 0.2.2: every queued delta is subtracted (this account's go out as events; another account's or unassigned
      // ones are not this account's), and values that may come from queued results of others are left out
      // SDK 0.2.3: the snapshot carries only the progress attributed to this account (its own queued results, results
      // the player added to it, an explicit import), never the device-wide totals; its still-queued deltas are subtracted
      const own = this.state.queue.filter((e) => e.acct === key);
      const pending = pendingDeltas(own, key, (id) => mergeCap(findStat(this.manifest, id)));
      const a = this.state.accounts[key];
      const payload = a ? accountSnapshot(a, this.manifest, pending) : null;
      if (payload && (Object.keys(payload.stats).length || Object.keys(payload.best).length || Object.keys(payload.achievements).length)) {
        this.state.queue = insertSnapshot(this.state.queue, { idem: newIdem(at), at, type: "snapshot", acct: key, payload });
      }
      this.state.snapshotFor = key;
    }
    this.state.queue = compact(this.state.queue, (id) => mergeCap(findStat(this.manifest, id)));
    const batched = safeBool(() => (api.features ?? []).includes(FEATURE_BATCHED_EVENTS));
    const batch = takeBatch(this.state.queue, undefined, { acct: key, batched, cap: (id) => mergeCap(findStat(this.manifest, id)) });
    if (!batch.length) { await this.persist(); return; }

    this.busy = true;
    this.notifyStatus();
    // crash-safe: the batch is marked "sent" on disk before it leaves. If that write fails nothing is sent: an event
    // must never reach the server while this device could forget it (a later retry would use other keys).
    if (!(await this.persist())) {
      this.busy = false;
      this.state.lastError = "local save failed";
      this.state.attempts++;
      this.scheduleRetry(backoffMs(this.state.attempts));
      return;
    }
    // The save above is async: the player may have switched account or server meanwhile. The batch belongs to `key`
    // only; if that is no longer the account signed in (and allowed), it waits (same idem keys) for that account.
    if (!this.stillSendable(api, key)) {
      this.busy = false;
      return;
    }
    let resp;
    try {
      resp = await api.submit({
        gameId: this.manifest.gameId, pluginId: this.manifest.pluginId, manifestVersion: this.manifest.manifestVersion,
        events: batch, sdk: SDK_VERSION,
        accountKey: key, // hubs that know it refuse the batch unless this account is the one signed in, and pin its auth
      });
    } catch (e) {
      resp = { ok: false as const, error: "network" as const, message: String((e as Error)?.message ?? e) };
    }
    this.busy = false;
    if (resp.ok) {
      const { queue, rejected, done } = applyResults(this.state.queue, resp.results);
      this.state.queue = queue;
      this.state.attempts = 0;
      this.state.lastError = null;
      this.state.lastSyncAt = this.now();
      // results are matched by idem, so they always land on this batch's events; account-wide values and platform
      // badges are shown only if that account is still the one signed in
      const sameStill = this.stillSendable(api, key);
      if (sameStill) this.state.server = { ...resp.stats };
      // achievements the server unlocked for `key`: only taken over while that account is still the one signed in
      if (sameStill) for (const id of resp.unlocked) {
        applyAchievement((this.state.accounts[key] ??= emptyAccount()) as unknown as LocalState, this.manifest, id, this.now());
        if (applyAchievement(this.state, this.manifest, id, this.now())) this.emit("achievement", { id, source: "server" });
      }
      if (sameStill) for (const b of resp.badges ?? []) this.emit("badge", b);
      if (rejected.length) this.log("[OBSIGAMA SDK] rejected by server:", rejected);
      this.clearRetry();
      await this.persist();
      this.emit("synced", { accepted: Math.max(0, done - rejected.length), rejected });
      const more = this.state.queue.some((e) => e.acct === key);
      if (more && done > 0) this.again = true; // more than one batch
      else if (more) {
        // nothing was final ("retry"): try again later, never in a tight loop
        this.state.attempts++;
        this.scheduleRetry(backoffMs(this.state.attempts));
      }
      return;
    }
    // failure: keep everything queued (sent events keep their keys)
    this.state.lastError = resp.message ?? resp.error;
    // "not-linked" counts only if it is about the account this batch was for (not an account that took over meanwhile)
    if (resp.error === "not-linked" && this.stillSendable(api, key, false)) this.state.linkedUserId = null;
    if (resp.error === "network" || resp.error === "server" || resp.error === "rate-limited") {
      this.state.attempts++;
      this.scheduleRetry(resp.retryAfterMs ?? backoffMs(this.state.attempts));
    }
    await this.persist();
  }

  /** The account signed in (and, unless `checkLink` is false, allowed for this game) is still `key`. */
  private stillSendable(api: PlatformAPI, key: string, checkLink = true): boolean {
    const now = safe(() => api.getStatus());
    if (!now || !now.enabled || !now.configured || !now.signedIn || !now.userId) return false;
    if (accountKeyOf(now) !== key) return false;
    return !checkLink || safeBool(() => api.isLinked(this.manifest.gameId));
  }

  /** Older hubs identify accounts by user id, 1.2.0+ by server + user id: upgrade stored ids in place. */
  private adoptAccountKey(ps: PlatformStatus): void {
    const key = accountKeyOf(ps);
    if (!key || key === ps.userId) return;
    if (this.state.linkedUserId === ps.userId) this.state.linkedUserId = key;
    if (this.state.snapshotFor === ps.userId) this.state.snapshotFor = key;
    for (const e of this.state.queue) if (e.acct === ps.userId) e.acct = key;
    if (ps.userId && this.state.accounts[ps.userId] && !this.state.accounts[key]) {
      this.state.accounts[key] = this.state.accounts[ps.userId];
      delete this.state.accounts[ps.userId];
    }
  }

  /** Unassigned results become the account's (attributed, so its snapshot carries them). */
  private assignTo(key: string): void {
    const ev = this.state.queue.filter((e) => e.acct == null && e.type !== "snapshot");
    for (const e of this.state.queue) if (e.acct == null) e.acct = key;
    if (ev.length) attributeEvents(this.state, this.manifest, key, ev);
  }

  private queue(events: SyncEvent[], owner?: string | null): void {
    if (!events.length) return;
    // Always queued. Runs and deltas are never lost; long queues are rolled up, not truncated.
    // Bound to the linked account only while that account is (or may be) the one signed in; otherwise unassigned.
    // A repeated operation (endRun with opId) passes the owner it was prepared for.
    const acct = owner !== undefined ? owner : this.accountForNewEvents();
    for (const e of events) e.acct = acct;
    if (acct != null) attributeEvents(this.state, this.manifest, acct, events); // SDK 0.2.3: the account's own progress
    this.state.queue.push(...events);
    if (this.state.queue.length > ROLLUP_AT) {
      const r = relieve(this.state.queue, {
        mergeCap: (id) => mergeCap(findStat(this.manifest, id)),
        agg: (id) => findStat(this.manifest, id)?.agg,
        boardSort: (lb) => findBoard(this.manifest, lb)?.sort,
      }, this.now());
      this.state.queue = r.queue;
      if (r.lost) this.state.snapshotFor = null; // only scores/achievements were dropped: a snapshot carries them
    }
  }

  private afterLocalChange(at: number, save = true): void {
    for (const id of evaluateRules(this.state, this.manifest, at)) this.emit("achievement", { id, source: "local" });
    if (save) this.saveSoon();
    this.notifyStatus();
  }

  private platform(): PlatformAPI | null {
    if (this.opts.platform) return this.opts.platform();
    try {
      const app = this.opts.plugin.app as { plugins?: { getPlugin?(id: string): unknown } };
      const p = app.plugins?.getPlugin?.(PLATFORM_PLUGIN_ID) as { api?: PlatformAPI } | null | undefined;
      const api = p?.api;
      return api && api.protocol === PROTOCOL_VERSION ? api : null;
    } catch {
      return null;
    }
  }

  private watchPlatform(): void {
    const attach = () => {
      const api = this.platform();
      if (api === this.boundApi) return;
      this.unsubPlatform?.();
      this.unsubPlatform = null;
      this.boundApi = api;
      if (api) {
        const offStatus = safe(() => api.onStatusChange(() => this.onPlatformChange())) ?? null;
        const offGame = typeof api.registerGameSync === "function" ? safe(() => api.registerGameSync!(this.syncHandle())) ?? null : null;
        this.unsubPlatform = () => { try { offStatus?.(); } catch { /* ignore */ } try { offGame?.(); } catch { /* ignore */ } };
        this.onPlatformChange();
      }
    };
    const ws = (this.opts.plugin.app as { workspace?: { on?(n: string, cb: () => void): unknown; onLayoutReady?(cb: () => void): void } }).workspace;
    try {
      const r1 = ws?.on?.(PLATFORM_READY_EVENT, attach);
      const r2 = ws?.on?.(PLATFORM_UNLOAD_EVENT, () => { this.unsubPlatform?.(); this.unsubPlatform = null; this.boundApi = null; this.notifyStatus(); });
      if (r1) this.opts.plugin.registerEvent?.(r1);
      if (r2) this.opts.plugin.registerEvent?.(r2);
      ws?.onLayoutReady?.(attach);
    } catch { /* not in Obsidian (tests) */ }
    attach();
  }

  /** SDK 0.2.3: the narrow handle the hub's Library uses for this game's "Sync now" (feature `game-sync`). */
  private syncHandle() {
    const info = (): GameSyncInfo => {
      const s = this.getStatus();
      return { state: s.state, pending: s.pending, unassigned: s.unassigned, lastSyncAt: s.lastSyncAt, lastError: s.lastError };
    };
    return {
      gameId: this.manifest.gameId, pluginId: this.manifest.pluginId, sdkVersion: SDK_VERSION,
      status: info,
      syncNow: async () => { if (!this.destroyed && this.state.connect) await this.syncNow(); return info(); },
      onStatus: (cb: (s: GameSyncInfo) => void) => this.on("status", () => cb(info())),
    };
  }

  /** OBSIGAMA came online / signed in / was switched back on: send what waited. */
  private onPlatformChange(): void {
    this.notifyStatus();
    const st = this.getStatus();
    if (st.state === "pending" || st.state === "error") void this.flush();
  }

  private notifyStatus(force = false): void {
    const s = this.getStatus();
    const key = JSON.stringify(s);
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.emit("status", s);
  }

  private emit<K extends keyof Events>(ev: K, d: Events[K]): void {
    for (const cb of (this.listeners[ev] ?? []) as Iterable<(x: Events[K]) => void>) {
      try { cb(d); } catch (e) { this.log("[OBSIGAMA SDK] listener error", e); }
    }
  }

  /** Resolves true when written, false when the write failed (logged; never reported as saved). */
  private persist(): Promise<boolean> {
    const snapshot = JSON.parse(JSON.stringify(this.state)) as LocalState;
    const ops = [...this.unsaved]; // operations this snapshot contains whose write is not confirmed yet
    const write = this.saving.then(() => this.storage.save(snapshot)).then(
      () => { for (const o of ops) { this.unsaved.delete(o); this.saveFailed.delete(o); } return true; },
      (e) => { for (const o of ops) if (this.unsaved.has(o)) this.saveFailed.add(o); this.log("[OBSIGAMA SDK] save failed", e); return false; },
    );
    this.saving = write.then(() => undefined);
    return write;
  }

  private saveSoon(): void {
    if (this.saveTimer != null || this.destroyed) return;
    this.saveTimer = this.timer(() => { this.saveTimer = null; void this.persist(); }, 1000);
    if (this.saveTimer == null) void this.persist(); // no timer available: save right away instead of never
  }

  private scheduleRetry(ms: number): void {
    this.clearRetry();
    this.retryTimer = this.timer(() => { this.retryTimer = null; void this.flush(); }, ms);
  }

  private clearRetry(): void {
    if (this.retryTimer != null) { this.clear(this.retryTimer); this.retryTimer = null; }
  }

  private timer(cb: () => void, ms: number): unknown {
    if (this.opts.setTimer) return this.opts.setTimer(cb, ms);
    try {
      return window.setTimeout(cb, ms); // popout-safe; tests inject setTimer
    } catch {
      return null; // no window (a game's tests in plain Node): no retry timer, nothing else is affected
    }
  }
  private clear(h: unknown): void {
    if (this.opts.clearTimer) this.opts.clearTimer(h);
    else if (h != null) { try { window.clearTimeout(h as number); } catch { /* no window */ } }
  }

  private safe(fn: () => void): void {
    try { fn(); } catch (e) { this.log("[OBSIGAMA SDK] error", e); }
  }

  private log(...a: unknown[]): void {
    (this.opts.log ?? console.warn)(...a);
  }
}

/**
 * Which account a new result belongs to (exported for tests).
 * - toggle off or never linked: none (unassigned);
 * - OBSIGAMA absent, offline or without a server: the linked account (offline play; nothing can be sent to
 *   another account meanwhile, events only ever go to the account key they carry);
 * - signed out, or another account signed in: none. Never into the previous account's queue by itself.
 */
export function accountForNewEvents(connect: boolean, linked: string | null, ps: PlatformStatus | null): string | null {
  if (!connect || linked == null) return null;
  if (!ps || !ps.enabled || !ps.configured) return linked;
  if (!ps.signedIn || !ps.userId) return null;
  return sameAccount(linked, ps) ? accountKeyOf(ps) : null;
}

function accountKeyOf(ps: PlatformStatus): string | null {
  return ps.accountKey ?? ps.userId ?? null;
}
/** Stored id (account key or, from older versions, a bare user id) refers to the account in `ps`. */
function sameAccount(stored: string | null | undefined, ps: PlatformStatus): boolean {
  if (stored == null) return false;
  return stored === accountKeyOf(ps) || (ps.userId != null && stored === ps.userId);
}

/** What a snapshot for `key` must leave out: see SnapshotExclusions (exported for tests). */
export function foreignExclusions(q: SyncEvent[], key: string): SnapshotExclusions {
  const ex: SnapshotExclusions = { since: null, stats: new Set(), boards: new Set() };
  for (const e of q) {
    if (e.type === "snapshot" || (e.acct ?? null) === key) continue;
    ex.since = ex.since == null ? e.at : Math.min(ex.since, e.at);
    if (e.type === "stat") ex.stats.add(e.payload.id);
    else if (e.type === "score") ex.boards.add(e.payload.lb);
  }
  return ex;
}

/** How far unsent deltas of a stat may be merged: never past the per-event cap the server applies. */
function mergeCap(d: StatDef | undefined): number | false {
  if (!d || (d.agg !== "sum" && d.agg !== "count")) return false;
  const cap = d.maxDelta ?? SERVER_DEFAULT_MAX_DELTA;
  return Number.isFinite(cap) && cap > 0 ? cap : false;
}
function safe<T>(fn: () => T): T | undefined {
  try { return fn(); } catch { return undefined; }
}
function safeBool(fn: () => boolean): boolean {
  return safe(fn) === true;
}

