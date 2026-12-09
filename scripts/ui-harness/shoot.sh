#!/usr/bin/env bash
# Renders the hub in headless Chrome with fake data and saves PNG screenshots. Not an Obsidian test.
# Needs google-chrome and lucide-static icons (optional): ICONS_DIR=/path/to/lucide-static/icons
set -euo pipefail
OUT="${1:-/tmp/obsigama-shots}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$OUT"
cd "$ROOT"
npx esbuild scripts/ui-harness/harness.ts --bundle --format=iife --outfile="$OUT/harness.js" \
  --alias:obsidian=./test/helpers/fake-obsidian.ts --loader:.webp=dataurl --log-level=warning
node scripts/ui-harness/icons.mjs "${ICONS_DIR:-}" > "$OUT/icons.js"
shot() { # name width height
  sed -e "s/__W__/$2/" "$ROOT/scripts/ui-harness/page.html" > "$OUT/page-$1.html"
  cp "$ROOT/styles.css" "$OUT/styles.css"
  google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars --virtual-time-budget=4000 \
    --window-size="$2,$3" --screenshot="$OUT/$1.png" "file://$OUT/page-$1.html?s=$1" >/dev/null 2>&1
  echo "$OUT/$1.png"
}
[ "${STAGE4:-}" = 1 ] || for s in home library library-list catalog game game-achievements game-leaderboards game-offline profile profile-level friends light native ru ru-library empty guest offline network-error many-games auth; do shot "$s" 1280 900; done
if [ "${STAGE4:-}" = 1 ]; then
  for s in news-feed news-filters news-library news-v7 news-light news-ru news-offline game-updates game-updates-publisher game-updates-v7 game-about-news game-reviews-friends profile-reviews home-news home-news-v7; do shot "$s" 1280 900; done
  shot news-compact 420 860
  exit 0
fi
shot medium 760 900
shot compact 420 860
