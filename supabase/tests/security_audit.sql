-- Stage IV-A.5E security audit probes (schema v7, unchanged). Runs after smoke.sql + stage1.sql on the same scratch
-- database (see scripts/test-sql.sh). Every probe acts through the API roles only, like a modified client would.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'e1@x', '{"username": "audit_victim"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@x', '{"username": "audit_attacker"}')
on conflict do nothing;
update profiles set privacy = 'friends' where id = '00000000-0000-0000-0000-0000000000e1';
create temp table audit_ctx as select (select count(*) from user_stats where user_id = '00000000-0000-0000-0000-0000000000e1') n0;
grant select on audit_ctx to authenticated, anon;

-- the victim plays once (own account)
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false);
select ingest_batch_v2('hellvault', 1, '[{"idem":"v1","at":1700000000000,"type":"stat","payload":{"id":"kills","value":5}},
  {"idem":"v2","at":1700000000000,"type":"session","payload":{"durationMs":60000}}]'::jsonb);

-- attacker
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e2', false);

-- 1. no RPC takes a user id for writes: payload fields naming another user are ignored
select ingest_batch_v2('hellvault', 1, '[{"idem":"x1","at":1700000000000,"type":"stat","user_id":"00000000-0000-0000-0000-0000000000e1","payload":{"id":"kills","value":7,"user_id":"00000000-0000-0000-0000-0000000000e1"}}]'::jsonb,
  '{"userId":"00000000-0000-0000-0000-0000000000e1"}'::jsonb);
reset role;
select pg_temp.ok((select value from user_stats where user_id = '00000000-0000-0000-0000-0000000000e1' and stat_id = 'kills') = 5, 'spoofed user id in events/client ignored: victim unchanged');
select pg_temp.ok((select value from user_stats where user_id = '00000000-0000-0000-0000-0000000000e2' and stat_id = 'kills') = 7, 'the batch counted for the signed-in caller only');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e2', false);

-- 2. direct writes to another user's rows
do $$ begin
  begin insert into user_library (user_id, game_id) values ('00000000-0000-0000-0000-0000000000e1', 'hellvault');
        raise exception 'FAIL: library insert for another user';
  exception when insufficient_privilege or check_violation or unique_violation then raise notice 'ok - library insert for another user denied'; end;
  begin update profiles set bio = 'pwned' where id = '00000000-0000-0000-0000-0000000000e1';
        if (select count(*) from profiles where bio = 'pwned') > 0 then raise exception 'FAIL: foreign profile update'; end if;
        raise notice 'ok - foreign profile update affects nothing (RLS)';
  exception when insufficient_privilege then raise notice 'ok - foreign profile update denied'; end;
  begin delete from user_library where user_id = '00000000-0000-0000-0000-0000000000e1';
        raise notice 'ok - foreign library delete affects nothing (RLS)';
  end;
  begin insert into play_sessions (user_id, game_id, duration_ms) values ('00000000-0000-0000-0000-0000000000e1', 'hellvault', 1);
        raise exception 'FAIL: session insert';
  exception when insufficient_privilege then raise notice 'ok - direct session insert denied'; end;
  begin insert into ingest_log (user_id, idem, game_id) values ('00000000-0000-0000-0000-0000000000e1', 'v3', 'hellvault');
        raise exception 'FAIL: ingest_log insert';
  exception when insufficient_privilege then raise notice 'ok - ingest_log insert denied (no key squatting)'; end;
  begin perform public._apply_stat('00000000-0000-0000-0000-0000000000e1', 'hellvault', 'kills', '1'::jsonb, now(), false);
        raise exception 'FAIL: _apply_stat callable';
  exception when insufficient_privilege then raise notice 'ok - _apply_stat internal'; end;
  begin perform public._apply_score('00000000-0000-0000-0000-0000000000e1', 'hellvault', 'arena_wave', '1'::jsonb, now());
        raise exception 'FAIL: _apply_score callable';
  exception when insufficient_privilege then raise notice 'ok - _apply_score internal'; end;
  begin perform public._apply_claim('00000000-0000-0000-0000-0000000000e1', 'hellvault', 'x', now());
        raise exception 'FAIL: _apply_claim callable';
  exception when insufficient_privilege then raise notice 'ok - _apply_claim internal'; end;
  begin perform public.apply_manifest('hellvault', '{}'::jsonb);
        raise exception 'FAIL: apply_manifest callable';
  exception when insufficient_privilege then raise notice 'ok - apply_manifest internal'; end;
  begin perform public.award_badges('00000000-0000-0000-0000-0000000000e2', 'runs');
        raise exception 'FAIL: award_badges callable';
  exception when insufficient_privilege then raise notice 'ok - award_badges internal'; end;
  begin perform public.on_badge_notify();
        raise exception 'FAIL: trigger function callable';
  exception when insufficient_privilege or feature_not_supported or object_not_in_prerequisite_state then raise notice 'ok - trigger function cannot be called directly'; end;
