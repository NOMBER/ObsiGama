# Database migrations

Apply in this order (file names sort in the right order). Never edit a file that was applied in production;
add a new one with a later timestamp. Every file is safe to run more than once.

| # | File | What it does | Production (`eravzmmusvdtsqsxplij`) |
|---|---|---|---|
| 1 | `20261111100000_init_schema.sql` | Tables, RLS, ingest_batch, profiles, friends, storage buckets | applied |
| 2 | `20261111100100_seed_badges_and_games.sql` | Badges and the first catalog rows | applied |
| 3 | `20261120100000_real_games.sql` | HELLVAULT and Mini Old Games manifests | applied |
| 4 | `20261120120000_mini_old_games_caps.sql` | Per-run caps for Mini Old Games | applied |
| 5 | `20261125100000_notifications.sql` | Notifications and their RPCs | applied |
| 6 | `20261125100100_reviews_and_catalog.sql` | Reviews RPCs, `launch_command`, `in_store`, icon URLs | applied |
| 7 | `20261201100000_stage1_reliability_security.sql` | Stage I (1.2.0), see below **applied** (8 Dec 2026, owner; preflight, verify and row counts passed). **Frozen: never edit.** |

| 8 (draft) | `supabase/drafts/20261208100000_v8_levels.sql` | Levels: `level_of`, `player_xp` (internal), `get_levels`, `server_info()` schema 8 | **PENDING, not applied anywhere.** Not in `supabase/migrations/`. |
| 9 (draft) | `supabase/drafts/20261209100000_v9_news_community.sql` | News & feed: `game_news`, `news_editors`, `get_feed`, `get_game_news`, `upsert_game_news`, `retract_game_news`, `server_info()` schema 9 | **PENDING, not applied anywhere.** Not in `supabase/migrations/`. |

## Pending: draft migration v9 (news & community feed, Stage IV-A)

Status: **pending owner decision. Not applied to production or any Supabase project.** Runs only on throwaway
Postgres (`scripts/test-sql.sh`): on v7 + v8 (apply → `supabase/tests/v9_news.sql` → rollback → schema 8 with
levels is back → apply twice → tests again) and on v7 alone (apply → tests → rollback → schema 7; then v9, v8, v9
again → schema 9 lists levels + news; roll both back → schema 7).

- **Dependency / order:** needs migration 7 (uses `can_view_reviews`, `reviews_public`). v8 is optional. Apply v8
  first if both are wanted; if v8 is applied after v9, apply v9 again (v8 replaces `server_info()` and would hide
  `news`). `server_info()` in v9 lists `levels` only when `get_levels` exists.
- New: table `game_news` (RLS: published entries of listed games readable; no client writes), `news_editors` and
  `news_write_log` (no client access), index `reviews_feed_idx`. No existing table, policy or RPC is changed except
  `server_info()`.
- Permissions on the server: `can_publish_news(game)` = `games.developer_id` or a `news_editors` row; `anon`
  cannot call the write RPCs; `news_json` is internal.
- Dedupe (partial unique indexes), rate limits (20 new / 60 writes per user per 24 h), page size ≤ 50, keyset
  cursors, privacy per row with `can_view_reviews()`; no fan-out, new games derived from `games.created_at`.
- Rollback: `supabase/drafts/20261209100000_v9_news_community_rollback.sql` (drops v9 objects including news rows;
  restores schema 8 or 7). Export `game_news` first if it has real posts.
- To ship (owner): back up, move the file to `supabase/migrations/` keeping the timestamp (after v8 if v8 ships),
  apply in a test project, check `server_info()`, then production. Add publishers with SQL, for example
  `insert into public.news_editors (user_id, game_id) values ('<owner uuid>', null);`.

## Pending: draft migration v8 (levels, Stage III)

Status: **pending owner decision. Not applied to production, not applied to any Supabase project.** It runs only on
throwaway Postgres in CI and locally (`scripts/test-sql.sh`: apply → `supabase/tests/v8_levels.sql` → rollback →
check schema 7 is back → apply again). The file sits in `supabase/drafts/` so `supabase db push` and the
`supabase/migrations/*.sql` loop never pick it up.

- Additive only: 3 functions and a new `server_info()`. No table, no column, no trigger, no RLS change, no change to
  `ingest_batch` / `ingest_batch_v2` or any existing RPC. Rules and reasoning: `docs/LEVELS.md`.
- Privacy: `get_levels` returns only players the caller may see (`can_view`: self, public profile, accepted friend);
  at most 50 per call. `player_xp` has no privacy check and is **not executable** by `anon` / `authenticated`.
