// Stage IV-A.5 (A3): three honest states for "has this player played this game?". A game can have progress that was
// imported (a snapshot of earlier local stats, or achievements) without a single recorded session; then it must not
// say "not played yet".

export type PlayState = "sessions" | "history" | "never";

export interface PlayFacts {
  lastPlayedAt?: string | number | null;
  runs?: number | null;
  achievements?: number | null;
  playtimeMs?: number | null;
  /** any stat or best score value */
  stats?: Record<string, unknown> | null;
  best?: Record<string, unknown> | null;
}

const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
const hasValues = (o: Record<string, unknown> | null | undefined) => !!o && Object.values(o).some((v) => pos(v) || (typeof v === "string" && v.trim() !== ""));

export function playState(f: PlayFacts): PlayState {
  if (f.lastPlayedAt) return "sessions";
  if (pos(f.runs) || pos(f.achievements) || pos(f.playtimeMs) || hasValues(f.stats) || hasValues(f.best)) return "history";
  return "never";
}
