-- Migration 7 preflight. READ-ONLY: changes nothing (runs in a read-only transaction).
-- Run in the Supabase SQL Editor (or psql) BEFORE applying migration 7. Every row should say ok or info;
-- a BLOCKER row means migration 7 would roll back (nothing would change) — fix that first.
begin transaction read only;

with
fn as (select
  to_regprocedure('public.ingest_batch(text, integer, jsonb)') is not null as v1,
  to_regprocedure('public.get_game_reviews(text, integer)') is not null as reviews_rpc,
  to_regclass('public.notifications') is not null as notifications,
  to_regprocedure('public.server_info()') is not null as m7),
bad_games as (
  select count(*) as n from public.games
   where (launch_command is not null and not (starts_with(launch_command, plugin_id || ':')
          and launch_command ~ '^[A-Za-z0-9._-]+:[A-Za-z0-9._:-]{1,100}$'))
      or (icon_url is not null and icon_url !~ '^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/storage/v1/object/public/game-icons/[A-Za-z0-9/_.-]+\.webp$')),
dur as (select data_type from information_schema.columns
         where table_schema = 'public' and table_name = 'play_sessions' and column_name = 'duration_ms'),
hidden as (select count(*) as n, count(distinct r.user_id) as authors
             from public.reviews r join public.profiles p on p.id = r.user_id where p.privacy = 'friends')
select 'postgres' as check, 'info' as status, version() as detail
union all select 'migrations 1-6 present',
  case when fn.v1 and fn.reviews_rpc and fn.notifications then 'ok' else 'BLOCKER' end,
  format('ingest_batch=%s get_game_reviews=%s notifications=%s', fn.v1, fn.reviews_rpc, fn.notifications) from fn
union all select 'migration 7 state', 'info',
  case when fn.m7 then 'already applied: running it again is safe (idempotent)' else 'not applied yet' end from fn
union all select 'catalog rows vs new checks',
  case when n = 0 then 'ok' else 'BLOCKER' end,
  case when n = 0 then 'all games rows pass launch_command / icon_url checks'
       else n || ' games row(s) would fail the new checks: see docs/DATABASE_MIGRATIONS.md step 2' end from bad_games
union all select 'play_sessions.duration_ms', 'info',
  coalesce((select data_type from dur), '?') || case when (select data_type from dur) = 'integer'
    then ' -> widened to bigint (one table rewrite under a short exclusive lock)' else '' end
union all select 'play_sessions size', 'info',
  (select count(*) from public.play_sessions) || ' rows, ' || pg_size_pretty(pg_total_relation_size('public.play_sessions'))
union all select 'reviews hidden after migration', 'info',
  n || ' review(s) by ' || authors || ' friends-only author(s) become visible to friends only (authors can opt in)' from hidden
union all select 'avatar URLs not re-checked', 'info',
  (select count(*) from public.profiles where avatar_url is not null
     and avatar_url !~ '/storage/v1/object/public/avatars/[0-9a-f-]{36}/avatar\.webp(\?v=[0-9]+)?$')
  || ' existing avatar_url value(s) do not match the new rule; they stay until the user changes the avatar';

rollback;
