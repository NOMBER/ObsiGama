# ObsiGama roadmap

Source: the owner's "ObsiGama – Global Platform Evolution" brief (1 Dec 2026). Versions are provisional; each stage
ships as its own Pull Request and, after the owner approves, its own release. Nothing below is merged or released
by an agent on its own.

| # | Stage | Target | Status |
|---|---|---|---|
| I | Reliability & Security | 1.2.0, SDK 0.2.0, migration 7 | **In review** (branch `stage-1-reliability-security`) |
| II | Global Redesign + full offline library | 2.0.0 | **Draft PR** (branch `stage-2-global-redesign`, depends on PR #1) |
| III | Game pages, extended catalog, global levels, profiles, achievements | 2.1–2.2 | **Draft PR** (branch `stage-3-game-pages-profiles`, depends on the Stage II PR); levels wait for draft migration v8 |
| IV-A | News & community feed (game news, updates, patch notes, reviews) | 2.3 | **Draft PR** (branch `stage-4-news-community`, depends on the Stage III PR); official news waits for draft migration v9 |
| IV | Leaderboards (periods, friends, modes) and friend challenges | 2.3 | All-time boards + friends filter built in Stage III; rest designed (`docs/STAGES_IV_VII.md`) |
| V | Replay (monthly / yearly summaries) | 2.4 | Design (`docs/STAGES_IV_VII.md`) |
| VI | Cloud Saves (experimental) | 2.5 | Design draft: `docs/CLOUD_SAVES.md` |
| VII | Developer Center, moderation, final optimisation | 2.6+ | Design (`docs/STAGES_IV_VII.md`) |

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

## Stage II: Global Redesign (2.0.0)

Branch `stage-2-global-redesign` (from the Stage I branch). Review and merge only after PR #1.

- [x] `src/views/hub-view.ts` split: shell/navigation (`src/ui/shell.ts`), screens (`src/ui/screens/`: dashboard,
      library, catalog, game, profile, friends, notifications, auth), shared components (`src/ui/components.ts`,
      `game-tile.ts`), UI state (`route.ts`, `prefs.ts`), data loading (`data.ts`, `library-data.ts`)
- [x] Design system: ObsiGama Dark (default), Light, Native; tokens, left navigation (wide / rail / compact strip),
      keyboard navigation, focus ring, ARIA, `prefers-reduced-motion`
- [x] Dashboard: greeting, installed quick access, recently played, favourites, library overview, achievements and
      activity when the profile has them, empty states
- [x] Library: grid / list, search, sort, filters, favourites, hidden games, Installed / Not installed statuses,
      Play / Install / Enable, works offline; favourites / hidden / recent stored per account + server
- [x] Catalog: search, sort, filters (all / installed / not installed / in library), paging for large catalogs
- [x] Stage I account menu in the top bar (no second sign-in flow); account switch resets screen, history, search
- [x] English and Russian, automatic from Obsidian's language or chosen in settings; central dictionaries `src/i18n/`
- [x] No new Supabase requests; same caches; screens not shown are not loaded
- [ ] Owner: manual check in Obsidian (`docs/MANUAL_TEST_WINDOWS.md`, section 10), then merge after PR #1

## Stage III: Game pages, catalog, profiles, levels

Branch `stage-3-game-pages-profiles` (from the Stage II branch). Review and merge after the Stage II PR.

- [x] Game page: hero with a cover slot, install status, Play / Install / Enable, "Add to library", details
      (offline, library, sync, plugin id, source), my progress (account or, offline, the game's file in this vault)
- [x] Achievements tab (public list + my unlocks, hidden ones masked), Leaderboards tab (existing all-time boards,
      Everyone / Friends), Reviews tab with a note who can see my review (friends-only rule stays on the server)
- [x] Missing data said plainly (no description, no progress, no achievements, no boards); screenshot slots only
      render when a trusted image exists (no server column yet)
- [x] Catalog: categories only from real metadata (open source = has a repository, connected = linked in this vault),
      "Recently played" sort
- [x] Profiles: showcase (most played), playtime and badge tiles, level card, privacy settings (existing RPCs)
- [x] Global XP / levels design (`docs/LEVELS.md`) and DRAFT migration v8 with SQL tests (CI / local only)
- [ ] Owner: decide on v8 (`docs/DATABASE_MIGRATIONS.md`, "Pending: v8"); until then levels show "pending server update"

## Stage IV-A: News & community feed

Branch `stage-4-news-community` (from the Stage III branch). Review and merge after the Stage III PR.

- [x] News section with filters, keyset pages, empty states, v7 fallback (catalog dates + visible reviews)
- [x] Game Updates tab, About "Latest news", Reviews All / Friends; Profile Reviews; Home latest news
- [x] Reviews reuse the existing review system; privacy only from the server (RLS / `can_view_reviews`)
- [x] Owner / developer publishing with server-side checks (draft v9), ready for a Developer Center
- [x] Draft migration v9 with rollback and SQL tests (CI / local only)
- [ ] Owner: decide on v9 (`docs/DATABASE_MIGRATIONS.md`, "Pending: v9"), set publishers, manual check (section 12)

## Later stages: notes carried from Stage I

- Replay (V) needs per-day aggregates; Stage I session roll-ups are already grouped per UTC day.
- `ingest_log` and `scores` grow per event; a retention policy must keep idempotency keys longer than the longest
  realistic offline period (see `docs/SUPABASE_BUDGET.md`). No automatic deletion in production without approval.
- Cloud Saves (VI) must measure the real save files of both games first (`docs/CLOUD_SAVES.md`).
