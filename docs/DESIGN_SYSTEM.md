# ObsiGama design system (2.0.0)

Status: **implemented in 2.0.0** (`styles.css`). All CSS is scoped under `.og-hub` (the hub root also keeps the old
`.s-hub` class), uses classes and CSS variables, no `!important`, no inline styles (Obsidian review rules). Dynamic
values (progress width, placeholder hue) use a CSS custom property (`--og-progress`) or fixed classes.

## Palette (from the owner's brief)

| Token | Hex | Role |
|---|---|---|
| `--og-bg` | `#151320` | app background (darkest) |
| `--og-surface` | `#24202E` | cards, panels |
| `--og-surface-2` | `#35274D` | raised / hover / selected surfaces |
| `--og-accent` | `#8250BF` | primary buttons, active tab, progress |
| `--og-accent-soft` | `#BD9BFF` | links, focus ring, highlights on dark |
| `--og-text` | `#F3EFFA` | main text |
| `--og-text-muted` | `#A8A0B7` | secondary text, captions |

Contrast (WCAG 2.1, computed with the relative-luminance formula): `#F3EFFA` on `#151320` 16.2:1, on `#24202E`
14.0:1, on `#35274D` 12.0:1; `#A8A0B7` on `#151320` 7.3:1, on `#24202E` 6.3:1, on `#35274D` 5.4:1 (all AA for body
text); `#F3EFFA` on `#8250BF` 4.8:1 (AA for button text, just above 4.5); `#BD9BFF` on `#151320` 8.1:1.
Never use `#8250BF` as text on the dark backgrounds (3.4:1, fails AA for normal text).

Status colours stay Obsidian's (`--text-error`, `--text-warning`, `--text-success`) so themes keep working.

## Three modes

1. **ObsiGama Dark** (default) – the palette above.
2. **ObsiGama Light** – derived: background `#F3EFFA`, surface `#FFFFFF`, surface-2 `#E9E1F7`, text `#151320`,
   muted `#5E566E` (6.1:1 on the background), accent `#8250BF` (white text on it 5.5:1).
3. **Native** – map the tokens to Obsidian variables, so any community theme works:

```css
/* .og-hub.og-theme-native */
.og-hub {
  --og-bg: var(--background-primary);
  --og-surface: var(--background-secondary);
  --og-surface-2: var(--background-modifier-hover);
  --og-accent: var(--interactive-accent);
  --og-accent-soft: var(--text-accent);
  --og-text: var(--text-normal);
  --og-text-muted: var(--text-muted);
}
.og-hub.og-theme-dark { --og-bg: #151320; --og-surface: #24202E; --og-surface-2: #35274D; --og-accent: #8250BF;
  --og-accent-soft: #BD9BFF; --og-text: #F3EFFA; --og-text-muted: #A8A0B7; }
```

## Scale

- Spacing: 4, 8, 12, 16, 24, 32 px (`--og-space-1` … `--og-space-6`).
- Radius: `var(--radius-s)`, `var(--radius-m)`, `var(--radius-l)` from Obsidian.
- Type: Obsidian's `--font-ui-small`, `--font-ui-medium`, `--font-ui-large`; headings use `--font-semibold`.
- Icons: Lucide through `setIcon` (already used), 16 px in lists, 20 px in navigation.
- Game art: square WebP icons (256 px, < 50 KB); covers later 16:9 WebP (< 150 KB).

Setting: Settings → GAMA Hub → Appearance → Theme (ObsiGama Dark / ObsiGama Light / Obsidian theme). Status
colours stay Obsidian's (`--text-error`, `--text-warning`, `--text-success`) in all three. The default changed from
the draft ("native") to ObsiGama Dark because the brief makes the dark purple palette the brand look; players who
want their community theme pick "Obsidian theme".

## Layout

- Width ≥ 860 px: left navigation with labels (200 px), collapsible to a 56 px icon rail (button at the bottom,
  remembered on the device).
- 560–859 px: icon rail.
- < 560 px (mobile, narrow sidebars): navigation becomes a horizontal strip above the content.
- The width is read with `ResizeObserver` on the view (guarded), not the window, so sidebars work too.

## Components (`src/ui/components.ts`, `src/ui/game-tile.ts`)

| Component | Notes |
|---|---|
| `button`, `iconButton` | async-safe click (errors become a Notice), icon buttons always have `aria-label` |
| `gameArt` / `picture` | trusted image only; letter placeholder with one of 7 hues (`og-hue-1..7`) before load and on error |
| `gameTile` (grid), `gameRow` (list) | art, name, status pill, primary action Play / Enable / Install, favourite and hide toggles (`aria-pressed`) |
| `statusPill`, `pill` | text + icon, never colour only |
| `segmented` | `role=radiogroup`, arrow keys move the choice (grid / list, tabs) |
| `searchField` | debounced, Escape clears, Enter searches now; only the results re-render |
| `select` | labelled native select for sort / filter |
| `banner` | offline, server problem, sync paused, errors with Retry |
| `emptyState`, `skeleton` | every list has an empty state; skeleton while the first data loads |
| `statTile`, `progressBar` | `role=progressbar` with `aria-valuenow`, width through `--og-progress` |
| Navigation | `nav` landmark, roving tabindex, ↑/↓/Home/End, `aria-current="page"` |
| Top bar | back, page title (`h1`, focused after navigation), refresh, notification bell, Stage I account menu |

No Steam (or other store) assets, names or layouts are copied; icons are Lucide through `setIcon`.

## Accessibility

Visible focus ring (`--og-accent-soft`, 2 px), all icon buttons with `aria-label`, no information by colour only,
respect `prefers-reduced-motion` (animations exist only under `no-preference`; `reduce` sets durations to 0),
hit targets ≥ 32 px on mobile. Page title gets focus after navigation so screen readers announce the new screen.
