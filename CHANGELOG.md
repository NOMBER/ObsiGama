# Changelog

## 2.0.0-rc (Unreleased — Stage IV-A.7 Release Candidate)

### Fixed
- **Account integrity (SDK 0.2.4):** Account B on a shared device can now independently earn achievements that Account A already unlocked locally (`endRun()` and `unlockAchievement()` check per-account achievement state).
- **Immediate run/profile updates after game sync:** `PlatformApi.submit()` and Library "Sync now" now invalidate cached profile/level/achievement/leaderboard data and refresh open ObsiGama views immediately instead of waiting for the 60 s cache TTL.
- **Profile achievement groups collapse:** Fixed `.og-feed { display: flex }` overriding `[hidden]` so expanded game achievement groups now collapse cleanly on second click, keep independent state per game, preserve open state across rerenders, and keep the "Open game page" button working.
- **Duplicate tooltips:** Removed native `title` attributes where Obsidian's `aria-label` tooltip is already used (Library favorites/hide/sync/settings, Shell navigation, Profile, Game pages).

### Added
- **Library game settings button:** Compact gear button on installed, enabled game tiles and rows to open the plugin's Obsidian settings tab directly (supports HELLVAULT `vault-shards` and Mini Old Games `good-old-games`), with clear notices for missing, disabled, or settings-less plugins.
- **Release Candidate documentation:** Draft release notes, compatibility matrix, installation/upgrade guide, known limitations, and manual acceptance checklist (`docs/RELEASE_NOTES_RC.md`).

## Stage IV-A.6 (SDK 0.2.3)
- Per-account progress isolation (`LocalState.accounts`, `link-choices`, explicit "Import local progress" off by default).
- Custom `obsigama-ribbon` SVG icon.
- Library per-game "Sync now" (`game-sync`), interactive Friends preview in Profile, collapsible achievement groups, readable stat tables with zebra striping.
- Grants hardening SQL draft (`supabase/drafts/20261223100000_grants_hardening.sql`), `docs/TOKEN_STORAGE.md`, `docs/FRIENDS_API_DESIGN.md`.

## Stages I–IV-A (1.2.0 → 2.0.0)
- Stage IV-A: News & community feed, reviews, notifications.
- Stage III: Game pages, catalog, profiles, levels (v8 draft), offline support.
- Stage II: Global UI redesign, RU/EN localisation, themes.
- Stage I: Reliability, security, `ingest_batch_v2` (schema v7), offline queue & roll-ups.
