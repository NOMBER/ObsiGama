# ObsiGama roadmap

Source: the owner's "ObsiGama – Global Platform Evolution" brief (1 Dec 2026). Versions are provisional; each stage
ships as its own Pull Request and, after the owner approves, its own release. Nothing below is merged or released
by an agent on its own.

| # | Stage | Target | Status |
|---|---|---|---|
| I | Reliability & Security | 1.2.0, SDK 0.2.0, migration 7 | **In review** (branch `stage-1-reliability-security`) |
| II | Global Redesign + full offline library | 2.0.0 | Not started |
| III | Game pages, extended catalog, global levels, profiles, achievements | 2.1–2.2 | Not started |
| IV | Leaderboards (periods, friends, modes) and friend challenges | 2.3 | Not started |
| V | Replay (monthly / yearly summaries) | 2.4 | Not started |
| VI | Cloud Saves (experimental) | 2.5 | Design draft: `docs/CLOUD_SAVES.md` |
| VII | Developer Center, moderation, final optimisation | 2.6+ | Not started |

Order (from the brief): Reliability & Security → Redesign and offline library → Game pages and catalog → Levels,
profiles, achievements → Leaderboards and challenges → Replay → Cloud Saves → Developer Center → Optimisation.

## Stage I: Reliability & Security (1.2.0)

- [x] Audit of the hub, SDK, SQL, docs; baseline build and tests recorded (`docs/DEVELOPMENT_STATUS.md`)
- [x] Sync queue: no lost sessions or playtime, no double counting with snapshots, bounded queue, crash-safe state file
- [x] Account / server isolation: per-server session key, per-account links, account-tagged queue, explicit import
- [x] DB / API audit with a new migration (ingest v2, session rollups, avatar URL, launch command, pagination RPCs)
- [x] Launch-command safety, trusted images only, Online / sync off blocks every request
- [x] Offline library (installed games, cached catalog, local stats, recent launches, favourites)
- [x] Request optimisation: TTL + LRU cache, in-flight dedupe, fewer requests per screen, focus-aware notifications
- [x] Built-in server fallback when the custom server fields are invalid (the "Server is not configured" bug)
- [x] README migration order, docs listed in `AGENTS.md`
- [ ] Owner: review the PR, back up, apply migration 7, manual test in a test vault (`docs/TESTING.md`), then release

## Stage II: Global Redesign (2.0.0), main points

Split `src/views/hub-view.ts` into modules (shell/navigation, dashboard, library, catalog, game page, profile, friends,
notifications, shared components) before adding screens. Design tokens from `docs/DESIGN_SYSTEM.md` (ObsiGama Dark,
Light, native Obsidian theme), all CSS scoped under `.s-hub`. Left navigation, dashboard, library grid/list with
favourites, hidden games, search, sort, filters. Localisation (en, ru, auto) with central dictionaries.
The offline library data model from Stage I (`src/offline.ts`, `src/offline-store.ts`) is the base for the new library screen.

## Later stages: notes carried from Stage I

- Replay (V) needs per-day aggregates; Stage I session roll-ups are already grouped per UTC day.
- `ingest_log` and `scores` grow per event; a retention policy must keep idempotency keys longer than the longest
  realistic offline period (see `docs/SUPABASE_BUDGET.md`). No automatic deletion in production without approval.
- Cloud Saves (VI) must measure the real save files of both games first (`docs/CLOUD_SAVES.md`).
