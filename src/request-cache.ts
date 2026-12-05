// In-memory cache for hub reads: TTL, a size cap (least recently used goes first), one request per key at a time,
// and a scope (server + account) so data of one account is never shown to another. Pure, unit-tested.

export interface CacheOptions {
  ttlMs: number;
  max: number;
  now?: () => number;
}

interface Entry { at: number; ttl: number; data: unknown }

export class RequestCache {
  private entries = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private scopeKey = "";
  private epoch = 0;
  /** bumped by invalidate(); a load started under an older generation of its key never writes its result */
  private keyGen = new Map<string, number>();
  private now: () => number;

  constructor(private opts: CacheOptions) {
    this.now = opts.now ?? (() => Date.now());
  }

  /** Switching server or account drops everything (and makes running loads unable to fill the cache). */
  scope(key: string): void {
    if (key === this.scopeKey) return;
    this.scopeKey = key;
    this.clear();
  }

  async get<T>(key: string, load: () => Promise<T>, ttlMs = this.opts.ttlMs): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < hit.ttl) {
      this.entries.delete(key);
      this.entries.set(key, hit); // most recently used last
      return hit.data as T;
    }
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const epoch = this.epoch, gen = this.keyGen.get(key) ?? 0;
    const p = load().then((data) => {
      if (epoch === this.epoch && gen === (this.keyGen.get(key) ?? 0)) this.put(key, data, ttlMs);
      return data;
    }).finally(() => {
      if (this.inflight.get(key) === p) this.inflight.delete(key);
    });
    this.inflight.set(key, p);
    return p;
  }

  /** The cached value even if it is stale (for showing something while offline), or undefined. */
  peek<T>(key: string): T | undefined {
    return this.entries.get(key)?.data as T | undefined;
  }

  put(key: string, data: unknown, ttlMs = this.opts.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { at: this.now(), ttl: ttlMs, data });
    while (this.entries.size > this.opts.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** Drops every key that starts with `prefix` (or everything). */
  invalidate(prefix?: string): void {
    if (!prefix) return this.clear();
    for (const k of [...this.entries.keys()]) if (k.startsWith(prefix)) this.entries.delete(k);
    for (const k of [...this.inflight.keys()]) {
      if (!k.startsWith(prefix)) continue;
      this.inflight.delete(k);
      this.keyGen.set(k, (this.keyGen.get(k) ?? 0) + 1); // the running load must not write back stale data
    }
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
    this.keyGen.clear(); // the epoch bump already stops every running load
    this.epoch++;
  }

  get size(): number {
    return this.entries.size;
  }
}
