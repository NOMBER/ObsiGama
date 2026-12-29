# ObsiGama design system (draft for Stage II)

Status: **draft**. Stage I changed no visual design except a warning banner (`.s-warn`). Stage II (2.0.0) builds the
redesign on these tokens. All CSS stays scoped under `.s-hub`, uses classes and CSS variables, no `!important`,
no inline styles (Obsidian review rules).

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

1. **ObsiGama Dark** – the palette above, opt-in in settings.
2. **ObsiGama Light** – derived: background `#F3EFFA`, surface `#FFFFFF`, surface-2 `#E9E1F7`, text `#151320`,
   muted `#5E566E` (6.1:1 on the background), accent `#8250BF` (white text on it 5.5:1).
3. **Native** (default) – map the tokens to Obsidian variables, so any community theme works:

```css
.s-hub {
  --og-bg: var(--background-primary);
  --og-surface: var(--background-secondary);
  --og-surface-2: var(--background-modifier-hover);
  --og-accent: var(--interactive-accent);
  --og-accent-soft: var(--text-accent);
  --og-text: var(--text-normal);
  --og-text-muted: var(--text-muted);
}
.s-hub.og-theme-dark { --og-bg: #151320; --og-surface: #24202E; --og-surface-2: #35274D; --og-accent: #8250BF;
  --og-accent-soft: #BD9BFF; --og-text: #F3EFFA; --og-text-muted: #A8A0B7; }
```

## Scale

- Spacing: 4, 8, 12, 16, 24, 32 px (`--og-space-1` … `--og-space-6`).
- Radius: `var(--radius-s)`, `var(--radius-m)`, `var(--radius-l)` from Obsidian.
- Type: Obsidian's `--font-ui-small`, `--font-ui-medium`, `--font-ui-large`; headings use `--font-semibold`.
- Icons: Lucide through `setIcon` (already used), 16 px in lists, 20 px in navigation.
- Game art: square WebP icons (256 px, < 50 KB); covers later 16:9 WebP (< 150 KB).

## Components to build in Stage II

Left navigation, dashboard cards, game tile (icon, name, status, Play), library grid/list toggle, filter chips,
search field, empty states, offline banner (`.s-warn` today), toast-like inline confirmations, review card,
friend row, notification menu. Every component must render without network images (letter placeholder).

## Accessibility

Visible focus ring (`--og-accent-soft`, 2 px), all icon buttons with `aria-label`, no information by colour only,
respect `prefers-reduced-motion`, hit targets ≥ 32 px on mobile.
