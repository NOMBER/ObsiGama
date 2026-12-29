// Offline sync queue. Pure functions, no timers, no I/O.
//
// Guarantees (SDK 0.2.0; 0.2.1 adds operation ids, see `ops` in QueueMeta):
// - Nothing that counts (runs, playtime, sum/count deltas) is ever dropped. When the queue gets long, unsent events
//   are rolled up (runs per client day, deltas per stat with a run count `n`), never discarded.
// - Every event keeps its idempotency key once it was handed to the hub (`sent`), so a lost response is retried
//   safely: the server answers "duplicate" if it already applied it.
// - A snapshot never replaces delta events. Its sum/count totals exclude what the queued deltas will add, and it is
//   placed after events that were sent but not acknowledged, so the server's max() merge cannot double count.

import type { EventResult, QueueMeta, StatValue, SyncEvent, WireEvent } from "./protocol";

export const MAX_QUEUE = 2000;
export const MAX_BATCH = 200;
/** Above this length unsent events are rolled up (see relieve()). */
export const ROLLUP_AT = 500;
/** Largest run count one event may carry (the server enforces the same bound). */
export const MAX_RUNS_PER_EVENT = 100_000;

let counter = 0;
/** Time-sortable unique id (ULID-like, base36). Idempotency key for one event. */
export function newIdem(now: number = Date.now(), rand: () => number = Math.random): string {
  counter = (counter + 1) % 1296;
  const r = Math.floor(rand() * 36 ** 8).toString(36).padStart(8, "0");
  return now.toString(36).padStart(9, "0") + counter.toString(36).padStart(2, "0") + r;
}

/**
 * Adds events. Returns true when the queue is above `max` even after the caller's roll-up; the SDK then rolls up
 * with relieve(). Kept for API compatibility: it no longer drops anything.
 */
export function enqueue(q: SyncEvent[], events: SyncEvent[], max = MAX_QUEUE): boolean {
  q.push(...events);
  return q.length > max;
}

/** Per-event cap the server applies to sum/count deltas when a stat declares no maxDelta. */
export const SERVER_DEFAULT_MAX_DELTA = 1_000_000;

/** What the queue functions need to know about the game's manifest. */
export interface QueueRules {
  /** false: not a sum/count stat (never merged); otherwise the server's per-run cap for one delta */
  mergeCap(id: string): number | false;
  agg?(id: string): "sum" | "count" | "max" | "min" | "latest" | undefined;
  boardSort?(lb: string): "asc" | "desc" | undefined;
}

/** Union of the operation ids two merged events carry (SDK 0.2.1), so an operation counts as pending until sent. */
function opsOf(a: SyncEvent, b: SyncEvent): { ops?: string[] } {
  if (!a.ops?.length && !b.ops?.length) return {};
  return { ops: [...new Set([...(a.ops ?? []), ...(b.ops ?? [])])] };
}

const runs = (e: SyncEvent): number => (e.type === "stat" ? Math.max(1, Math.floor(e.payload.n ?? 1)) : 1);

/**
 * Merges never-sent sum/count deltas of the same stat and account, as long as the merged value stays within the
 * per-event cap (so it is exact even for servers that apply the cap per event). Only unsent events are merged,
 * so an event whose response got lost is never re-sent under a new key.
 * `mergeCap(id)`: false = never merge, true = no cap, number = cap.
 */
export function compact(q: SyncEvent[], mergeCap: (id: string) => number | boolean): SyncEvent[] {
  const out: SyncEvent[] = [];
  const open = new Map<string, number>(); // acct|stat -> index in out of an unsent delta that can still grow
  for (const e of q) {
    if (!e.sent && e.type === "stat" && typeof e.payload.value === "number") {
      const c = mergeCap(e.payload.id);
      const cap = c === true ? Infinity : c === false ? 0 : c;
      if (cap > 0) {
        const key = `${e.acct ?? ""}|${e.payload.id}`;
        const i = open.get(key);
        if (i != null) {
          const prev = out[i] as Extract<SyncEvent, { type: "stat" }>;
          const sum = (prev.payload.value as number) + e.payload.value;
          if (sum <= cap) {
            out[i] = { ...prev, ...opsOf(prev, e), at: e.at, payload: { id: prev.payload.id, value: sum, n: runs(prev) + runs(e) } };
            continue;
          }
        }
        if (e.payload.value < cap) open.set(key, out.length);
        else open.delete(key);
      }
    }
    out.push(e);
  }
  return out;
}

