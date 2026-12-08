-- DRAFT migration v8 (levels) checks. Runs on a throwaway database after all migrations, smoke.sql and stage1.sql
-- (scripts/test-sql.sh, "draft v8" step). Never run against production.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

reset role;
select pg_temp.ok(server_info() ->> 'schema' = '8', 'server_info reports schema 8');
select pg_temp.ok(server_info() -> 'features' ? 'levels', 'server_info lists the levels feature');
select pg_temp.ok(server_info() -> 'features' ? 'batched-events', 'older features still listed');

-- level curve (same numbers as test/levels.test.ts)
select pg_temp.ok(level_of(0) = 1 and level_of(-5) = 1 and level_of(null) = 1, 'level 1 at 0 XP');
select pg_temp.ok(level_of(99) = 1 and level_of(100) = 2, 'level 2 at 100 XP');
select pg_temp.ok(level_of(299) = 2 and level_of(300) = 3 and level_of(600) = 4, 'levels 3 and 4');
select pg_temp.ok(level_of(4499) = 9 and level_of(4500) = 10, 'level 10 at 4500 XP');
select pg_temp.ok(level_of(494999) = 99 and level_of(495000) = 100 and level_of(1000000000) = 100, 'highest level 100');

-- players for this file
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'd1@x', '{"username": "LevelPub"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'd2@x', '{"username": "LevelPriv"}'),
  ('00000000-0000-0000-0000-0000000000d3', 'd3@x', '{"username": "LevelOther"}');
update profiles set privacy = 'friends' where id = '00000000-0000-0000-0000-0000000000d2';
insert into achievements (game_id, ach_id, name, rule) values ('hellvault', 'v8_test', 'V8 test', '{"claim": true}')
  on conflict do nothing;

-- d1: 3 runs + 2 min in one game; 5000 runs (cap 1000) + ~16,667 min (cap 6000) in another; 1 achievement; welcome badge
insert into user_library (user_id, game_id, runs, playtime_ms) values
  ('00000000-0000-0000-0000-0000000000d1', 'hellvault', 3, 125000),
  ('00000000-0000-0000-0000-0000000000d1', 'mini-old-games', 5000, 1000000000);
insert into user_achievements (user_id, game_id, ach_id, unlocked_at, source)
  values ('00000000-0000-0000-0000-0000000000d1', 'hellvault', 'v8_test', now(), 'claim');
-- badges are awarded by the existing triggers (welcome, first game, first achievement): count them, do not guess
select count(*) as nb from user_badges where user_id = '00000000-0000-0000-0000-0000000000d1' \gset
select pg_temp.ok(:nb >= 1, 'd1 has badges from the existing rules');
select pg_temp.ok(player_xp('00000000-0000-0000-0000-0000000000d1') = 17 + 11000 + 50 + 100 * :nb, 'XP: runs and minutes capped per game, achievements, badges');

-- privacy: anonymous visitors see public players only, never private ones
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select get_levels(array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2']::uuid[]) as l \gset
select pg_temp.ok(jsonb_array_length(:'l'::jsonb) = 1, 'anon: private player left out');
select pg_temp.ok((:'l'::jsonb -> 0 ->> 'xp')::bigint = 11067 + 100 * :nb and (:'l'::jsonb -> 0 ->> 'level')::int = 15, 'public player: level 15 (10500 <= XP < 12000)');
select pg_temp.ok(not has_function_privilege('anon', 'public.player_xp(uuid)', 'execute'), 'anon cannot call player_xp');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.player_xp(uuid)', 'execute'), 'authenticated cannot call player_xp');

-- a signed-in stranger does not see the private player either; the player sees themself
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
select pg_temp.ok(jsonb_array_length(get_levels(array['00000000-0000-0000-0000-0000000000d2']::uuid[])) = 0, 'stranger: private player left out');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', false);
select pg_temp.ok(jsonb_array_length(get_levels(array['00000000-0000-0000-0000-0000000000d2']::uuid[])) = 1, 'self: own level visible');
select pg_temp.ok(get_levels(null) = '[]'::jsonb and get_levels('{}') = '[]'::jsonb, 'empty input, empty answer');
select pg_temp.ok(jsonb_array_length(get_levels(array_fill('00000000-0000-0000-0000-0000000000d1'::uuid, array[60]))) = 1, 'duplicates counted once');

-- at most 50 players per call
reset role;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000e' || lpad(to_hex(i), 4, '0'))::uuid, 'bulk' || i || '@x', '{}' from generate_series(1, 55) i;
set role anon;
select pg_temp.ok(jsonb_array_length(get_levels(array(select ('00000000-0000-0000-0000-0000000e' || lpad(to_hex(i), 4, '0'))::uuid from generate_series(1, 55) i))) = 50, 'at most 50 players per call');

-- idempotent by construction: a replayed batch changes nothing, so XP stays the same
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
select ingest_batch_v2('mini-old-games', 2, '[{"idem": "v8s1", "at": 1700000000000, "type": "sessions", "payload": {"count": 4, "durationMs": 180000, "longestMs": 60000, "day": "2023-11-14"}}]'::jsonb) \gset
reset role;
select player_xp('00000000-0000-0000-0000-0000000000d3') as xp1 \gset
set role authenticated;
select ingest_batch_v2('mini-old-games', 2, '[{"idem": "v8s1", "at": 1700000000000, "type": "sessions", "payload": {"count": 4, "durationMs": 180000, "longestMs": 60000, "day": "2023-11-14"}}]'::jsonb) \gset
reset role;
select pg_temp.ok(player_xp('00000000-0000-0000-0000-0000000000d3') = :xp1, 'replayed batch adds no XP');
select pg_temp.ok(:xp1 >= 4 * 5 + 3 + 100, 'runs and minutes of the batch count once');
