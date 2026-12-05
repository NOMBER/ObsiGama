-- The rollback (supabase/procedures/stage1/04_rollback.sql) works, leaves the 1.1 path (ingest_batch) intact,
-- and migration 7 can be applied again afterwards. Runs on the upgrade-path database after stage1.sql.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

\i supabase/procedures/stage1/04_rollback.sql
select pg_temp.ok(to_regprocedure('public.ingest_batch_v2(text, integer, jsonb, jsonb)') is null, 'rollback removes ingest_batch_v2');
-- review privacy stays after the rollback (rolling it back would expose friends-only reviews again)
select pg_temp.ok(exists (select 1 from pg_policies where tablename = 'reviews' and policyname = 'reviews visible'), 'review privacy kept after rollback');

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select pg_temp.ok((ingest_batch('hellvault', 1, '[{"idem":"rb1","at":1700000000000,"type":"session","payload":{"durationMs":1000}}]'::jsonb)
  -> 'results' -> 0 ->> 'status') = 'accepted', 'ingest_batch works after the rollback');
reset role;

\i supabase/migrations/20261201100000_stage1_reliability_security.sql
select pg_temp.ok(public.server_info() ->> 'schema' = '7', 'migration 7 applies again after the rollback');
\echo ROLLBACK TESTS PASSED