- Cost: one small aggregate per player shown; the client calls it only when `server_info()` lists `levels`, so
  today's production server (schema 7) never receives a `get_levels` call.
- Rollback: `supabase/drafts/20261208100000_v8_levels_rollback.sql` (drops the 3 functions, restores the schema 7
  `server_info()`). No data to restore.
- To ship (owner): back up as for migration 7, move the file to `supabase/migrations/` (keep the timestamp), apply
  it in a test project first, then production; after that the hub shows real levels without a plugin update.

## Migration 7: Stage I reliability and security

One transaction (`begin … commit`): if any statement fails, nothing is changed.
No table, column or row is deleted, no column type is narrowed. One column is widened
(`play_sessions.duration_ms` integer → bigint).

**Status (8 Dec 2026): migration 7 is applied in production and frozen.** The owner ran preflight, the migration, verify
and the row-count comparison; all passed. The file must not be edited any more (sha256 of the file in this branch when it was frozen:
`4e9966221072989ae1933e48350eb0d1d9a6f54b97dceaba5645190140308544`). Any database change from now on is a new migration (8, later timestamp). The UI work after this date (sign-out
menu, sign-up flow) needed no database change.

**Why migration 7 was amended instead of adding migration 8 (5 Dec 2026, before it was applied):** migration 7 has not been applied to
production or any other shared database, so the review fixes (bigint play time, review privacy) went into the same
file. One Stage I migration means one backup, one apply, one verify and one rollback file for the owner. Rule that
now applies: migration 7 is applied in production, so it is frozen like 1–6 and changes go into migration 8.

| Change | Why | Risk |
|---|---|---|
| `play_sessions.runs int default 1` (check 1–100000) | one row can stand for several runs (offline roll-ups) | none: default 1 keeps old rows and old clients identical |
| `play_sessions.duration_ms` integer → **bigint** | a roll-up of many runs can exceed 2147483647 ms (~24.8 days); before, `ingest_batch_v2` clamped it and lost play time | the table is rewritten once under a short exclusive lock (preflight shows its size); every old value fits; v1 keeps writing ints into it |
| `on_play_session()` counts `runs` | library/profile run counters stay exact | trigger replaced in place; same result for runs = 1 |
| `_apply_stat_v2(…, runs)` | per-event cap = `max_delta × runs` for roll-ups | internal, revoked from API roles; delegates to `_apply_stat` for runs = 1 |
| `ingest_batch_v2(game, manifest, events, client)` | `sessions` roll-ups, `n` on deltas, `statAt` in snapshots, per-user lock, 256 KB limit, bad values rejected per event | new function; `ingest_batch` (v1) is unchanged for released games |
| `server_info()` | lets the hub learn the schema (7) and features without trial and error | anon-readable, returns only version info |
| `my_notifications_summary`, `get_game_reviews_page`, `my_friends_page` | one request for the bell; paged lists | new read-only functions; the old ones stay |
| `public.server_config` (key/value, RLS on, no policies) | optional `public_url` so avatar URLs must point to this project | empty by default (no behaviour change until the owner inserts `public_url`) |
| Trigger `profiles_check_avatar` | `avatar_url` must be `<host>/storage/v1/object/public/avatars/<own id>/avatar.webp[?v=digits]` | rejects new tracking URLs; existing rows are not re-checked (trigger runs on insert/update of `avatar_url` only) |
| `games_launch_command_check` (`<plugin_id>:<command>`) | a catalog entry cannot run another plugin's command | added `not valid`, then validated: fails (and rolls back the whole migration) only if a current row is wrong; both current rows pass |
| `games_icon_url_check` (storage `game-icons/*.webp`) | catalog icons only from the project's storage | same as above |
| `profiles.reviews_public bool default false`, `can_view_reviews()`, policy `reviews visible` (replaces `reviews readable`), privacy-aware `get_game_reviews` + `get_game_reviews_page` | reviews of "friends only" profiles are hidden from non-friends unless the author opts in; counters count only visible reviews | existing users get `false` (safe default): their reviews disappear for strangers only if their profile is "friends only" (preflight shows how many); public profiles unchanged; same RPC signatures |
| Grants | new functions: `authenticated` (and `anon` only for public reads); `anon` loses `upsert_review`/`delete_review` (they needed a user anyway) | none for signed-in players |

Tested on Postgres 17 with the Supabase stub (`supabase/tests/stub_supabase.sql`):
fresh install (1→7) and upgrade (1→6 with data, then 7), plus a second run of 7, and the whole procedure below
rehearsed end to end by `scripts/rehearse-migration.sh` (locally and in CI). See `docs/TESTING.md`.

