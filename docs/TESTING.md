# Testing

## Everything at once

```bash
npm ci
npm run check                      # build (typecheck hub + SDK + examples, esbuild) + lint + unit tests
PGHOST=/tmp PGPORT=55432 PGUSER=postgres bash scripts/test-sql.sh          # SQL suites, needs a scratch Postgres 15+
PGHOST=/tmp PGPORT=55432 PGUSER=postgres bash scripts/rehearse-migration.sh  # migration 7 procedure end to end
```

CI (`.github/workflows/ci.yml`) runs all of this on every pull request and on pushes to `main` and the Stage I
branch, with a throwaway `postgres:17` service container. It has a read-only token, no secrets, and never talks to
a Supabase project.

Never point these scripts at production: they drop and recreate the databases `s_platform_test`,
`s_platform_test_upgrade`, `s_platform_test_rehearsal` and `s_platform_test_rehearsal_restored` on the server you give them.

## Scratch Postgres (no Docker needed)

```bash
sudo apt-get install -y postgresql            # binaries only; we start our own cluster
PGBIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
$PGBIN/initdb -D /tmp/pgdata -U postgres --auth=trust
$PGBIN/pg_ctl -D /tmp/pgdata -o "-p 55432 -k /tmp -c listen_addresses=''" -l /tmp/pg.log start
# … run the tests …
$PGBIN/pg_ctl -D /tmp/pgdata stop
```

`supabase/tests/stub_supabase.sql` creates what Supabase normally provides (roles `anon`, `authenticated`,
`service_role`, `auth.uid()`, `auth.users`, `storage.*`), so the migrations run unchanged.

## SQL suites

Draft migration v8 (levels): `scripts/test-sql.sh` applies `supabase/drafts/20261208100000_v8_levels.sql` to the
fresh-install scratch database only, runs `supabase/tests/v8_levels.sql` (curve, caps, privacy, 50-player limit,
replayed batch adds no XP, `player_xp` not callable by API roles), rolls back, checks schema 7 is back, and applies
it again. It is never applied to the upgrade database or any real project.

Draft migration v9 (news & feed): `supabase/tests/v9_news.sql` (61 checks: server-side publish permissions, no
client writes, dedupe, replay, official-repo check, https only, no future dates, rate limit, retract, RLS on news,
feed privacy for anon / stranger / friend / author, unlisted games hidden, type / friends / library filters, keyset
pages of 1, 2 and 3 identical with no duplicates, page cap, review edit / delete / privacy flip seen at once).
`scripts/test-sql.sh` runs it on v7 + v8 (with rollback to schema 8 and re-apply twice) and on v7 alone (rollback to
schema 7, and the documented order v9 → v8 → v9 again). Never applied to any real project.


| File | Runs on | Checks |
|---|---|---|
| `supabase/tests/smoke.sql` | migrations 1–7 (fresh) | sign-up trigger, RLS, ingest_batch rules, badges, friends, notifications, reviews (73 checks) |
| `supabase/tests/stage1.sql` | fresh, and upgrade path 1–6 + data → 7 | ingest_batch_v2 (roll-ups, `n`, idempotency, validation, size), roll-ups above 2147483647 ms kept exactly, v1 still works with split parts, paging RPCs, review privacy (anon / stranger / friend / author / opt-in, RPCs, counters and RLS), grants, avatar/icon/launch checks, re-run of 7 (61 checks) |
| `supabase/tests/stage1_rollback.sql` | upgrade path | `procedures/stage1/04_rollback.sql` keeps v1 working and review privacy; 7 can be re-applied (4 checks) |
| `scripts/rehearse-migration.sh` | its own database | 1–6 + production-like data (`procedures/stage1/rehearsal_seed.sql`) → preflight → `pg_dump` → apply → verify → row counts and play time unchanged → re-apply → rollback → re-apply → restore into a new database = pre-migration counts |

## Unit tests (`npm test`, vitest)

