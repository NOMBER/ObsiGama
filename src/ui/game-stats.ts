// "Your progress" for one game: from the own profile (server, cached) when online and signed in, else from the game's
// own SDK file in this vault. Never invents numbers: missing values are left out, and the source is always shown.
import type { CatalogGame, ProfileGame } from "../backend";
import type { LocalProgress } from "../offline";
import { isStale } from "../session-epoch";
import type { HubCtx } from "./context";

export interface GameProgress {
  source: "account" | "vault";
  runs: number | null;
  playtimeMs: number | null;
  lastPlayedAt: string | number | null;
  achievements: number | null;
  achievementsTotal: number | null;
  /** best scores and other stats, already merged (best first) */
  stats: [string, number | string][];
  /** events waiting in the game to be sent (vault only) */
  pending: number;
}

/** "best_floor" → "Best floor", "maxCombo" → "Max combo". */
export function statLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

export function fromProfile(g: ProfileGame): GameProgress {
  return {
    source: "account",
    runs: g.runs, playtimeMs: g.playtime_ms, lastPlayedAt: g.last_played_at,
    achievements: g.achievements, achievementsTotal: g.achievements_total || null,
    stats: mergeStats(g.best, g.stats), pending: 0,
  };
}

export function fromLocal(p: LocalProgress, lastLaunch: number | null): GameProgress {
  const runs = typeof p.stats.runs === "number" ? p.stats.runs : null;
  const rest = { ...p.stats };
  delete rest.runs;
  return {
    source: "vault",
    runs, playtimeMs: null, lastPlayedAt: lastLaunch,
    achievements: p.achievements, achievementsTotal: null,
    stats: mergeStats(null, rest), pending: p.pending,
  };
}

function mergeStats(best: Record<string, number> | null, stats: Record<string, number | string> | null): [string, number | string][] {
  const out = new Map<string, number | string>();
  for (const [k, v] of Object.entries(best ?? {})) out.set(k, v);
  for (const [k, v] of Object.entries(stats ?? {})) if (!out.has(k)) out.set(k, v);
  return [...out.entries()].slice(0, 12);
}

export async function loadGameProgress(ctx: HubCtx, g: CatalogGame, online: boolean): Promise<GameProgress | null> {
  if (online && ctx.status().signedIn) {
    try {
      const p = await ctx.data.myProfile();
      const pg = p?.games?.find((x) => x.game_id === g.id);
      if (pg) return fromProfile(pg);
    } catch (e) { if (isStale(e)) throw e; }
  }
  if (!g.plugin_id || !ctx.pluginState(g.plugin_id).installed) return null;
  const local = (await ctx.data.localProgress([g], () => true))[g.id];
  if (!local) return null;
  const recent = ctx.prefs.scope(ctx.scopeKey()).recent[g.id] ?? null;
  return fromLocal(local, recent);
}
