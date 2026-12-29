// Local, offline-first game progress kept by the SDK itself. Pure functions, no I/O.
// Works with or without OBSIGAMA: this is the source of truth on the device.

import type { GameManifest, StatDef } from "./manifest";
import { findAchievement, findBoard, findStat } from "./manifest";
import type { StatValue, SyncEvent } from "./protocol";

export interface LocalState {
  v: 1;
  /** the game's "Connect to OBSIGAMA" toggle (opt-in, default off) */
  connect: boolean;
  /** OBSIGAMA account this device's progress was backfilled to, null = not linked yet */
  linkedUserId: string | null;
  /** user id the last full snapshot was queued for; null forces a new backfill snapshot */
  snapshotFor: string | null;
  /** the player said "no" in OBSIGAMA's consent dialog; cleared when the toggle is switched again */
  linkDenied: boolean;
  stats: Record<string, StatValue>;
  /** client time of the last "latest" stat write (conflict rule: newest wins) */
  statAt: Record<string, number>;
  achievements: Record<string, number>;
  best: Record<string, { value: number; at: number }>;
  queue: SyncEvent[];
  attempts: number;
  lastSyncAt: number | null;
  lastError: string | null;
  /** account-wide values from the last successful sync */
  server: Record<string, StatValue>;
  /**
   * SDK 0.2.1: operations applied by endRun({ opId }): fingerprint of the result (`h`) and the client time it was
   * recorded (`at`). See SClient.pruneOps() for how long they are kept.
   */
  ops: Record<string, { h: string; at: number }>;
  /**
   * SDK 0.2.3: progress attributed to each account (key = PlatformStatus.accountKey or user id), built only from
   * results queued for that account, unassigned results the player added to it, server unlocks for it, and an
   * explicit "Import local progress" into it. A full snapshot for an account carries only this, never the device-wide
   * totals above (those stay local: menus, local achievements). Missing in 0.2.2 files: nothing is attributed, the
   * device-wide totals stay local until the player imports them (no owner is guessed).
   */
  accounts: Record<string, AccountProgress>;
}

export interface AccountProgress {
  stats: Record<string, StatValue>;
  statAt: Record<string, number>;
  achievements: Record<string, number>;
  best: Record<string, { value: number; at: number }>;
  /** client time of the last explicit import of this device's local progress into the account */
  importedAt: number | null;
}

export function emptyAccount(): AccountProgress {
  return { stats: {}, statAt: {}, achievements: {}, best: {}, importedAt: null };
}