function utcDay(at: number): string {
  const d = new Date(Number.isFinite(at) ? at : 0);
  return Number.isNaN(d.getTime()) ? "1970-01-01" : d.toISOString().slice(0, 10);
}

/**
 * Keeps a long queue small without losing anything that counts. Only unsent events are touched.
 * 1. runs (`session`/`sessions`) are rolled up per account and client day: count, total and longest duration;
 * 2. sum/count deltas are merged per account and stat into one event with a run count `n`
 *    (value <= n * cap, which is what the server allows for n runs);
 * 3. max/min stats and scores keep the best unsent value, `latest` stats the newest, achievements the earliest;
 * 4. if that is still above `max`, runs are rolled up per account regardless of the day.
 * Returns the new queue and whether anything had to be dropped that only a snapshot can restore (never runs or deltas).
 */
export function relieve(q: SyncEvent[], rules: QueueRules, now: number, max = MAX_QUEUE): { queue: SyncEvent[]; lost: boolean } {
  const pass = (byDay: boolean): SyncEvent[] => {
    const out: (SyncEvent | null)[] = [];
    const slot = new Map<string, number>();
    const put = (key: string, e: SyncEvent, merge: (prev: SyncEvent, e: SyncEvent) => SyncEvent) => {
      const i = slot.get(key);
      if (i == null) { slot.set(key, out.length); out.push(e); return; }
      const prev = out[i]!;
      const m = merge(prev, e);
      // the kept event also stands for the operations of the one it replaced (best score, newest value, …)
      out[i] = prev.ops?.length || e.ops?.length ? { ...m, ...opsOf(prev, e) } : m;
    };
    for (const e of q) {
      if (e.sent) { out.push(e); continue; }
      const acct = e.acct ?? "";
      if (e.type === "session" || e.type === "sessions") {
        const count = e.type === "session" ? 1 : e.payload.count;
        const dur = e.type === "session" ? e.payload.durationMs : e.payload.durationMs;
        const longest = e.type === "session" ? e.payload.durationMs : e.payload.longestMs;
        const day = e.type === "session" ? utcDay(e.at) : e.payload.day;
        const roll: SyncEvent = { idem: e.idem, at: e.at, type: "sessions", acct: e.acct ?? null, ...(e.ops ? { ops: e.ops } : {}), payload: { count, durationMs: dur, longestMs: longest, day } };
        put(`s|${acct}|${byDay ? day : ""}`, roll, (prev, cur) => {
          const a = prev as Extract<SyncEvent, { type: "sessions" }>, b = cur as Extract<SyncEvent, { type: "sessions" }>;
          return {
            ...a, ...opsOf(a, b), idem: newIdem(now), at: Math.max(a.at, b.at),
            payload: {
              count: a.payload.count + b.payload.count,
              durationMs: a.payload.durationMs + b.payload.durationMs,
              longestMs: Math.max(a.payload.longestMs, b.payload.longestMs),
              day: a.payload.day <= b.payload.day ? a.payload.day : b.payload.day,
            },
          };
        });
        continue;
      }
      if (e.type === "stat") {
        const id = e.payload.id;
        const agg = rules.agg?.(id);
        const cap = rules.mergeCap(id);
        if (cap !== false && typeof e.payload.value === "number") {
          put(`d|${acct}|${id}`, e, (prev, cur) => {
            const a = prev as Extract<SyncEvent, { type: "stat" }>, b = cur as Extract<SyncEvent, { type: "stat" }>;
            const n = Math.min(runs(a) + runs(b), MAX_RUNS_PER_EVENT);
            // each run was already capped locally; keep the server-side bound value <= n * cap
            const value = Math.min((a.payload.value as number) + (b.payload.value as number), n * cap);
            return { ...a, ...opsOf(a, b), idem: newIdem(now), at: Math.max(a.at, b.at), payload: { id, value, n } };
          });
          continue;
        }
        if (agg === "max" || agg === "min" || agg === "latest") {
          put(`v|${acct}|${id}`, e, (prev, cur) => {
            const a = prev as Extract<SyncEvent, { type: "stat" }>, b = cur as Extract<SyncEvent, { type: "stat" }>;
            if (agg === "latest") return b.at >= a.at ? b : a;
            const av = a.payload.value as number, bv = b.payload.value as number;
            return (agg === "max" ? bv > av : bv < av) ? b : a;
          });
          continue;
        }
      }
      if (e.type === "score") {
        const sort = rules.boardSort?.(e.payload.lb) ?? "desc";
        put(`b|${acct}|${e.payload.lb}`, e, (prev, cur) => {
          const a = prev as Extract<SyncEvent, { type: "score" }>, b = cur as Extract<SyncEvent, { type: "score" }>;
          return (sort === "desc" ? b.payload.value > a.payload.value : b.payload.value < a.payload.value) ? b : a;
        });
        continue;
      }
      if (e.type === "achievement") {
        put(`a|${acct}|${e.payload.id}`, e, (prev, cur) => (cur.at < prev.at ? cur : prev));
        continue;
      }
      if (e.type === "snapshot") {
        put(`snap|${acct}`, e, (_prev, cur) => cur); // a newer snapshot supersedes an unsent older one
        continue;
      }
      out.push(e);
    }
    // a merged sessions roll-up of exactly one run is still a plain session
    return out.filter((e): e is SyncEvent => e != null).map((e) =>
      !e.sent && e.type === "sessions" && e.payload.count === 1
        ? { idem: e.idem, at: e.at, type: "session" as const, acct: e.acct ?? null, ...(e.ops ? { ops: e.ops } : {}), payload: { durationMs: e.payload.durationMs } }
        : e,
    );
  };
  let out = pass(true);
  if (out.length > max) out = pass(false);
  let lost = false;
  if (out.length > max) {
    // practically unreachable (thousands of sent-but-unacknowledged events). Drop the oldest unsent scores and
    // achievements: the next snapshot (best scores, achievements) restores them. Runs and deltas are kept.
    const drop = out.length - max;
    let n = 0;
    out = out.filter((e) => {
      if (n < drop && !e.sent && (e.type === "score" || e.type === "achievement")) { n++; return false; }
      return true;
    });
    lost = n > 0;
  }
  return { queue: out, lost };
}

