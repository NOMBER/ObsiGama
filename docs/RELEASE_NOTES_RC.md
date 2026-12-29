# ObsiGama 2.0.0 — Release Candidate Notes (DRAFT, not a public release)

> **Status:** Release Candidate in Draft PRs. Not merged to `main`, not published to GitHub Releases or Obsidian Community Plugins. Automated tests (unit, DOM, SQL, headless E2E on isolated local Postgres v7) are green; final acceptance requires manual verification in a real Obsidian desktop window.

## Compatibility matrix

| Plugin | Plugin ID | Version | `minAppVersion` | Bundled SDK | Desktop only |
|---|---|---|---|---|---|
| **ObsiGama** (GAMA Hub) | `obsigama` | `2.0.0` | `1.8.7` | `0.2.4` | No |
| **HELLVAULT** | `vault-shards` | `1.2.0` | `1.4.0` | `0.2.4` | Yes |
| **Mini Old Games** | `good-old-games` | `1.2.0` | `1.0.0` | `0.2.4` | No |

- Server schema: **v7** (`supabase/migrations/*`). Drafts `v8_levels`, `v9_news_community`, and `20261223100000_grants_hardening` are **not** applied to production.

## What's new in this Release Candidate (IV-A.6 + IV-A.7)

- **Account integrity (SDK 0.2.4):**
  - Allowing a game for a new account no longer uploads another account's device progress.
  - Importing local progress is a separate explicit action (off by default).
  - Account B on a shared device can independently earn achievements that Account A already earned locally (fixed in both `@obsigama/sdk` 0.2.4 and Mini Old Games).
- **Live run & profile updates:**
  - Finished runs submitted by games and manual "Sync now" clicks invalidate the hub's profile/stats cache immediately so run counters update without waiting for the 60 s cache TTL.
- **ObsiGama UI polish:**
  - Custom `obsigama-ribbon` icon.
  - Achievement groups in Profile expand and collapse independently, preserve state across rerenders, and keep "Open game page".
  - Single tooltip mechanism (`aria-label`) across Library, Profile, Game pages, and navigation (no duplicate native `title` tooltips).
  - Compact gear button on installed games in Library to open the game plugin's Obsidian settings directly.
  - Friends preview in Profile, readable stat tables with zebra striping, per-game "Sync now".
- **HELLVAULT (`1.2.0`):**
  - Visual folder picker ("Browse…" / "Vault folders") in Kill Log Export (uses desktop Electron folder dialog when available, with built-in in-vault picker as fallback/alternative), keeping the in-vault write boundary, manual path input, "Default" button, CSV formula neutralisation, and no-overwrite protection.
  - Fixed run time attribution when resuming a saved run after restart via Escape (`Game.resume()`).
- **Mini Old Games (`1.2.0`):**
  - Per-account achievement evaluation so Account B can earn achievements independently on a shared device.
  - Honest aggregate sync status on the Achievements tab.

## Manual installation & upgrade instructions (RC ZIPs)

1. **Back up** your vault (or test on a copy of your vault first).
2. Download the three RC ZIP artifacts (ObsiGama, HELLVAULT, Mini Old Games) and verify their SHA-256 digests.
3. For each plugin folder under `<vault>/.obsidian/plugins/<plugin-id>/` (`obsigama`, `vault-shards`, `good-old-games`):
   - **Clean install:** create the folder and extract `main.js`, `manifest.json`, `styles.css`.
   - **Upgrade existing install:** replace **only** `main.js`, `manifest.json`, `styles.css`. Do **not** delete `data.json`, `obsigama-sync.json`, `obsigama-runs.json`, `obsigama-sessions.json`, or the `kills/` archive.
4. Reload Obsidian (or disable and re-enable the plugins in *Settings → Community plugins*).

## Known limitations

- **Medium:** Games still on SDK ≤ 0.2.2 paired with the new hub still send device-wide totals on consent (upgrade games to SDK 0.2.4).
- **Low:** Server schema v7 has no separate run outcome field (`victory`/`defeat`/`abandoned`) and caps friend lists at 50 entries.
- **Low:** HELLVAULT Kill Log export writes only inside the vault (external folders are rejected intentionally for safety).
- **Low:** Session token is stored in plain JSON in `<vault>/.obsidian/plugins/obsigama/data.json` (standard Obsidian plugin storage; documented in `docs/TOKEN_STORAGE.md`).
- **Low:** Two dev-only npm audit advisories remain deferred in ObsiGama (`minimatch` 9.0.9 via `eslint-plugin-n`/`obsidianmd` and `jsdom`/`parse5`), requiring major dev-tooling upgrades; neither is bundled into production `main.js`.
- **Info:** Headless Chrome layout check in CI occasionally flakes on narrow widths (passes locally and on rerun); thresholds were not lowered.

## Short final manual acceptance checklist (real Obsidian)

1. **Upgrade safety:** Replace only `main.js`, `manifest.json`, `styles.css` on a vault copy; confirm existing saves, Kill Log history, and settings are intact.
2. **Achievement groups (1.1):** Open Profile → *Show all* → expand a game group → click again to collapse; verify arrow direction, independent groups, and *Open game page*.
3. **Tooltips (1.2):** Hover over Favorite, Hide, Settings (gear), Sync, and Nav buttons — exactly one tooltip appears.
4. **Game settings (1.3):** Click the gear button on HELLVAULT and Mini Old Games in Library — opens their Obsidian settings tabs.
5. **HELLVAULT export (2.1):** Open Kill Log → *Export…* → test *Browse…* (folder inside vault succeeds; outside vault is refused), *Vault folders*, manual input, *Default*, and exporting twice on the same day (creates a second file, never overwrites).
6. **HELLVAULT runs (2.2):** Complete a Story run and an Arena run (plus an offline run → reconnect → sync); switch to ObsiGama Profile/Library and confirm the run counter increments immediately by +1 per finished run.
7. **Mini Old Games account isolation (3):** On a vault copy with Account A's progress, sign in as test Account B without importing: B has 0 records/achievements before playing, and after 1 Snake game B independently earns `First steps` (`first`) without inheriting A's records or `s10`.
