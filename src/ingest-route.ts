// Chooses between ingest_batch_v2 (migration 7) and the 1.1 ingest_batch. Pure, unit-tested.

export interface ServerCaps {
  /** true: ingest_batch_v2 exists; false: it does not (old server); null: not known yet */
  v2: boolean | null;
  /** when v2 was found missing; we look again after RECHECK_MS so a server upgrade is picked up without a restart */
  missingSince: number;
}

export const RECHECK_MS = 30 * 60_000;

export function freshCaps(): ServerCaps {
  return { v2: null, missingSince: 0 };
}

export type RpcCall = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

/** PostgREST answers "function not found" with PGRST202 (HTTP 404). */
export function isMissingFunction(e: unknown): boolean {
  const o = (e ?? {}) as { code?: unknown; status?: unknown; message?: unknown };
  if (o.code === "PGRST202" || o.code === "42883") return true;
  return typeof o.message === "string" && /could not find the function/i.test(o.message);
}

interface WireLike { idem?: unknown; type?: unknown; payload?: unknown }

/** Events only ingest_batch_v2 understands: run roll-ups and deltas that stand for several runs. */
export function needsV2(e: unknown): boolean {
  const w = (e ?? {}) as WireLike;
  if (w.type === "sessions") return true;
  if (w.type === "stat" && w.payload && typeof w.payload === "object") {
    const n = (w.payload as { n?: unknown }).n;
    return typeof n === "number" && n > 1;
  }
  return false;
}

/**
 * Sends a batch. With an old server, events that need v2 come back as `retry`:
 * SDK 0.2.0 then re-sends them split into single runs, which ingest_batch counts exactly.
 */
export async function routeIngest(
  call: RpcCall, caps: ServerCaps, now: number,
  gameId: string, manifestVersion: number, events: unknown[], client: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (caps.v2 === false && now - caps.missingSince > RECHECK_MS) caps.v2 = null;
  if (caps.v2 !== false) {
    try {
      const data = await call("ingest_batch_v2", { p_game_id: gameId, p_manifest_version: manifestVersion, p_events: events, p_client: client });
      caps.v2 = true;
      return (data ?? {}) as Record<string, unknown>;
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
      caps.v2 = false;
      caps.missingSince = now;
    }
  }
  const retry: { idem: unknown; status: "retry"; reason: string }[] = [];
  const plain: unknown[] = [];
  for (const e of events) {
    if (needsV2(e)) retry.push({ idem: (e as WireLike).idem, status: "retry", reason: "server too old for batched events" });
    else plain.push(e);
  }
  if (!plain.length) return { results: retry, unlocked: [], badges: [], stats: {} };
  const data = ((await call("ingest_batch", { p_game_id: gameId, p_manifest_version: manifestVersion, p_events: plain })) ?? {}) as Record<string, unknown>;
  if (typeof data.error === "string" || !retry.length) return data;
  const results: unknown[] = Array.isArray(data.results) ? (data.results as unknown[]) : [];
  return { ...data, results: [...results, ...retry] };
}