/** Sum of the queued sum/count deltas per stat that will go to `acct` (unassigned ones included). */
export function pendingDeltas(q: SyncEvent[], acct: string | null, cap: (id: string) => number | false = () => false, allAccounts = false): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of q) {
    if (e.type !== "stat" || typeof e.payload.value !== "number") continue;
    if (!allAccounts && (e.acct ?? null) !== null && e.acct !== acct) continue;
    let v = e.payload.value;
    if (e.mode === "split" && e.total) {
      // acknowledged parts are applied on the server already: parts 0..part-1 carried `cap` each
      const c = cap(e.payload.id);
      v = typeof c === "number" ? Math.max(0, v - c * (e.part ?? 0)) : (v * Math.max(0, e.total - (e.part ?? 0))) / e.total;
    }
    out[e.payload.id] = (out[e.payload.id] ?? 0) + v;
  }
  return out;
}

/**
 * Puts a snapshot into the queue. Events already sent (maybe applied, maybe not) stay in front of it, so that a
 * delta the server has not seen yet is applied before the snapshot's max() merge. Unsent events (runs, deltas,
 * scores, achievements) stay after it; nothing is dropped. An older unsent snapshot for the same account is replaced.
 */
export function insertSnapshot(q: SyncEvent[], snap: SyncEvent): SyncEvent[] {
  const acct = snap.acct ?? null;
  const sent = q.filter((e) => e.sent);
  const rest = q.filter((e) => !e.sent && !(e.type === "snapshot" && (e.acct ?? null) === acct));
  return [...sent, snap, ...rest];
}

/**
 * @deprecated 0.1.x behaviour, kept only so old imports compile. It dropped unsent runs; use insertSnapshot().
 */
export function replaceWithSnapshot(q: SyncEvent[], snap: SyncEvent): SyncEvent[] {
  return insertSnapshot(q, snap);
}

/** Number of per-run events a multi-run event becomes when the hub cannot take it whole. */
export function splitCount(e: SyncEvent, cap: number | false): number {
  if (e.type === "sessions") return Math.max(1, e.payload.count);
  if (e.type === "stat" && typeof e.payload.value === "number" && cap !== false && Number.isFinite(cap) && cap > 0) {
    return Math.max(1, Math.ceil(e.payload.value / cap));
  }
  return 1;
}

function needsSplit(e: SyncEvent, cap: number | false): boolean {
  if (e.type === "sessions") return true;
  return e.type === "stat" && splitCount(e, cap) > 1;
}

