# Development status

Updated after every stage. Newest first.

## Stage IV-A.7 — Release Candidate & final stabilization (SDK 0.2.4; core on `stage-1-reliability-security`, merged into #2–#4)

- **Account isolation (fixed, blocker):** SDK 0.2.4 checks per-account achievement state in `endRun()` and `unlockAchievement()` so Account B can independently earn achievements Account A already unlocked on the same device. Mini Old Games evaluates achievements per account in `obsigama-sessions.json`. Verified on isolated Postgres v7.
- **Hub cache invalidation after game sync:** `PlatformApi.submit()` and Library "Sync now" invalidate cached profile/levels/achievements/leaderboards and refresh open hub views immediately so new runs appear right away.
- **UI fixes (#4):** Profile achievement groups now collapse cleanly (`.og-feed[hidden]` override fixed + `og-hidden` + preserved `<details>` state); duplicate native `title` tooltips removed in favour of Obsidian's `aria-label`; compact gear button in Library opens installed game plugin settings directly with safe handling for missing/disabled/no-tab plugins.
- **HELLVAULT (#2):** Visual folder picker in Kill Log Export (desktop Electron dialog with in-vault boundary enforcement + built-in `FuzzySuggestModal` vault folder picker); Escape-resume (`Game.resume()`) run time attribution fixed.
- **RC docs:** `CHANGELOG.md`, `docs/RELEASE_NOTES_RC.md`, `README.md` install/upgrade guide. Full unit/DOM (348), SQL (602), and E2E (18/18) checks green. Not tested in a real Obsidian window.

## Stage IV-A.6 — final polish & account integrity (SDK 0.2.3; core on `stage-1-reliability-security`, merged into #2–#4)

- **Account integrity (fixed, P0):** progress is kept per account; allowing a game for a new account no longer sends
  the device's totals. Importing old local progress is a separate, explicit choice in the consent dialog (off by
  default); unassigned results go to the first account only by choice. Reproduced on isolated Postgres v7 before the
  fix (B received A's runs, stats, bests and achievements in both games), verified after.
- **Ribbon icon:** own `obsigama-ribbon` SVG icon (theme colour, crisp at 18/24 px).
- **#4 only:** Library "Sync now" per game (`game-sync` feature), friends preview in the profile, collapsible
  achievement groups, readable stat tables with known labels.
- **Draft only:** `supabase/drafts/20261223100000_grants_hardening.sql` (+ rollback, SQL test in `scripts/test-sql.sh`).
- **Docs:** `TOKEN_STORAGE.md`, `FRIENDS_API_DESIGN.md`, audit follow-up in `SECURITY_AUDIT_IV_A5.md`.
- **E2E:** `scripts/e2e-iv-a5` 18/18 on Postgres v7; scenarios 2–3 now import explicitly (documented contract change).
- Not tested in a real Obsidian window.

## SDK 0.2.2 — audit fixes (Stage IV-A.5E, on `stage-1-reliability-security`, merged into #2–#4)

Draft, **not published, no tag, no release**; production stays on migration 7.

- Keys `<opId>#n` are positional (independent of already unlocked achievements / refused stats).
- Snapshots leave out results queued for another account or unassigned (deltas subtracted, achievements / bests /
  non-additive stats since the oldest foreign result left out); server-reported unlocks only for the account still signed in.
- Tests: `packages/sdk/test/audit-022.test.ts` (5, each failed on 0.2.1); `stage1-sync.test.ts` corrected: an account's
  consented import no longer contains another account's still-queued run (0.2.1 counted it for both).

## SDK 0.2.1 — reliable operations (Stage IV-A.4, on `stage-1-reliability-security`, merged into #2–#4)

Draft, **not published, no tag, no release**; production stays on migration 7, no server change.

- `endRun({ opId, at, acct })`: deterministic keys `<opId>#n` in a fixed order, operation + events in one state write,
  explicit result (`saved` = confirmed on disk, `duplicate`, `conflict`), `getOp()` states
  prepared / save-failed / queued / acknowledged, nothing sent before the state is on disk, retention (kept while
  queued or unconfirmed, else ≥ 30 days and newest 1,000).
- Tests: `packages/sdk/test/ops.test.ts` (21: write errors and retries, crash before/after the write, torn write with
  `.bak`, concurrent calls, conflicts, lost ack, restart during a batch, hand-restored old file, account switch,
  > 1,000 ops with roll-ups, split keys ≤ 64 with 48-char ids, 0.2.0 state files).
- Games: copied byte-for-byte into HELLVAULT PR #1 / Mini Old Games PR #3 (`src/obsigama/sdk/`), HELLVAULT PR #2 uses it
  for crash recovery of run finalization.
- Known limits: server dedup window = future `ingest_log` retention (v7 deletes nothing; the schema allows pruning
  after 30 days, a 180-day job is proposed); a state file restored by hand to a point
  before an operation can double count once its events had been rolled up; irreversible loss of both state files loses
  queued results.

## Stage IV-A.1: Reliability & release readiness (same branch, PR #4)

Owner confirmed in real Obsidian: new Mini Old Games icon, earlier UI fixes, profile layout, Stage IV-A on schema v7.
Everything below was checked with automated tests, headless tools and local Postgres only, **not in Obsidian**.

### PR chain (all open, none merged)

| PR | Branch | Depends on |
|---|---|---|
| #1 | `stage-1-reliability-security` | `main` |
| #2 | `stage-2-global-redesign` | contains #1 |
| #3 | `stage-3-game-pages-profiles` | contains #2 |
| #4 | `stage-4-news-community` | contains #3 |

The chain is linear (each branch contains the previous one). A local simulation of merging #1 → #2 → #3 → #4 into
`main` (scratch worktree, not pushed) had no conflicts and ended identical to the PR #4 head. Future merge order:
#1, then #2, then #3, then #4 (or merge only #4 after review, since it contains all earlier work; the owner's call).
Plugin versions: main 1.1.0, #1 1.2.0, #2–#4 2.0.0. SDK: main 0.1.1, #1–#4 0.2.2 (draft, not published). `main` has no branch protection.

### GitGuardian

Cause: two test fixtures from Stage I, detector "Username Password": incident 42890898 (`test/sign-out.test.ts`,
commit bcdc69a) and 42890899 (`test/auth-form.test.ts`, commit c7b0d26). Fake accounts on `@x.test`, no real secret.
No other real secret found in the history (only the public publishable key and deliberately invalid test keys).
Fix: fixtures are generated at runtime; committed on PR #1 (9721471) and carried forward by normal merge commits
into #2, #3, #4. The first fix commit itself raised a new incident 43322421 (the generated value next to a
`password:` key); a second commit (71c8320) renamed the fake server's field. Current files contain no password literal.
**The check stays red on all four PRs**: GitGuardian scans every commit of the PR range, and the old commits still
contain the literals. History is not rewritten (no force-push). To turn the check green the owner decides in the
GitGuardian dashboard whether to resolve the incidents (with a justification); this was not done here.
One more test literal (`pass.value = "hunter2"`, `test/hub-view.dom.test.ts`, from Stage II, 88ac4db) is not flagged.

### HELLVAULT runs / playtime = 0 (NomberTest)

Reproduced with the real HELLVAULT glue + vendored SDK 0.1.0 against local Postgres v7
(`scripts/integration/scenarios.mjs`). Root cause: **SDK 0.1.x drops queued run events when it sends its snapshot.**
`replaceWithSnapshot()` (0.1.x `queue.ts`) keeps only events already sent once. The snapshot carries stats and
achievements but no sessions, and profile runs / playtime come only from `play_sessions` (session events).
So runs and playtime are lost whenever runs were queued before the first snapshot of an account:
- the game was played before "Connect to OBSIGAMA" was switched on, then connected (scenario 2): profile runs 0,
  playtime 0, while stats (`runs`, `playtime_ms`, kills) and achievements arrive through the snapshot;
- same for Mini Old Games with SDK 0.1.1.
Connected from the start, offline play, hub missing, restart with unsent queue: counted correctly.
Second, separate cause in HELLVAULT only: a run counts only when it ends (arena death, linear / story win). Quitting
mid-run, closing the tab or Obsidian sends play time as a stat but no session, so profile runs stay 0 and profile
playtime does not grow (scenario 5). Mini Old Games counts an abandoned run as a run.
SDK 0.2.0 fixes the first cause (scenario 2 gives runs 2, playtime 120000 for both games). The server and the hub are
not at fault; nothing was changed there. Old missing runs are not backfilled (owner rule).

### SDK versions and upgrade check

HELLVAULT `main` 8048a4c vendors SDK **0.1.0**; Mini Old Games `main` 2b5e7dd vendors SDK **0.1.1**.
SDK 0.2.0 from Stage I (`stage-1-reliability-security`, packages/sdk tree identical on PR #4) was put into isolated
copies (`/workspace/iso2-*`). Both build. Without test changes: HELLVAULT 14/15, Mini Old Games test15 fails (both
because of the new `.bak` file; MOG also expects the old snapshot value). With the test-only changes from
`docs/GAME_SDK_UPGRADE_PLAN.md`: HELLVAULT 15/15, MOG 84/84 unit + all integration suites. Diffs:
`/workspace/og-sdk-upgrade-diffs/` (not pushed).
Upgrade 0.1.x → 0.2.0 with an unsent queue: the old queue has no account tag, so 0.2.0 treats it as **unassigned**.
It is kept (not deleted, not sent to anyone) and reaches the server only after the player chooses "Add to @user"
(`assignUnassigned`), then exactly once. Saves / stats / achievements were kept in the checks.

### Integration checks (`scripts/integration/`, local Postgres v7)

One run, several runs, playtime, achievements, offline then sync, restart with unsent queue, A → B → A, sign out,
SDK upgrade with old state: run for both games, old and new SDK. Old SDK: B's run played after A → B is lost
(snapshot drop) and B gets nothing; signed-out run goes to the next account that signs in. SDK 0.2.0: B's run reaches
B after B's own "Sync now" (interactive link), signed-out / switched results stay unassigned until assigned; no
cross-account delivery.

### v8 / v9

See `docs/SERVER_ACCEPTANCE_V8_V9.md`. Both drafts pass their local tests, reruns and rollbacks. Order v8 → v9.

## Mini Old Games icon replacement (same branch, PR #4, on 37669c4)

- New icon: `src/assets/games/mini-old-games.webp` (128×128, the illustration provided by the owner, unchanged bytes).
- Single resolver: `gameArt()` in `src/ui/components.ts` uses `LOCAL_ICONS[game.id]` (`src/ui/assets.ts`) before the
  server `icon_url`. Key = canonical game id `mini-old-games` (plugin id `good-old-games` is not used). Library grid /
  list, Catalog, Home, Profile (game cards, showcase), Game page header and News all render through `gameArt`.
- Cache: the bundled icon is inlined into `main.js` as a `data:` URL, so there is no network request and no
  Obsidian/Electron image cache entry; updating the plugin replaces it. Production `games.icon_url` still points to
  `game-icons/games/mini-old-games.webp` (old art) but is only a fallback for ids without a bundled icon; no server
  change needed.
- Tests: `test/game-icons.dom.test.ts`. `vitest.config.mts` inlines `.webp` as data URLs like esbuild does, so DOM
  tests see the bundled icons.

## UI & UX quality pass (same branch, PR #4, on 0558a57)

After the owner's manual test of Stage IV-A in Obsidian. Client only: no migration, no server function, no SQL
contract change. Checked in jsdom and headless Chrome (`scripts/ui-harness/qa.sh`), **not in Obsidian**.

| Defect | Cause | Fix |
|---|---|---|
| Levels card (and bio, game tabs, home hero) starts further left than the other blocks on wide panes | `.og-content > * { max-width: 1180px; margin: 0 auto }` has the same specificity as later `margin: X 0` rules (`.og-level`, `.og-prose`, `.og-tabs`, hero), which reset the auto margins; visible only when the pane is wider than ~1450 px | one page column `.og-page` (the only place with width and centring) inside `.og-content`; blocks keep vertical margins only |
| Profile game cards dropped stats (only 6 shown; the game page cut at 12) and showed raw keys | `slice(0, 6)` / `slice(0, 12)`; no access to the manifest names | `src/ui/stat-view.ts`: every stat, 4 key stats in a grid, the rest under "More (n)" (`<details>`); names from `stat_defs` (public table, one cached select per profile, only when a card has stats), raw key as fallback; empty values shown as "—"; Open game button |
| Profile order inconsistent; many achievements made a long wall; empty profile showed nothing | composition grew per stage | header, level, stats, badges, showcase, games, recent achievements (6 + "Show all"), reviews, activity; empty-state text |
| Long reviews: the cut text replaced the review (screen readers got only 280 characters), short reviews with many lines were not limited, no `aria-controls` | text sliced in JS by length only | full text in the DOM, CSS line clamp, "Read more / Show less" in place (`aria-expanded`, `aria-controls`) |
| Scroll jumped to the top and the focus was lost on every filter, Load more, segmented arrow key | every re-render rebuilt the page | the view keeps scroll and the focused control (`data-fk`) on a re-render of the same page; Load more focuses the first new card; feed Page Up / Page Down |
| Horizontal overflow at 360–420 px (library / catalog filters, 5 game tabs) | `.og-segmented` did not wrap | wraps, `max-width: 100%` |
| Document scrollbar on the profile at 760–1280 px | the visually hidden avatar file input was positioned against the page | `.og-content { position: relative }` |
| Friends search box 240 px tall with a floating icon | `.og-search { flex: 1 1 240px }` inside a column flex card | `flex: 0 0 auto` there |
| Jump back in cards cramped at 1280 px | 240 px grid minimum | `min(100%, 280px)` |

Tests: `test/qa-pass.dom.test.ts` (17), `test/stat-view.test.ts` (4); CI step "Layout check (headless Chrome)": every
screen at 360/420/760/1280/1600 px, EN and RU: no horizontal overflow, one left edge for the page column.
Screenshots: `/workspace/obsigama-qa-before`, `/workspace/obsigama-qa-after`, `/workspace/obsigama-qa-compare` (on the
work machine, not in the repo).

Not covered: the plugin settings tab cannot render in the harness (unchanged code); Native theme is approximated.

## Stage IV-A: News & community feed (branch `stage-4-news-community`)

Built on the Stage III branch (2dfec10). Draft PR to `main`; merge order #1 → #2 → #3 → this PR. Production not
touched; **no migration applied**. Details: `docs/NEWS.md`.

### Done

- News section (nav "News" / «Новости»): new games, updates, patch notes, announcements, reviews; filters All / Game
  news / Player reviews + Friends only + My library (combinable); keyset pages of 20, "Load more", empty states.
- Game page: Updates tab (latest published version, history, source; no installed-version comparison, no "Update
  available"), "Latest news" on About, "Added to the catalog" date, Reviews tab All / Friends.
- Profile → Reviews (author's visible reviews), Home → Latest news. Review post / edit / delete refresh every view.
- Owner / developer publishing form (only when the server says `can_publish`), client-side validation that matches
  the server limits.
- Draft migration v9 (`supabase/drafts/20261209100000_v9_news_community.sql` + rollback + `supabase/tests/v9_news.sql`),
  tested on v7 + v8 + v9 and on v7 + v9 in CI / local Postgres only.
- Fix found by the new tests: per-view `data.stamp` restarted at 0 in a new view, so module-level screen state of
  one view could match another; the stamp is now a module-wide sequence.

### Requests added (lazy, cached 60 s, none while Online is off)

| Where | v7 (production) | v9 (draft) |
|---|---|---|
| News / Home latest news | `reviews` select (RLS) + catalog already cached | `get_feed` |
| Updates tab / About latest news | none (catalog date only) | `get_game_news` |
| Profile Reviews, Game Reviews → Friends | `reviews` select (RLS) | same |

### Waiting on the owner / server

- Official news, patch notes and announcements need v9 (`docs/DATABASE_MIGRATIONS.md`, "Pending: v9"); until then the
  feed and the Updates tab say so.
- Who may publish: set `games.developer_id` or add `news_editors` rows (SQL, owner only) after v9.

## Stage III: Game pages, catalog, profiles, levels (branch `stage-3-game-pages-profiles`)

Built on the Stage II branch. Draft PR to `main`; review and merge **after PR #1 and the Stage II PR**. Version stays
2.0.0 in this branch (release numbering is the owner's call). Production not touched; **no migration applied**.

### Done

- Game page with About (description, my progress, details), Achievements, Leaderboards and Reviews tabs; each tab
  loads only when opened. Progress comes from the own `get_profile` (already cached) or, offline, from the game's
  SDK file in this vault, labelled with its source.
- Catalog categories from real metadata only (open source, connected); "Recently played" sort.
- Profile showcase, playtime / badges tiles, level card. Privacy settings use the existing `update_profile`.
- Levels: rules, curve and idempotency (`docs/LEVELS.md`), client (`src/levels.ts`), draft migration v8 in
  `supabase/drafts/` (+ rollback) tested in CI / local Postgres only.
- Stage IV–VII groundwork: leaderboard view on the existing `get_leaderboard`; designs in `docs/STAGES_IV_VII.md`.

### Requests added (all lazy, cached, none while Online is off)

| Where | Request | Cache |
|---|---|---|
| Achievements tab | `achievements` select (public) + my `user_achievements` for that game | 10 min / 60 s |
| Leaderboards tab | `leaderboards` select (public) + `get_leaderboard` (top 100); Friends view: `my_friends_page` (shared cache) | 10 min / 60 s |
| Review form | `profiles.reviews_public` of my profile (existing read) | 60 s |
| Profile level card | `get_levels` **only if** `server_info()` lists `levels` (never on today's production) | 60 s |

### Waiting on the owner / server

- Levels show "Levels and XP arrive with a server update" until v8 is applied (owner decision).
- Weekly / monthly boards, server-side friends boards, challenges, replay, covers / screenshots columns: designs only.


## Stage II: Global Redesign (branch `stage-2-global-redesign`)

Target 2.0.0 (version bumped in this branch only; no tag, no release). Built on the Stage I branch: Draft PR to
`main`, **review and merge only after PR #1** (until then its diff also contains the Stage I commits).
No server changes: no new migrations, RPCs or requests; production not touched.

### Done

- Hub split into modules (`docs/ARCHITECTURE.md`, "Hub UI modules"): `hub-view.ts` went from ~1,000 lines to a thin
  view; rendering (`src/ui/screens`, `shell.ts`, components), UI state (`route.ts`, `prefs*.ts`) and data loading
  (`data.ts`) are separate. `Backend` and `SPlatformAPI` unchanged for games.
- Design system with three themes (Dark default, Light, Native), adaptive left navigation, focus states, ARIA,
  keyboard navigation, reduced motion (`docs/DESIGN_SYSTEM.md`).
- Dashboard, library (grid / list, search, sort, filters, favourites, hidden, statuses, Play / Install / Enable,
  offline), catalog (search, sort, filters, paging), game page, profile, friends, notifications in the new look.
- Favourites / hidden / recent per account + server (`data.json` → `__ui`), 1.2.0 values moved once.
- Account switch: Stage I epoch + cache scope reused; route, history, search and notifications reset.
- English + Russian (`src/i18n/`), automatic from Obsidian's language, overridable in settings; hub, settings tab,
  commands and the consent / fallback dialogs use the dictionaries. Notice texts that tests or users rely on are
  unchanged in English.
- Tests: DOM tests for the real `HubView` (see `docs/TESTING.md`); screenshot harness (`scripts/ui-harness/`).

### Not done / limits

- Not run inside Obsidian (no desktop here). Screenshots come from headless Chrome with stubbed Obsidian CSS.
- Covers / screenshots for games: the layout has slots, but there is no server field for them yet (Stage III).
- Native theme look depends on the community theme; only checked with stubbed variables.

### Backlog (not blocking)

- HELLVAULT: test account NomberTest shows achievements but has no `play_sessions` rows; possible cause: the old
  HELLVAULT SDK 0.1.x or its run-finish logic. Check after the game moves to SDK 0.2.0 (`docs/GAME_SDK_UPGRADE_PLAN.md`).


## Stage I: Reliability & Security (branch `stage-1-reliability-security`)

Target 1.2.0 (hub), SDK 0.2.0, migration 7. Pull Request to `main`, **not merged, no tag, no release**.
Production database **not touched**.

### Done (audit findings in brackets)

- SDK 0.2.0: no lost sessions/playtime, no double counting with snapshots, bounded queue with roll-ups, `retry`
  without loops, crash-safe state file, events tagged per account, explicit import dialog [1–7].
- Hub: invalid or incomplete custom server → built-in server + clear reason in settings and hub (the
  "Server is not configured" bug) [8]; per-server session keys with 1.1 migration [9]; consent per server + account
  with 1.1 migration [10]; reconfigure generation guard [11]; safe Play command [12]; trusted images only, none
  offline [13]; offline library [14]; request cache, notification summary, focus-aware polling, library ids instead of
  the full profile, paged reviews/friends [15, 21]; reload of settings changed by sync [16].
- Migration 7 (`20261201100000_stage1_reliability_security.sql`): `ingest_batch_v2` (roll-ups, `n`, per-user lock,
  size limit, per-event bad-value rejection), `play_sessions.runs`, paging RPCs, `server_info`, avatar trigger,
  launch-command and icon constraints, explicit grants [17–21].
- Docs: `AGENTS.md`, `docs/ROADMAP.md`, `DATABASE_MIGRATIONS.md`, `SECURITY.md`, `TESTING.md`, `SUPABASE_BUDGET.md`,
  `DESIGN_SYSTEM.md` (draft), `CLOUD_SAVES.md` (design); README migration order (it listed only 2 of 6 files),
  privacy section, `INTEGRATION.md` (SDK 0.2.0), `ARCHITECTURE.md`.
- Found while testing and fixed: SDK 0.2.0 sent `n` on deltas within one run's cap; an old server would have answered
  `retry` forever (`test/hub-sdk-compat.test.ts`).

### Owner review fixes (5 Dec 2026, same branch, same PR)

1. **Stale answers after an account/server switch**: `SessionEpoch` (`src/session-epoch.ts`) changes with the client and
   the signed-in user; every read (notifications, profile, username, library ids, friends, reviews, catalog) is
   checked after its await and dropped if the session changed. The hub clears the bell on a switch.
   `test/session-race.test.ts`.
2. **RequestCache.invalidate()**: per-key generation; a load started before the invalidation never writes back.
3. **Events and accounts**: a result made while signed out or while another account is signed in is *unassigned*
   (never put into the previous account's queue, never sent by itself). It is added to an account only explicitly:
   "Add to @user" (`assignUnassigned()`, settings row) or the hub's consent dialog, which names the account and the
   count (`LinkRequest.unassigned`; the hub always asks when it is > 0). Offline / hub-less play keeps the linked account.
4. **Large roll-ups**: `play_sessions.duration_ms` → `bigint` in migration 7; the int4 clamp is gone (24 h per run cap
   stays). SQL tests above 2147483647 ms.
5. **CI**: `.github/workflows/ci.yml` (pull requests, pushes to `main` and this branch): build, lint, unit tests,
   SQL tests and the migration rehearsal on a throwaway Postgres 17 container. Read-only token, no secrets.
6. **Fallback to the built-in server**: invalid custom fields still allow browsing on the built-in server, but game
   sync is **paused** (games see "not configured", results stay queued) until the player confirms in the hub banner
   + dialog. The confirmation is tied to a fingerprint of the fields; editing them pauses again.
7. **Review privacy** (finding 22): reviews of "friends only" profiles are visible only to the author and accepted
   friends, unless the author turns on `profiles.reviews_public` (default `false`, hub switch). Enforced in RLS and
   in `get_game_reviews` / `get_game_reviews_page`, counters included. Put into migration 7 (not applied anywhere).
8. **Game SDK upgrade plan**: `docs/GAME_SDK_UPGRADE_PLAN.md`. Game repositories untouched.
9. **Migration procedure**: `supabase/procedures/stage1/` (read-only preflight, row counts, read-only verify, rollback)
   and `scripts/rehearse-migration.sh` (1–6 with data → preflight → backup → apply → verify → re-apply → rollback →
   re-apply → restore into a new database), run locally and in CI.

### Owner review t60u: account switch during sync (8 Dec 2026, same branch, same PR)

**Risk confirmed.** `flushOnce()` took A's batch, awaited `persist()`, then called `submit()`; the hub checked only the
account signed in at that moment, and supabase-js reads the access token per request. If the player switched to B
during the save (game allowed in both), A's runs went to B. `packages/sdk/test/account-race.test.ts` reproduced it
(4 failures on the old code: the server received A's events with B's auth), and passes after the fix.
Fixed in three layers (details: `docs/SECURITY.md`): SDK recheck before `submit()` + optional
`SubmitRequest.accountKey`; hub refuses a mismatched key; backend pins client/user/token for every RPC of a batch and
stops after an account, server or client change (also no v2 → v1 fallback with another auth). Protocol stays 1;
the field is optional both ways. No SQL change. Windows manual test guide: `docs/MANUAL_TEST_WINDOWS.md`.

Tests run on 8 Dec 2026: `npm run check` 23 files / 135 tests; `scripts/test-sql.sh` (smoke 73, stage1 61 × 2,
rollback 4 = 199); `scripts/rehearse-migration.sh` passed; game copies with the new SDK: HELLVAULT 15/15,
Mini Old Games 84/84 + 6 integration suites (nothing pushed).

### Owner review t62u: sign-out and account switching UI (8 Dec 2026, same branch, same PR)

**Migration 7 is applied in production (owner, 8 Dec 2026) and frozen**; nothing here touches SQL or Supabase.
Problem found in manual testing: no obvious way to sign out, so a second account could not be used. Done:
- Header: the nickname is now an account menu (chevron): My profile, Switch account (sign out, then the sign-in form),
  **Sign out**. One path: `backend.signOut()` (`src/views/hub-view.ts` → `openAccountMenu`/`signOutThen`).
- `backend.signOut()` fixed: it used supabase-js's default global scope, which stops at a network error and leaves the
  session saved, so an offline sign-out came back after a restart. Now `scope: "local"` (this device only), the saved
  session is removed whatever the network says, and a fresh client is built if supabase-js reported an error.
- The sign-in form lives in `src/auth-form.ts`: email, nickname, password and messages are wiped on every account
  change (sign-out, A → B), the password also when the form is left and after every sign-up, everything when the hub
  closes. After an account change the hub leaves account pages (library, friends, own profile) for the catalog;
  notifications, cache and review pages were already dropped per account.
- **Sign-up decision:** creating an account never leaves another account signed in. `backend.signUp()` signs the active
  account out first (same `signOut()`), then signs up. With email confirmation (no session returned) the hub is plainly
  signed out and shows "confirm your email, you are not signed in yet"; the form returns to Sign in with the email
  kept and no password. A registered address (user without identities) is reported as such, not as "email sent". If
  the sign-up fails (e.g. the nickname is taken) the player stays signed out. The form is only reachable when signed
  out, so the UI never triggers the sign-out by surprise.
- Games: sign-out deletes nothing (saves, achievements, SDK queue). Results made while signed out wait as unassigned;
  A's unsent results stay A's (SDK isolation from t59u/t60u unchanged).
Tests run on 8 Dec 2026: `npm run check` 26 files / 157 tests (new: `test/sign-out.test.ts` 9, real supabase-js against a
fake Supabase API; `test/auth-form.test.ts` 11; `packages/sdk/test/sign-out-cycle.test.ts` 2); `scripts/test-sql.sh` 199
checks (SQL unchanged). Not run: the menu itself in Obsidian (no desktop here); manual steps: `docs/MANUAL_TEST_WINDOWS.md`.

### Tests actually run (5 Dec 2026, Node 24, Postgres 17 scratch cluster, Supabase stub; and in CI)

- `npm run check` (build + lint + unit tests): passed. 21 test files, 120 tests (baseline: 10 files, 55 tests).
- `scripts/test-sql.sh`: passed. Fresh install 1→7 + `smoke.sql` (73) + `stage1.sql` (61); upgrade path 1→6 with
  smoke data, then 7, then `stage1.sql` (61); rollback test (4).
- `scripts/rehearse-migration.sh`: passed (300 players, 1,011 sessions incl. values near the int4 limit, 150 reviews;
  no table lost rows, play time sums unchanged, restored backup = pre-migration state).
- GitHub Actions CI on the PR: both jobs green (see the PR checks).
- Game compatibility (copies of HELLVAULT and Mini Old Games in a scratch folder, SDK 0.2.0 dropped in, nothing
  pushed): both build; HELLVAULT 15/15 and Mini Old Games 84 unit tests + 6 integration suites pass after the
  test-only edits described in `INTEGRATION.md` (file list includes `.bak`; snapshot totals exclude pending deltas).
  Without the edits: HELLVAULT 14/15 and Mini Old Games suite `test15.js` fail on exactly those assertions.
  Re-run on 5 Dec 2026 with the final SDK (unassigned results): HELLVAULT 15/15, Mini Old Games 84/84 + all suites.
  This check found that SDK timers threw without `window` (Node tests) and could skip a save; fixed.
- Not run: anything against real Supabase (by rule), Obsidian itself (no desktop here; manual checklist in
  `docs/TESTING.md`), iOS/Android.

### Open problems / follow-ups

- Manual test in Obsidian is still needed (settings UI on 1.8.7 and 1.13+, offline view, consent dialog).
- Games still vendor SDK 0.1.0/0.1.1; they get the sync fixes only after copying SDK 0.2.0
  (`docs/GAME_SDK_UPGRADE_PLAN.md`, separate PRs).
- SecretStorage for the session (needs `minAppVersion` ≥ 1.11.4 or a guarded path) – documented, not done.
- `ingest_log` / `scores` retention (`docs/SUPABASE_BUDGET.md`) – needs approval.
- `hub-view.ts` split: done in Stage II (branch `stage-2-global-redesign`).

### Owner actions

0. (8 Dec) Migration 7 is applied in production; done. 1. Review the PR. 2. Manual test in a test vault (`docs/TESTING.md`, Windows: `docs/MANUAL_TEST_WINDOWS.md`), against the built-in server **before**
migration 7 (tests the fallback paths) and after it. 3. Back up production (`docs/DATABASE_MIGRATIONS.md`, Free plan
has no automatic backups). 4. (done) `01_preflight.sql` → migration 7 → `03_verify.sql` (+ `row_counts.sql` before/after).
5. Optionally insert `server_config.public_url`. 6. Approve merge and the 1.2.0 tag/release.
7. Later: game SDK upgrades per `docs/GAME_SDK_UPGRADE_PLAN.md`.

### Next agent continues

Stage II (redesign + full offline library) from `docs/ROADMAP.md`, starting by splitting `src/views/hub-view.ts`,
after the owner has merged this PR. If review comments arrive first, fix them on `stage-1-reliability-security`.

## Baseline (before Stage I)

- Base commit: `d1ddf99` (release 1.1.0, 25 Nov 2026), branch `main`.
- Environment: Node 24.22.1, npm ci from the lockfile, Postgres 17.12 (local scratch cluster, not Supabase).
- `npm run build`: passed (typecheck of hub, SDK and examples; esbuild production bundle identical to the committed `main.js`).
- `npm run lint`: passed, 0 problems (eslint-plugin-obsidianmd recommended).
- `npm test`: passed, 10 files, 55 tests.
- `npm run check`: passed.
- `scripts/test-sql.sh` (migrations 1–6 on the Supabase stub + `supabase/tests/smoke.sql`): passed, 73 checks.

## Audit findings (1 Dec 2026)

Severity: **H** data loss / security, **M** wrong behaviour, **L** hygiene.

### Sync (SDK 0.1.x, `packages/sdk/src/queue.ts`, `client.ts`)

1. **H** `replaceWithSnapshot()` drops every unsent event the snapshot "covers", but a snapshot has no sessions:
   unsent `session` events (runs, playtime) are lost whenever a snapshot is queued (first link, toggle on, import,
   queue overflow). Reproduced in `packages/sdk/test/stage1-sync.test.ts`.
2. **H** The snapshot goes in front of sent-but-unacknowledged events. If the first request was lost, the server
   applies `max(total, local total)` and then the resent delta again: double counting.
3. **H** `sum`/`count` totals in a snapshot are merged with `max()`. Unsent deltas replaced by the snapshot are lost
   when the account already has a larger total from another device.
4. **H** Queue overflow (2,000) drops the oldest events, sessions included, and "repairs" it with a snapshot (see 1).
   With "Online / sync" off for a long time the queue overflows by design.
5. **M** Events are not tied to an account: after switching ObsiGama accounts, events queued for account A are sent to
   account B after B's consent. Runs played while the game's toggle was off are never counted as sessions.
6. **M** A `retry` result would loop `flush()` forever (`again` is set whenever results are non-empty).
7. **M** The state file is written in place; a crash during the write leaves invalid JSON and the SDK starts empty.

### Hub (`src/`)

8. **M** "Server is not configured": `serverOf()` uses the custom server whenever both fields are non-empty, and
   `configured()` then rejects it (not https, short key, secret key). No fallback, unclear message. Reported by the owner.
9. **M** One session key (`obsigama-auth`) for every server: switching servers reuses the other server's session.
10. **M** `linkedGames` is keyed by game only; linking under account B silently replaces A's consent.
11. **M** `reconfigure()` has no generation guard: a slow `getSession()` from the previous client can overwrite the
    new state. Notifications can apply after an account switch.
12. **M** `resolveLaunchCommand()` falls back to the plugin's *first* command; `launch_command` from the catalog is not
    checked against `plugin_id` when it contains a colon.
13. **M** Images: any `avatar_url`/`icon_url` host is loaded (the DB check only looks for the path substring), so a
    crafted avatar URL makes every viewer's client contact a third-party host. Images are not blocked by the
    Online / sync switch if the view stays open.
14. **M** Offline (switch off) shows only "ObsiGama is offline": no library, no launching, no cache.
15. **L** Each render refreshes notifications (2 RPCs) and the catalog loads the full profile only to know which
    games are owned. Polling every 3 minutes regardless of focus/visibility. No in-flight dedupe.
16. **L** `data.json` changed by Obsidian Sync while the plugin runs is not reloaded (`onExternalSettingsChange`).

### Database (`supabase/migrations/`)

17. **M** `profiles.avatar_url` check accepts any host (`position(...) > 0`).
18. **M** `games.launch_command` has no constraint tying it to `plugin_id`.
19. **L** Functions created after migration 1 rely on Supabase default privileges; `upsert_review`/`delete_review` are
    executable by `anon` (harmless: they require `auth.uid()`), but new functions must revoke explicitly.
20. **L** `ingest_batch` has no per-user serialisation; two parallel batches can both pass the rate limit.
21. **L** Growing lists without pagination: reviews (fixed 50), friends (all), notifications (fixed 40).
22. **Info** `get_game_reviews` shows reviews of friends-only profiles (username + avatar) to everyone. Reviews are
    public statements, so this was kept; listed for the owner's decision.
23. **Info** Offline results are client-reported. Server checks (bounds, per-event caps, rate limits, dedupe) raise
    plausibility; they cannot prove a result is genuine.

What was verified as fine: RLS is enabled on every table; progress tables are written only by SECURITY DEFINER
functions with `search_path = ''`; internal helpers are revoked from API roles; storage policies keep avatars in the
user's own folder; buckets are WebP-only with size limits; the publishable key is the only key in the client and
secret keys are refused.