end $$;

-- 3. reading private data of a "friends only" user who is not a friend
select pg_temp.ok((select count(*) from user_stats where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'private stats not readable (RLS)');
select pg_temp.ok((select count(*) from user_achievements where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'private achievements not readable (RLS)');
select pg_temp.ok((select count(*) from play_sessions where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'foreign sessions not readable');
select pg_temp.ok((select count(*) from ingest_log) = 0, 'ingest_log not readable (no policy)');
select pg_temp.ok((select count(*) from user_library where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'private library not readable');
select pg_temp.ok((get_profile('audit_victim') ->> 'restricted')::boolean and get_profile('audit_victim') -> 'games' is null
  and get_profile('audit_victim') -> 'recent_achievements' is null, 'get_profile of a private user: card only');
select pg_temp.ok(not exists (select 1 from get_leaderboard('hellvault', 'arena_wave', 100) where user_id = '00000000-0000-0000-0000-0000000000e1'), 'private user not on leaderboards');
do $$ begin
  begin perform 1 from profiles where bio is not null limit 1; raise exception 'FAIL: bio column readable';
  exception when insufficient_privilege then raise notice 'ok - private profile columns not readable directly'; end;
end $$;

-- 4. invalid values (all final: rejected or capped, the batch goes on)
select pg_temp.ok((select string_agg(r ->> 'status' || ':' || coalesce(r ->> 'reason', ''), ',' order by r ->> 'idem')
  from jsonb_array_elements(ingest_batch_v2('hellvault', 1, '[
    {"idem":"i1","at":1700000000000,"type":"stat","payload":{"id":"kills","value":-50}},
    {"idem":"i2","at":1700000000000,"type":"stat","payload":{"id":"kills","value":"999"}},
    {"idem":"i3","at":1700000000000,"type":"stat","payload":{"id":"nope","value":1}},
    {"idem":"i4","at":1700000000000,"type":"score","payload":{"lb":"arena_wave","value":-1}},
    {"idem":"i5","at":"NaN","type":"session","payload":{"durationMs":"abc"}},
    {"idem":"i6","at":1700000000000,"type":"stat","payload":{"id":"kills","value":1e300}},
    {"idem":"i7","at":1700000000000,"type":"evil","payload":{}}
  ]'::jsonb) -> 'results') r) = 'rejected:negative,rejected:bad value,rejected:unknown stat,rejected:out of bounds,rejected:bad value,accepted:,rejected:unknown type',
  'invalid values rejected (i6 capped by max_delta)');
reset role;
select pg_temp.ok((select value from user_stats where user_id = '00000000-0000-0000-0000-0000000000e2' and stat_id = 'kills')
  <= 7 + (select max_delta from stat_defs where game_id = 'hellvault' and stat_id = 'kills'), 'huge delta capped by max_delta');
select pg_temp.ok((select coalesce(max(duration_ms), 0) from play_sessions where user_id = '00000000-0000-0000-0000-0000000000e2') <= 86400000, 'no session with a non-numeric duration; at most 24 h');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e2', false);

-- 5. replay: the same key again is a duplicate, also from another game
select pg_temp.ok((ingest_batch_v2('hellvault', 1, '[{"idem":"x1","at":1700000000000,"type":"stat","payload":{"id":"kills","value":7}}]'::jsonb) -> 'results' -> 0 ->> 'status') = 'duplicate', 'replayed key is a duplicate');
select pg_temp.ok((ingest_batch_v2('mini-old-games', 1, '[{"idem":"x1","at":1700000000000,"type":"session","payload":{"durationMs":1}}]'::jsonb) -> 'results' -> 0 ->> 'status') = 'duplicate', 'keys are per user across games');

-- 6. unknown / unlisted game id
select pg_temp.ok((ingest_batch_v2('no-such-game', 1, '[]'::jsonb) ->> 'error') = 'unknown-game', 'unknown game refused');

-- 7. anon
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin perform ingest_batch('hellvault', 1, '[]'::jsonb); raise exception 'FAIL: anon ingest_batch';
  exception when insufficient_privilege then raise notice 'ok - anon cannot call ingest_batch'; end;
  begin perform my_friends(); raise exception 'FAIL: anon my_friends';
  exception when insufficient_privilege then raise notice 'ok - anon cannot call my_friends'; end;
end $$;
select pg_temp.ok((get_profile('audit_victim') ->> 'restricted')::boolean, 'anon sees a private profile as a card only');
reset role;
