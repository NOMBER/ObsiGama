-- The rollback from docs/DATABASE_MIGRATIONS.md works, leaves the 1.1 path (ingest_batch) intact,
-- and migration 7 can be applied again afterwards. Runs on the upgrade-path database after stage1.sql.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

begin;
drop trigger if exists profiles_check_avatar on public.profiles;
alter table public.games drop constraint if exists games_launch_command_check;
alter table public.games drop constraint if exists games_icon_url_check;
drop function if exists public.ingest_batch_v2(text, int, jsonb, jsonb);
commit;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select pg_temp.ok((ingest_batch('hellvault', 1, '[{"idem":"rb1","at":1700000000000,"type":"session","payload":{"durationMs":1000}}]'::jsonb)
  -> 'results' -> 0 ->> 'status') = 'accepted', 'ingest_batch works after the rollback');
reset role;

\i supabase/migrations/20261201100000_stage1_reliability_security.sql
select pg_temp.ok(public.server_info() ->> 'schema' = '7', 'migration 7 applies again after the rollback');
\echo ROLLBACK TESTS PASSED