export function emptyState(): LocalState {
  return {
    v: 1, connect: false, linkedUserId: null, snapshotFor: null, linkDenied: false,
    stats: {}, statAt: {}, achievements: {}, best: {}, queue: [], attempts: 0,
    lastSyncAt: null, lastError: null, server: {}, ops: {}, accounts: {},
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Loads anything (old/corrupt/missing) into a valid state without throwing. */
export function normalizeState(raw: unknown): LocalState {
  const s = emptyState();
  if (!isObj(raw)) return s;
  s.connect = raw.connect === true;
  s.linkedUserId = typeof raw.linkedUserId === "string" ? raw.linkedUserId : null;
  s.snapshotFor = typeof raw.snapshotFor === "string" ? raw.snapshotFor : null;
  s.linkDenied = raw.linkDenied === true;
  if (isObj(raw.stats)) for (const [k, v] of Object.entries(raw.stats)) if (finite(v) || typeof v === "string") s.stats[k] = v;
  if (isObj(raw.statAt)) for (const [k, v] of Object.entries(raw.statAt)) if (finite(v)) s.statAt[k] = v;
  if (isObj(raw.achievements)) for (const [k, v] of Object.entries(raw.achievements)) if (finite(v)) s.achievements[k] = v;
  if (isObj(raw.best)) for (const [k, v] of Object.entries(raw.best)) if (isObj(v) && finite(v.value)) s.best[k] = { value: v.value, at: finite(v.at) ? v.at : 0 };
  if (Array.isArray(raw.queue)) s.queue = raw.queue.filter((e) => isObj(e) && typeof e.idem === "string" && typeof e.type === "string" && isObj(e.payload)) as SyncEvent[];
  s.attempts = finite(raw.attempts) ? raw.attempts : 0;
  s.lastSyncAt = finite(raw.lastSyncAt) ? raw.lastSyncAt : null;
  s.lastError = typeof raw.lastError === "string" ? raw.lastError : null;
  if (isObj(raw.server)) for (const [k, v] of Object.entries(raw.server)) if (finite(v) || typeof v === "string") s.server[k] = v;
  if (isObj(raw.ops)) {
    for (const [k, v] of Object.entries(raw.ops)) if (isObj(v) && typeof v.h === "string" && finite(v.at)) s.ops[k] = { h: v.h, at: v.at };
  } else if (Array.isArray(raw.ops)) {
    for (const k of raw.ops) if (typeof k === "string") s.ops[k] = { h: "", at: 0 }; // unpublished draft format
  }
  if (isObj(raw.accounts)) for (const [k, a] of Object.entries(raw.accounts)) {
    if (!isObj(a)) continue;
    const o = emptyAccount();
    if (isObj(a.stats)) for (const [i, v] of Object.entries(a.stats)) if (finite(v) || typeof v === "string") o.stats[i] = v;
    if (isObj(a.statAt)) for (const [i, v] of Object.entries(a.statAt)) if (finite(v)) o.statAt[i] = v;
    if (isObj(a.achievements)) for (const [i, v] of Object.entries(a.achievements)) if (finite(v)) o.achievements[i] = v;
    if (isObj(a.best)) for (const [i, v] of Object.entries(a.best)) if (isObj(v) && finite(v.value)) o.best[i] = { value: v.value, at: finite(v.at) ? v.at : 0 };
    o.importedAt = finite(a.importedAt) ? a.importedAt : null;
    s.accounts[k] = o;
  }
  return s;
}

/**
 * Conflict rule for one stat. `incoming` is a delta for sum/count and an absolute value otherwise.
 * Returns the new value, or undefined when nothing changes / the input is invalid.
 */
export function mergeStat(def: StatDef, current: StatValue | undefined, incoming: StatValue, opts: { at?: number; prevAt?: number; asTotal?: boolean } = {}): StatValue | undefined {
  if (def.agg === "latest") {
    if (def.type === "string" ? typeof incoming !== "string" : !finite(incoming)) return undefined;
    if (opts.prevAt != null && opts.at != null && opts.at < opts.prevAt) return undefined; // older write loses
    return incoming;
  }
  if (!finite(incoming)) return undefined;
  const cur = finite(current) ? current : 0;
  let next: number;
  switch (def.agg) {
    case "sum":
    case "count":
      if (opts.asTotal) next = Math.max(cur, incoming); // backfill/import of totals: never double count
      else {
        if (incoming < 0) return undefined; // totals never go down
        next = cur + (def.maxDelta != null ? Math.min(incoming, def.maxDelta) : incoming);
      }
      break;
    case "max":
      next = current === undefined ? incoming : Math.max(cur, incoming);
      break;
    case "min":
      next = current === undefined ? incoming : Math.min(cur, incoming);
      break;
    default:
      return undefined;
  }
  if (def.max != null) next = Math.min(next, def.max);
  return next === current ? undefined : next;
}

/** Applies a stat report to local state. Returns true if it was valid (even if the value did not change). */
export function applyStat(s: LocalState, m: GameManifest, id: string, value: StatValue, at: number, asTotal = false): boolean {
  const def = findStat(m, id);
  if (!def) return false;
  if (def.agg !== "latest" && !finite(value)) return false;
  const next = mergeStat(def, s.stats[id], value, { at, prevAt: s.statAt[id], asTotal });
  if (next !== undefined) {
    s.stats[id] = next;
    if (def.agg === "latest") s.statAt[id] = at;
  }
  return true;
}

/** Keeps the best score per leaderboard. Returns "best" if it is a new personal best, "ok" if valid, "invalid". */
export function applyScore(s: LocalState, m: GameManifest, lb: string, value: number, at: number): "best" | "ok" | "invalid" {
  const def = findBoard(m, lb);
  if (!def || !finite(value)) return "invalid";
  if ((def.min != null && value < def.min) || (def.max != null && value > def.max)) return "invalid";
  const cur = s.best[lb];
  const better = !cur || (def.sort === "desc" ? value > cur.value : value < cur.value);
  if (better) s.best[lb] = { value, at };
  return better ? "best" : "ok";
}

/** Union rule for achievements: once unlocked, always unlocked; the earliest time wins. */
export function applyAchievement(s: LocalState, m: GameManifest, id: string, at: number): boolean {
  if (!findAchievement(m, id)) return false;
  const cur = s.achievements[id];
  if (cur != null && cur <= at) return false;
  s.achievements[id] = at;
  return cur == null;
}

/** Stat-rule achievements evaluated locally (the server does the same). Returns new unlocks. */
export function evaluateRules(s: LocalState, m: GameManifest, at: number): string[] {
  const fresh: string[] = [];
  for (const a of m.achievements ?? []) {
    if (s.achievements[a.id] != null || !("stat" in a.rule)) continue;
    const v = s.stats[a.rule.stat];
    if (finite(v) && v >= a.rule.gte) { s.achievements[a.id] = at; fresh.push(a.id); }
  }
  return fresh;
}

export function mergeAchievementMaps(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) if (out[k] == null || v < out[k]) out[k] = v;
  return out;
}

/**
 * Progress snapshot used for backfill when linking (the server merges with max/union rules).
 * `pending`: sum/count deltas still queued for the same account. They are subtracted from the totals, so the
 * snapshot carries only progress that no queued event will send (played before the SDK, before 0.2.0, or imported):
 * max(server, local - pending) + pending never counts a delta twice and never loses one.
 */
/**
 * Values the snapshot must leave out because they may come from results that belong to another account or to no
 * account yet (SDK 0.2.2): queued events not owned by the snapshot's account.
 * - `since`: client time of the oldest such event; achievements unlocked and personal bests set at or after it are
 *   left out (they reach their own account with those events, or with a later snapshot once nothing foreign waits);
 * - `stats` / `boards`: non-additive stats and leaderboards those events touch are left out.
 * Additive stats need no exclusion: every queued delta is subtracted (see pendingDeltas(…, null, …, true)).
 */
export interface SnapshotExclusions { since: number | null; stats: Set<string>; boards: Set<string> }

export function snapshotPayload(s: LocalState, m?: GameManifest, pending: Record<string, number> = {}, ex?: SnapshotExclusions): Extract<SyncEvent, { type: "snapshot" }>["payload"] {
  const since = ex?.since ?? null;
  const best: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.best)) {
    if (ex && (ex.boards.has(k) || (since != null && v.at >= since))) continue;
    best[k] = v.value;
  }
  const stats: Record<string, StatValue> = {};
  const statAt: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.stats)) {
    const def = m ? findStat(m, k) : undefined;
    if (def && (def.agg === "sum" || def.agg === "count") && finite(v)) stats[k] = Math.max(0, v - (pending[k] ?? 0));
    else if (ex?.stats.has(k)) continue;
    else stats[k] = v;
    if (s.statAt[k] != null) statAt[k] = s.statAt[k];
  }
  const achievements: Record<string, number> = {};
  for (const [k, t] of Object.entries(s.achievements)) if (since == null || t < since) achievements[k] = t;
  return Object.keys(statAt).length
    ? { stats, achievements, best, statAt }
    : { stats, achievements, best };
}