| Area | Files |
|---|---|
| SDK queue, state, client | `packages/sdk/test/queue.test.ts`, `state.test.ts`, `client.test.ts` |
| Stage I sync guarantees (repros of the 0.1.1 bugs, lost responses, 5,000-run offline, account isolation, unassigned results after an account switch / sign-out, crash safety) | `packages/sdk/test/stage1-sync.test.ts` |
| SDK status text | `packages/sdk/test/settings-ui.test.ts` |
| Stale answers after an account switch / sign-out (backend with a mocked Supabase client) | `test/session-race.test.ts` |
| Consent dialog rule (always ask for imports / unassigned results) | `test/link-consent.test.ts` |
| Hub + real SDK against new / old / rolled-back servers | `test/hub-sdk-compat.test.ts` |
| Server fallback, sync pause until confirmed, per-server ids, session ownership | `test/server.test.ts` |
| ingest v2 → v1 fallback | `test/ingest-route.test.ts` |
| A/B race (owner review t60u): switch account or server while the SDK saves state, request in flight, lost answer + resend counted once (deterministic, held `persist()` / `submit()`) | `packages/sdk/test/account-race.test.ts` |
| Sign-out, restart, A → B → A with the real supabase-js client against a fake Supabase API (offline sign-out, sign-up during an active session, email confirmation) | `test/sign-out.test.ts` |
| Auth form wiped on account change / password dropped, account menu, tab after an account change | `test/auth-form.test.ts` |
| SDK: A → sign out → B → sign out → A, restart, unassigned results | `packages/sdk/test/sign-out-cycle.test.ts` |
| Hub side of the A/B race: token pinned per batch, no v1 fallback after an account/server switch, `SubmitRequest.accountKey` check | `test/ingest-pin.test.ts` |
| Links per server + account, 1.1 migration | `test/links.test.ts` |
| Launch command safety | `test/plugin-host.test.ts` |
| Trusted images | `test/image-trust.test.ts` |
| Request cache (TTL, LRU, dedupe, scope, no write-back after invalidate) | `test/request-cache.test.ts` |
| Offline library model and cache file | `test/offline.test.ts` |
| Network guard while offline | `test/net-guard.test.ts` |
| 2.0.0: dictionaries (same keys and placeholders in en / ru, plural forms, language choice) | `test/i18n.test.ts` |
| 2.0.0: favourites / hidden / recent per account + server, limits, one-time 1.2.0 import, debounced save | `test/prefs.test.ts` |
| 2.0.0: routes, back stack, account-change reset, layout widths, keyboard targets | `test/route.test.ts` |
| 2.0.0: library model (statuses, search with accents, sort, filters, hidden, 600 games under 50 ms) | `test/library-model.test.ts` |
| 2.0.0: components in jsdom (placeholder on missing / broken / untrusted image, progress ARIA, segmented keys, search debounce, async button errors) | `test/components.dom.test.ts` |
| 2.0.0: the real `HubView` in jsdom with a fake backend: navigation ARIA + keyboard, empty library, 520 games (paging, local search, no requests), grid / list, Online off = 0 requests, network error → offline catalog + Retry, untrusted images, A → B switch (no A data, prefs isolated, late A answer not drawn), sign-out from the account menu, Russian, themes, password cleared | `test/hub-view.dom.test.ts` |

| Stage III: XP rules and level curve (same numbers as the SQL test), strict parsing, no `get_levels` call without the feature | `test/levels.test.ts` |
| Stage IV-A feed model: order and ties as in SQL, filters → kinds, Load more de-duplication, v7 merge paging (every item once, in order), review keyset after a feed cursor, strict parsing of v9 answers (https sources only), latest version never invented | `test/feed-model.test.ts` |
| Stage IV-A in the real `HubView`: News on v7 (banner, catalog dates + visible reviews, no v9 calls), filters and combinations, 20 per page + Load more without duplicates, no polling, RLS-hidden reviews never shown, A → B switch, Online off = 0 requests (News, Home, Updates), review post / delete reach feed and profile, other profiles' reviews, game Reviews All / Friends, v9 feed args, Updates tab (latest version, no installed comparison), publisher form only with `can_publish` and validation before requests, Home latest news, RU + light + compact | `test/stage4.dom.test.ts` |
| Stage III in the real `HubView`: game page progress / details / missing data / offline, achievements (hidden masked, loaded once), review privacy note, catalog categories, profile showcase, level pending vs. real, restricted profiles, leaderboards (lazy, friends filter, empty boards) | `test/stage3.dom.test.ts` |

DOM tests run in jsdom (dev dependency only). `obsidian` is replaced in tests by `test/helpers/fake-obsidian.ts`
(minimal `ItemView`, `Menu`, `Notice`, `setIcon`, `getLanguage`; `requestUrl` throws so a hidden network call fails
the test). `test/helpers/fake-hub.ts` builds a fake plugin with scenario data and records every backend call.

