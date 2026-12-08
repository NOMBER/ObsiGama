// Global XP and levels (design for Stage III, server part in the draft migration v8, not applied anywhere).
// XP is derived from data the server already keeps de-duplicated (library roll-ups, unlocked achievements, badges),
// so replaying a batch, a lost answer or a resend can never add XP twice: there is no separate XP ledger to double.
// The same rules live in SQL (supabase/drafts/20261208100000_v8_levels.sql, public.level_of / public.player_xp);
// test/levels.test.ts and supabase/tests/v8_levels.sql check both against the same numbers.

export const XP_RULES = {
  /** XP per counted run, at most RUN_CAP runs per game */
  perRun: 5,
  runCap: 1000,
  /** XP per full minute played, at most MINUTE_CAP minutes (100 h) per game */
  perMinute: 1,
  minuteCap: 6000,
  perAchievement: 50,
  perBadge: 100,
  maxLevel: 100,
} as const;

export interface XpInput {
  games: { runs: number; playtime_ms: number }[];
  achievements: number;
  badges: number;
}

const n0 = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function xpFrom(input: XpInput): number {
  let xp = 0;
  for (const g of input.games) {
    xp += Math.min(n0(g.runs), XP_RULES.runCap) * XP_RULES.perRun;
    xp += Math.min(Math.floor(n0(g.playtime_ms) / 60_000), XP_RULES.minuteCap) * XP_RULES.perMinute;
  }
  return xp + n0(input.achievements) * XP_RULES.perAchievement + n0(input.badges) * XP_RULES.perBadge;
}

/** Total XP needed to reach `level` (level 1 = 0 XP, 2 = 100, 3 = 300, 4 = 600, …: 50 · L · (L − 1)). */
export function xpForLevel(level: number): number {
  const l = Math.max(1, Math.min(Math.floor(level), XP_RULES.maxLevel));
  return 50 * l * (l - 1);
}

export interface LevelInfo { xp: number; level: number; into: number; need: number; max: boolean }

export function levelOf(xpRaw: number): LevelInfo {
  const xp = n0(xpRaw);
  let level = Math.floor((1 + Math.sqrt(1 + (4 * xp) / 50)) / 2);
  // float safety: step to the exact level
  while (level > 1 && xpForLevel(level) > xp) level--;
  while (level < XP_RULES.maxLevel && xpForLevel(level + 1) <= xp) level++;
  level = Math.max(1, Math.min(level, XP_RULES.maxLevel));
  const max = level >= XP_RULES.maxLevel;
  const base = xpForLevel(level);
  return { xp, level, into: xp - base, need: max ? 0 : xpForLevel(level + 1) - base, max };
}

/** What the server sends from get_levels (draft v8); anything malformed is dropped, never guessed. */
export interface ServerLevel { id: string; xp: number; level: number }

export function parseLevels(raw: unknown): Map<string, LevelInfo> {
  const out = new Map<string, LevelInfo>();
  if (!Array.isArray(raw)) return out;
  for (const r of raw as unknown[]) {
    const o = r as Partial<ServerLevel> | null;
    if (!o || typeof o.id !== "string" || typeof o.xp !== "number" || !Number.isFinite(o.xp)) continue;
    out.set(o.id, levelOf(o.xp));
  }
  return out;
}
