# Server acceptance procedure: draft migrations v8 (levels) and v9 (news)

Status: **prepared, nothing applied.** Production (`eravzmmusvdtsqsxplij`) is on schema v7. v8 and v9 live in
`supabase/drafts/` and were tested only on throwaway local / CI Postgres. Applying anything to a cloud project is the
owner's decision and action. Never run `supabase db push` against production without that decision.

## Audit result (Stage IV-A.1, local Postgres 17, `scripts/test-sql.sh` + `scripts/rehearse-migration.sh`)

| Check | v8 levels | v9 news |
|---|---|---|
| Needs | migration 7 (production has it) | migration 7 (`can_view_reviews`, `reviews_public`); v8 optional |
| Changes existing objects | only `server_info()` (schema 8, feature `levels`); adds `level_of`, `player_xp` (internal), `get_levels` | only `server_info()` (schema 9, feature `news`, `levels` listed only if v8 exists); adds tables `game_news`, `news_editors`, `news_write_log` and feed / publish RPCs |
| Tables / columns / data of users | none added or changed | no existing table changed |
| Rerun | applied twice in a row: identical function definitions | applied twice in a row: ok (tests rerun) |
| Rollback | rollback file restores schema 7 `server_info`, drops the 3 functions; no data to restore | rollback drops v9 objects **including news rows**; restores schema 8 or 7 |
| Order | **v8 before v9.** If v8 is applied after v9, v8's `server_info()` hides `news` (schema shows 8) until v9 is applied again | see left |
| Access | `player_xp` not executable by anon / authenticated; `get_levels` honours `can_view` (private profiles hidden), max 50 ids, duplicates once | publishing: `can_publish_news` = `games.developer_id` or `news_editors`; anon cannot write; no direct writes to `game_news`; readers see published rows of listed games |
| XP double count | XP is computed on read from de-duplicated sources (`user_library`, `user_achievements`, `user_badges`); replayed batch adds no XP (tested) | – |
| Levels on existing data | derived from stored runs / playtime: **accounts whose runs were lost by SDK 0.1.x (see DEVELOPMENT_STATUS, HELLVAULT) get too little XP.** No backfill is done (owner rule) | – |
| Review privacy | – | feed rows filtered per viewer with `can_view_reviews()` (tested) |
| Old clients | 1.1 / 1.2 / 2.0 clients ignore unknown `server_info` fields; the 2.0 client calls `get_levels` only when `levels` is listed | 2.0 client uses `get_feed` only when `news` is listed, otherwise the v7 path |

Test counts on the local run: 403 `ok` lines in total; v8 tests, rollback and re-apply ok; v9 on v7+v8 and on v7 alone
ok; migration 7 rehearsal passed.

## Procedure (owner, when decided)

0. Decide: v8 only, v9 only, or both. For both, the order is **v8 then v9**.
1. Rehearse on a scratch copy: `bash scripts/test-sql.sh` (fresh install, upgrade path, drafts, rollbacks).
2. Optional but recommended: apply to a separate test project first (Free plan allows 2 active projects; production is one).
3. **Backup** production (Free plan has no automatic backups): `supabase db dump` roles / schema / data, or
   `pg_dump -Fc`, as described in `docs/DATABASE_MIGRATIONS.md` ("Before applying"). Keep it off-site.
4. **Preflight (read-only)** in the SQL editor:
   ```sql
   select server_info();                                  -- expect schema 7 before v8/v9
   select count(*) from public.profiles;
   select count(*) from public.user_library;
   select count(*) from public.user_achievements;
   select count(*) from public.reviews;
   ```
   Save the results.
5. **Apply v8** (if wanted): paste the whole `supabase/drafts/20261208100000_v8_levels.sql` → Run. Expect success.
6. **Verify v8:**
   ```sql
   select server_info();                                  -- schema 8, features include "levels"
   select public.level_of(0), public.level_of(100), public.level_of(4500);   -- 1, 2, 10
   select has_function_privilege('anon', 'public.player_xp(uuid)', 'execute');  -- false
   ```
   In the plugin (2.0.0): the profile level card shows a level instead of "Levels and XP arrive with a server update".
7. **Apply v9** (if wanted): paste `supabase/drafts/20261209100000_v9_news_community.sql` → Run.
8. **Verify v9:**
   ```sql
   select server_info();                                  -- schema 9, features include "news" (+ "levels" if v8 applied)
   select count(*) from public.game_news;                 -- 0
   select has_table_privilege('authenticated', 'public.game_news', 'insert');  -- false
   ```
   Then set publishers (owner only), e.g. `insert into public.news_editors (user_id, game_id) values ('<owner uuid>', null);`.
   In the plugin: News shows official posts once published; until then it says the server update is needed only if
   `news` is not listed.
9. Compare the row counts from step 4: they must be unchanged.
10. Move the applied draft file(s) to `supabase/migrations/` in a normal commit on the stage branch (owner decision),
    and update `docs/DATABASE_MIGRATIONS.md`.

## Rollback

- v9: export `game_news` first if it has real posts, then run `supabase/drafts/20261209100000_v9_news_community_rollback.sql`.
- v8: run `supabase/drafts/20261208100000_v8_levels_rollback.sql` (after the v9 rollback if v9 is applied; otherwise
  `server_info()` goes back to schema 7 while v9 objects remain and `news` is no longer announced).
- Last resort: restore the backup into a **new** project and compare; data written after the backup is lost there.
- Old and new plugin versions keep working on schema 7, 8 or 9 (feature detection through `server_info()`).
