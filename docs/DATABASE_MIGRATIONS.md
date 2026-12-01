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
| 7 | `20261201100000_stage1_reliability_security.sql` | Stage I (1.2.0), see below | **not applied** – owner applies after backup |

## Migration 7: Stage I reliability and security

One transaction (`begin … commit`): if any statement fails, nothing is changed.
Additive only: no table, column or row is deleted, no column type is narrowed.

| Change | Why | Risk |
|---|---|---|
| `play_sessions.runs int default 1` (check 1–100000) | one row can stand for several runs (offline roll-ups) | none: default 1 keeps old rows and old clients identical |
| `on_play_session()` counts `runs` | library/profile run counters stay exact | trigger replaced in place; same result for runs = 1 |
| `_apply_stat_v2(…, runs)` | per-event cap = `max_delta × runs` for roll-ups | internal, revoked from API roles; delegates to `_apply_stat` for runs = 1 |
| `ingest_batch_v2(game, manifest, events, client)` | `sessions` roll-ups, `n` on deltas, `statAt` in snapshots, per-user lock, 256 KB limit, bad values rejected per event | new function; `ingest_batch` (v1) is unchanged for released games |
| `server_info()` | lets the hub learn the schema (7) and features without trial and error | anon-readable, returns only version info |
| `my_notifications_summary`, `get_game_reviews_page`, `my_friends_page` | one request for the bell; paged lists | new read-only functions; the old ones stay |
| `public.server_config` (key/value, RLS on, no policies) | optional `public_url` so avatar URLs must point to this project | empty by default (no behaviour change until the owner inserts `public_url`) |
| Trigger `profiles_check_avatar` | `avatar_url` must be `<host>/storage/v1/object/public/avatars/<own id>/avatar.webp[?v=digits]` | rejects new tracking URLs; existing rows are not re-checked (trigger runs on insert/update of `avatar_url` only) |
| `games_launch_command_check` (`<plugin_id>:<command>`) | a catalog entry cannot run another plugin's command | added `not valid`, then validated: fails (and rolls back the whole migration) only if a current row is wrong; both current rows pass |
| `games_icon_url_check` (storage `game-icons/*.webp`) | catalog icons only from the project's storage | same as above |
| Grants | new functions: `authenticated` (and `anon` only for public reads); `anon` loses `upsert_review`/`delete_review` (they needed a user anyway) | none for signed-in players |

Tested on Postgres 17 with the Supabase stub (`supabase/tests/stub_supabase.sql`):
fresh install (1→7) and upgrade (1→6 with data, then 7), plus a second run of 7. See `docs/TESTING.md`.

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
2. **Pre-check** (read-only; should return no rows; a row here would make step 3 roll back, so fix that game first):
   ```sql
   select id, plugin_id, launch_command, icon_url from public.games
   where (launch_command is not null and not (starts_with(launch_command, plugin_id || ':')
          and launch_command ~ '^[A-Za-z0-9._-]+:[A-Za-z0-9._:-]{1,100}$'))
      or (icon_url is not null and icon_url !~ '^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/storage/v1/object/public/game-icons/[A-Za-z0-9/_.-]+\.webp$');
   ```
3. **Apply.** SQL Editor → New query → paste the whole file → Run. Expect `Success. No rows returned`.
4. **Check.** `select public.server_info();` → `"schema": 7`. Then sign in from a test vault and finish one run in a game.
5. **Optional.** Pin avatar URLs to this project:
   `insert into public.server_config(key, value) values ('public_url', 'https://eravzmmusvdtsqsxplij.supabase.co') on conflict (key) do update set value = excluded.value;`

### Rollback

Hub 1.1.0 and the released games never call the new functions, so leaving migration 7 in place is always safe.
If something must be undone without restoring a backup, run this (it removes only checks and one function, no user data; the `runs` column and the other new read functions stay; tested on the scratch database):

```sql
begin;
drop trigger if exists profiles_check_avatar on public.profiles;
alter table public.games drop constraint if exists games_launch_command_check;
alter table public.games drop constraint if exists games_icon_url_check;
drop function if exists public.ingest_batch_v2(text, int, jsonb, jsonb);
commit;
```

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
