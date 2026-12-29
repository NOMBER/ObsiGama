#!/usr/bin/env bash
# UI QA matrix in headless Chrome (not Obsidian): every screen x widths x themes as PNG, plus a layout check
# (no horizontal overflow, all blocks of the page column share one left edge). Usage:
#   bash scripts/ui-harness/qa.sh <out-dir> [shots|check]   (default: shots and check); HEIGHT=2600 for tall pages
# SCREENS / WIDTHS / THEMES / LANGS env vars narrow the matrix. Exit 1 if the check finds a problem.
set -euo pipefail
OUT="${1:-/tmp/obsigama-qa}"; MODE="${2:-all}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCREENS="${SCREENS:-qa-home qa-news qa-news-long qa-news-active qa-library qa-catalog qa-game qa-game-updates qa-game-reviews qa-friends qa-notifications qa-profile qa-profile-level qa-profile-long qa-profile-empty qa-auth qa-offline qa-offline-news}"
WIDTHS="${WIDTHS:-420 760 1280}"
THEMES="${THEMES:-dark light native}"
LANGS="${LANGS:-en}"
CHROME="${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser)}"
mkdir -p "$OUT/.work"
W="$OUT/.work"
cd "$ROOT"
npx esbuild scripts/ui-harness/harness.ts --bundle --format=iife --outfile="$W/harness.js" \
  --alias:obsidian=./test/helpers/fake-obsidian.ts --loader:.webp=dataurl --log-level=warning
node scripts/ui-harness/icons.mjs "${ICONS_DIR:-}" > "$W/icons.js"
cp styles.css "$W/styles.css"
for w in $WIDTHS 360 1600; do sed -e "s/__W__/$w/" scripts/ui-harness/page.html > "$W/page-$w.html"; done
fail=0
for s in $SCREENS; do for lang in $LANGS; do
  suffix=$([ "$lang" = en ] && echo "" || echo "-$lang")
  if [ "$MODE" != check ]; then
    for th in $THEMES; do for w in $WIDTHS; do
      "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars --virtual-time-budget=4000 --window-size="$w,${HEIGHT:-900}" \
        --screenshot="$OUT/${s#qa-}-$th-$w$suffix.png" "file://$W/page-$w.html?s=$s&theme=$th&lang=$lang" >/dev/null 2>&1
    done; done
  fi
  if [ "$MODE" != shots ]; then
    for w in 360 420 760 1280 1600; do
      json=""
      for try in 1 2 3; do   # headless Chrome sometimes returns before the page ran; try again
        json=$("$CHROME" --headless=new --no-sandbox --disable-gpu --virtual-time-budget=5000 --window-size="$w,900" --dump-dom \
          "file://$W/page-$w.html?s=$s&lang=$lang&qa=1" 2>/dev/null | sed -n 's:.*<pre id="qa-out">\(.*\)</pre>.*:\1:p' | sed 's/&gt;/>/g; s/&amp;/\&/g')
        [ -n "$json" ] && break
      done
      if [ -z "$json" ]; then echo "FAIL $s $w $lang: no QA report"; fail=1; continue; fi
      res=$(node -e '
        const r = JSON.parse(process.argv[1]); const probs = [...r.over];
        const ls = Object.values(r.lefts); if (ls.length && Math.max(...ls) - Math.min(...ls) > 1) probs.push("misaligned " + JSON.stringify(r.lefts));
        console.log(probs.join(" | "));' "$json")
      if [ -n "$res" ]; then echo "FAIL $s $w $lang: $res"; fail=1; fi
    done
  fi
done; done
rm -rf "$W"
[ "$MODE" = shots ] || { [ $fail = 0 ] && echo "layout check: ok (no overflow, aligned page column)"; }
exit $fail
