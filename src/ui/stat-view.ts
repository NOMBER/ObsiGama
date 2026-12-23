// Per-game statistics shown as a compact grid of a few key numbers plus a "More" disclosure with everything else.
// Labels: the game's own stat names from its manifest (stat_defs.name) when known, else a readable form of the raw
// key. Values are only formatted, never invented: an empty value is shown as "—", nothing is dropped.
import { t } from "../i18n";
import { fmtDuration, fmtNumber } from "./components";
import { statLabel } from "./game-stats";
import { MANIFEST_FLAG_LABELS } from "./known-stat-labels";

export interface StatEntry { key: string; label: string; value: string; empty: boolean }

/** game_id → stat_id → human-readable name (from stat_defs) */
export type StatNames = Map<string, Map<string, string>>;

const KEY_HINT = /(^|[._-])(best|max|high|record|top|wins?|floor|kills?|score)([._-]|$)/i;

export function formatStat(key: string, v: unknown): { value: string; empty: boolean } {
  if (v === null || v === undefined || v === "") return { value: "—", empty: true };
  if (typeof v === "number" && Number.isFinite(v)) return { value: /(^|[._])(playtime|time|duration)?_?ms$/i.test(key) ? fmtDuration(v) : fmtNumber(v), empty: false };
  if (typeof v === "boolean") return { value: v ? t("stat.yes") : t("stat.no"), empty: false };
  if (typeof v === "string") return { value: v, empty: false };
  return { value: JSON.stringify(v), empty: false };
}

/**
 * All stats of one game in display order: best scores first, then keys that look like records / wins, then the
 * rest in their original order. `skip` lists keys already shown elsewhere with the same value (runs, play time).
 */
export function statEntries(best: Record<string, unknown> | null, stats: Record<string, unknown> | null,
  names: Map<string, string> | undefined, skip: Record<string, unknown> = {}, gameId?: string): StatEntry[] {
  const flags = (gameId && MANIFEST_FLAG_LABELS[gameId]) || {};
  const seen = new Map<string, unknown>();
  for (const [k, v] of Object.entries(best ?? {})) seen.set(k, v);
  for (const [k, v] of Object.entries(stats ?? {})) if (!seen.has(k)) seen.set(k, v);
  const bestKeys = new Set(Object.keys(best ?? {}));
  const all = [...seen.entries()].filter(([k, v]) => !(k in skip && skip[k] === v));
  const rank = (k: string) => (bestKeys.has(k) ? 0 : KEY_HINT.test(k) ? 1 : 2);
  return all.map(([k, v], i) => ({ k, v, i, r: rank(k) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ k, v }) => ({ key: k, label: names?.get(k) || flags[k] || statLabel(k), ...formatStat(k, v) }));
}

/** First `n` non-empty entries go to the grid; everything else (empty values included) to "More". */
export function splitStats(entries: StatEntry[], n = 4): { key: StatEntry[]; rest: StatEntry[] } {
  const key: StatEntry[] = [];
  const rest: StatEntry[] = [];
  for (const e of entries) (key.length < n && !e.empty ? key : rest).push(e);
  return { key, rest };
}

export function renderStats(parent: HTMLElement, entries: StatEntry[], n = 4): void {
  if (!entries.length) return;
  const { key, rest } = splitStats(entries, n);
  if (key.length) {
    const grid = parent.createEl("dl", { cls: "og-stat-grid" });
    for (const e of key) {
      const cell = grid.createDiv({ cls: "og-stat-cell" });
      cell.createEl("dt", { cls: "og-stat-label", text: e.label, attr: { title: e.label } });
      cell.createEl("dd", { cls: "og-stat-value", text: e.value });
    }
  }
  if (rest.length) {
    const more = parent.createEl("details", { cls: "og-stat-more" });
    more.createEl("summary", { text: key.length ? t("stat.more", { n: rest.length }) : t("stat.all", { n: rest.length }) });
    const dl = more.createEl("dl", { cls: "og-stat-list og-zebra" });
    for (const e of rest) {
      const row = dl.createDiv({ cls: "og-stat-row" + (e.empty ? " is-empty" : "") });
      row.createEl("dt", { text: e.label });
      row.createEl("dd", { text: e.value });
    }
  }
}