/** The part of LocalState the stat/score/achievement rules touch, for one account's attributed progress. */
function asState(a: AccountProgress): LocalState {
  return a as unknown as LocalState;
}

/** SDK 0.2.3: adds the effect of queued events to the account they belong to (see LocalState.accounts). */
export function attributeEvents(s: LocalState, m: GameManifest, key: string, events: SyncEvent[]): void {
  const a = (s.accounts[key] ??= emptyAccount());
  for (const e of events) {
    if (e.type === "stat") applyStat(asState(a), m, e.payload.id, e.payload.value, e.at);
    else if (e.type === "score") applyScore(asState(a), m, e.payload.lb, e.payload.value, e.at);
    else if (e.type === "achievement") applyAchievement(asState(a), m, e.payload.id, Number.isFinite(e.payload.unlockedAt) ? e.payload.unlockedAt : e.at);
  }
}

/** SDK 0.2.3: the player's explicit import of this device's local progress into one account (max / union rules). */
export function importIntoAccount(s: LocalState, m: GameManifest, key: string, at: number): void {
  const a = (s.accounts[key] ??= emptyAccount());
  for (const [id, v] of Object.entries(s.stats)) applyStat(asState(a), m, id, v, s.statAt[id] ?? at, true);
  for (const [lb, b] of Object.entries(s.best)) applyScore(asState(a), m, lb, b.value, b.at);
  for (const [id, t] of Object.entries(s.achievements)) applyAchievement(asState(a), m, id, t);
  a.importedAt = at;
}

/** Device progress not attributed to this account yet (what an import would add); counts per kind. */
export function importableCounts(s: LocalState, m: GameManifest, key: string | null): { stats: number; best: number; achievements: number } {
  const a = key ? s.accounts[key] : undefined;
  let stats = 0, best = 0, achievements = 0;
  for (const [id, v] of Object.entries(s.stats)) {
    const def = findStat(m, id);
    if (!def) continue;
    const cur = a?.stats[id];
    if (cur === undefined || (finite(v) && finite(cur) && v > cur && def.agg !== "min") || (def.agg === "min" && finite(v) && finite(cur) && v < cur)) stats++;
  }
  for (const [lb, b] of Object.entries(s.best)) if (!a?.best[lb] || a.best[lb].value !== b.value) best++;
  for (const id of Object.keys(s.achievements)) if (a?.achievements[id] == null) achievements++;
  return { stats, best, achievements };
}

/** Snapshot of the progress attributed to one account (SDK 0.2.3). `pending`: that account's queued deltas. */
export function accountSnapshot(a: AccountProgress, m: GameManifest, pending: Record<string, number>): Extract<SyncEvent, { type: "snapshot" }>["payload"] {
  return snapshotPayload(asState(a), m, pending);
}