## Screenshots without Obsidian (`scripts/ui-harness/`)

`bash scripts/ui-harness/shoot.sh [out-dir]` bundles the real `HubView` with the fake Obsidian helpers and fake data,
opens it in headless Chrome and saves PNGs (dark, light, native, Russian, empty, guest, offline, network error,
600 games, compact 420 px, medium 760 px, …). `STAGE4=1` renders only the Stage IV-A screens (News v9 / v7 /
filters / light / RU / offline / 420 px, game Updates, publisher form, profile Reviews, Home latest news). Needs Chrome and `lucide-static` (icons only for the pictures; set
`ICONS_DIR` to its `icons` folder). These are **not** Obsidian screenshots: Obsidian's own CSS variables are stubbed, so the
Native theme only approximates a real theme. Not part of the build or the plugin ZIP.

### UI QA matrix and layout check (`scripts/ui-harness/qa.sh`)

`bash scripts/ui-harness/qa.sh <out-dir> [shots|check]`: every screen (`qa-*` scenarios in `harness.ts`: home, news,
long reviews, library, catalog, game tabs, friends, notifications, profile with many stats / long names / empty,
auth, offline) × widths × Dark / Light / Native as PNG (`<screen>-<theme>-<width>[-ru].png`), and a check at
360/420/760/1280/1600 px: no element wider than the content area (`scrollWidth <= clientWidth`) and every block of
the page column on one left edge. `SCREENS`, `WIDTHS`, `THEMES`, `LANGS`, `HEIGHT` narrow or change the matrix; exit
1 on a problem. CI runs the check in EN and RU (icons are not needed for it).

## Manual test in Obsidian (owner, before a release)

Step by step for Windows, with an isolated test Supabase project (in Russian): `docs/MANUAL_TEST_WINDOWS.md`.
Use a **test vault**, not your main one.

1. Copy `main.js`, `manifest.json`, `styles.css` from the PR build (or `npm run build`) into
   `<test vault>/.obsidian/plugins/obsigama/`; install HELLVAULT and Mini Old Games from the community directory.
2. Sign in, open the catalog, library, friends, a profile, a game page with reviews ("Show more").
3. In a game, turn on "Connect to ObsiGama", allow it, finish a run; check runs and stats in the hub library.
4. Turn Online / sync off: the hub shows "On this device" with installed games and local progress; Play works.
   Play a few runs, turn it back on, check the runs arrive once.
5. Settings → custom server: paste only a URL (no key) → Apply: a notice explains the problem and the hub keeps working
   on the official server, with a banner "Game sync is paused". Finish a run in a game: it is **not** sent (game
   status "not configured"). Press "Sync to the built-in server" → dialog → confirm: the run arrives. Change the
   field again: sync is paused again. Clear both fields → Apply.
6. Account switch: with a game linked to account A, sign out and sign in as B (or with a second test account), play a
   run: the game's settings show "1+ not assigned to an account" and nothing is sent to A or B. Switch back to A: still
   not sent. Press "Add to @A": it arrives once.
7. Reviews (after migration 7): with a "friends only" profile, write a review; check from a non-friend account and
   signed out that it is hidden (and not counted), from a friend that it is shown; turn on "Show my game reviews to
   everyone" in the profile editor: visible to everyone.
8. Sign out: the hub returns to the signed-out catalog; switch accounts quickly while the bell is loading: the other
   account's notifications never appear.
9. A/B race: link a game (SDK 0.2.0 build) in A and B; on a **test** project slow down `ingest_log` inserts (SQL in
   `docs/MANUAL_TEST_WINDOWS.md`), finish a run in A and switch to B within 5 s: the run is counted once for A and
   nothing for B. Remove the slow-down trigger afterwards.
10. Account menu: signed in, click the nickname (chevron): "Signed in as @name", My profile, Switch account, Sign out.
    Sign out: the hub shows the signed-out catalog, the bell and nickname are gone, no old name or notifications; the
    sign-in form has no email or password from before. Games keep their saves; a run played now is "not assigned".
11. Switch A → B → A (sign out, sign in as the other): each account shows only its own library, friends, notifications
    and review state; restart Obsidian after each step: the signed-in account (or none, after a sign-out) comes back.
12. Create account with email confirmation on: the hub stays signed out and says "confirm your email, you are not
    signed in yet"; after confirming, Sign in works. Creating an account while signed in as A signs A out first.
