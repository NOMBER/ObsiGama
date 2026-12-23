// OBSIGAMA ribbon icon: the brand crystal (assets/logo-emblem.png) reduced to one color for Obsidian's ribbon and tab
// headers. Obsidian icon format: content of a 0 0 100 100 SVG, drawn with currentColor so it follows the theme.
export const RIBBON_ICON_ID = "obsigama-ribbon";

export const RIBBON_ICON_SVG = [
  // crystal outline (tilted gem, as in the emblem)
  '<path d="M52 7 L77 31 L71 77 L44 93 L25 63 L31 25 Z" fill="none" stroke="currentColor" stroke-width="8" stroke-linejoin="round"/>',
  // one facet edge
  '<path d="M52 7 L49 50 L25 63 M49 50 L77 31" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity="0.9"/>',
  // orbit ring
  '<path d="M17 66 C 4 80, 34 86, 90 58" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
  // sparkle
  '<path d="M86 6 L89 14 L97 17 L89 20 L86 28 L83 20 L75 17 L83 14 Z" fill="currentColor"/>',
].join("");
