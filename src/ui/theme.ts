// Hub themes. "dark" (default) and "light" are the ObsiGama brand palettes from docs/DESIGN_SYSTEM.md; "native" maps
// the ObsiGama tokens to the active Obsidian theme (works with any community theme). Only a class on the hub root changes.

export type ThemeSetting = "native" | "dark" | "light";
export const THEMES: readonly ThemeSetting[] = ["native", "dark", "light"];

export function normalizeTheme(v: unknown): ThemeSetting {
  return v === "native" || v === "light" ? v : "dark";
}

export function themeClass(t: ThemeSetting): string {
  return `og-theme-${t}`;
}

export function applyTheme(el: HTMLElement, t: ThemeSetting): void {
  for (const x of THEMES) el.toggleClass(themeClass(x), x === t);
}