function child(e: SyncEvent, i: number, total: number, cap: number | false): WireEvent {
  const idem = `${e.idem}.${i}`;
  if (e.type === "sessions") {
    const base = Math.floor(e.payload.durationMs / total), extra = e.payload.durationMs % total;
    return { idem, at: e.at, type: "session", payload: { durationMs: base + (i < extra ? 1 : 0) } };
  }
  const s = e as Extract<SyncEvent, { type: "stat" }>;
  const c = cap as number, v = s.payload.value as number;
  const value = i < total - 1 ? c : v - c * (total - 1);
  return { idem, at: e.at, type: "stat", payload: { id: s.payload.id, value } };
}

export function toWire(e: SyncEvent): WireEvent {
  const { sent: _s, acct: _a, mode: _m, part: _p, total: _t, ops: _o, ...w } = e;
  return w;
}

/**
 * Takes up to `max` wire events for one request to `acct` and marks their sources as sent.
 * Multi-run events go out whole when the hub supports `batched-events`, otherwise as per-run events with derived
 * keys (`idem.0`, `idem.1`, …). Once an event was split, it stays split (acknowledged parts are never resent).
 */
export function takeBatch(
  q: SyncEvent[],
  max = MAX_BATCH,
  opts: { acct?: string | null; batched?: boolean; cap?: (id: string) => number | false } = {},
): WireEvent[] {
  const out: WireEvent[] = [];
  const cap = (e: SyncEvent) => (e.type === "stat" && opts.cap ? opts.cap(e.payload.id) : false);
  for (const e of q) {
    if (out.length >= max) break;
    if (opts.acct !== undefined && (e.acct ?? null) !== opts.acct) continue;
    const c = cap(e);
    if (e.mode !== "split" && (e.mode === "whole" || !needsSplit(e, c) || opts.batched)) {
      const multi = needsSplit(e, c);
      e.mode = multi ? "whole" : e.mode;
      e.sent = true;
      const w = toWire(e);
      // `n` only matters when the value is above one run's cap; without it every server (and hub) can apply the event
      const p = w.type === "stat" ? (w.payload as { id: string; value: unknown; n?: number }) : null;
      if (!multi && e.mode !== "whole" && p && p.n !== undefined) {
        const { n: _n, ...payload } = p;
        out.push({ ...w, payload } as WireEvent);
      } else out.push(w);
      continue;
    }
    if (e.mode !== "split") { e.mode = "split"; e.total = splitCount(e, c); e.part = 0; }
    e.sent = true;
    for (let i = e.part ?? 0; i < (e.total ?? 1) && out.length < max; i++) out.push(child(e, i, e.total ?? 1, c));
  }
  return out;
}

const FINAL = new Set(["accepted", "duplicate", "rejected", "flagged", "deferred"]);

/**
 * Removes events the server finished with (for split events: advances `part`, removes when all parts are done).
 * A `retry` result means "not applied": the event may be re-shaped on the next send.
 * Returns the queue, the rejected results, and how many results were final (0 = no progress).
 */
export function applyResults(q: SyncEvent[], results: EventResult[]): { queue: SyncEvent[]; rejected: EventResult[]; done: number } {
  const st = new Map(results.map((r) => [r.idem, r.status]));
  let done = 0;
  const out: SyncEvent[] = [];
  for (const e of q) {
    if (e.mode === "split") {
      let part = e.part ?? 0;
      while (part < (e.total ?? 1) && FINAL.has(st.get(`${e.idem}.${part}`) ?? "")) { part++; done++; }
      e.part = part;
      if (part >= (e.total ?? 1)) continue;
      out.push(e);
      continue;
    }
    const s = st.get(e.idem);
    if (s && FINAL.has(s)) { done++; continue; }
    if (s === "retry" && e.mode === "whole") e.mode = undefined;
    out.push(e);
  }
  return { queue: out, rejected: results.filter((r) => r.status === "rejected"), done };
}

/** Retry delay after `attempt` consecutive failures: 30 s, 1 min, 2 min ... capped at 30 min, +-20 % jitter. */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000);
  return Math.round(base * (0.8 + 0.4 * rand()));
}

/** Values a snapshot carries: sum/count stats minus what queued deltas will still add. */
export function snapshotStats(stats: Record<string, StatValue>, pending: Record<string, number>, isDelta: (id: string) => boolean): Record<string, StatValue> {
  const out: Record<string, StatValue> = {};
  for (const [k, v] of Object.entries(stats)) {
    if (isDelta(k) && typeof v === "number") out[k] = Math.max(0, v - (pending[k] ?? 0));
    else out[k] = v;
  }
  return out;
}

export type { QueueMeta };