### Procedure files (`supabase/procedures/stage1/`)

| File | Changes data? | Use |
|---|---|---|
| `01_preflight.sql` | no (read-only transaction) | before: every row `ok`/`info`; a `BLOCKER` row means stop |
| `row_counts.sql` | no (read-only transaction) | before and after: save both results; no count may go down |
| migration 7 file | yes (one transaction) | apply |
| `03_verify.sql` | no (read-only transaction) | after: every row must say `ok` |
| `04_rollback.sql` | removes 3 checks + `ingest_batch_v2`, no user data | only if needed |
| `rehearsal_seed.sql` | scratch databases only | production-like data for the rehearsal |

### Before applying (owner)

1. **Backup** (checked against Supabase docs, Dec 2026: the **Free plan has no automatic backups**; Pro keeps 7 daily
   backups under Dashboard → *Database* → *Backups*). Make your own copy first, from your computer:
   - Supabase CLI (recommended, matches the server version):
     ```bash
     supabase login
     supabase db dump --db-url "$DB_URL" -f obsigama-m7-roles.sql --role-only
     supabase db dump --db-url "$DB_URL" -f obsigama-m7-schema.sql
     supabase db dump --db-url "$DB_URL" -f obsigama-m7-data.sql --use-copy --data-only
     ```
   - or `pg_dump` (version ≥ the server's Postgres):
     `pg_dump "$DB_URL" -Fc --no-owner -f obsigama-before-m7.dump`

   `DB_URL` is the connection string from Dashboard → *Connect* (Session pooler or direct), with your database password.
   Set it in your own terminal only; never paste the password into a chat, an issue or the repo. Keep the files
   off-site. Storage files (avatars, icons) are not in database dumps; migration 7 does not touch them.
2. **Preflight** (read-only): SQL Editor → paste `01_preflight.sql` → Run. Every row `ok` or `info`. A `BLOCKER`
   (e.g. a catalog row that fails the new checks) means step 3 would roll back: fix that first. Note the
   `reviews hidden after migration` and `play_sessions size` rows. Then run `row_counts.sql` and save the result.
   If a game row is reported, this lists it:
   ```sql
   select id, plugin_id, launch_command, icon_url from public.games
   where (launch_command is not null and not (starts_with(launch_command, plugin_id || ':')
          and launch_command ~ '^[A-Za-z0-9._-]+:[A-Za-z0-9._:-]{1,100}$'))
      or (icon_url is not null and icon_url !~ '^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/storage/v1/object/public/game-icons/[A-Za-z0-9/_.-]+\.webp$');
   ```
3. **Apply.** SQL Editor → New query → paste the whole migration file → Run. Expect `Success. No rows returned`.
   Best at a quiet time (the `play_sessions` rewrite takes a short exclusive lock).
4. **Verify.** Run `03_verify.sql`: every row `ok`. Run `row_counts.sql` again: no count lower than before.
   Then sign in from a test vault and finish one run in a game.
5. **Optional.** Pin avatar URLs to this project:
   `insert into public.server_config(key, value) values ('public_url', 'https://eravzmmusvdtsqsxplij.supabase.co') on conflict (key) do update set value = excluded.value;`

### Rollback

Hub 1.1.0 and the released games never call the new functions, so leaving migration 7 in place is always safe.
If something must be undone without restoring a backup, run `supabase/procedures/stage1/04_rollback.sql`
(it removes only the avatar trigger, the two catalog checks and `ingest_batch_v2`; no user data). Kept on purpose:
the `runs` column and `duration_ms bigint` (narrowing back could fail or lose play time), the new read-only
functions, and review privacy (rolling it back would expose friends-only reviews again). Tested in
`stage1_rollback.sql` and in the rehearsal (row counts unchanged, `ingest_batch` accepts runs, 7 re-applies).

Hub 1.2.0 then falls back to `ingest_batch` by itself (it treats "function not found" as an old server; tested in
`test/hub-sdk-compat.test.ts`). A full restore from the backup is the last resort and loses data written after it: restore into a **new** project
first, check it, and only then decide about production:

```bash
psql --single-transaction --variable ON_ERROR_STOP=1 \
  --file obsigama-m7-roles.sql --file obsigama-m7-schema.sql \
  --command 'SET session_replication_role = replica' --file obsigama-m7-data.sql \
  --dbname "$NEW_DB_URL"
# or, for the pg_dump file: pg_restore --no-owner -d "$NEW_DB_URL" obsigama-before-m7.dump
```
