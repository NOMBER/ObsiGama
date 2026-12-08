-- Stage I (migration 7) checks. Runs after smoke.sql on the same scratch database (see scripts/test-sql.sh).
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

-- additive schema
select pg_temp.ok((select column_default from information_schema.columns where table_name = 'play_sessions' and column_name = 'runs') = '1', 'play_sessions.runs defaults to 1');
select pg_temp.ok(server_info() ->> 'schema' = '7', 'server_info reports schema 7');

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);

-- v2: a roll-up of 5 runs, a delta for 3 runs of a stat capped at 1 per run, a plain session
reset role;
select coalesce((select runs_count from profiles where id = '00000000-0000-0000-0000-00000000000c'), 0) as runs0 \gset
set role authenticated;
select ingest_batch_v2('mini-old-games', 2, '[
  {"idem": "v2s1", "at": 1700000000000, "type": "sessions", "payload": {"count": 5, "durationMs": 500000, "longestMs": 200000, "day": "2023-11-14"}},
  {"idem": "v2w1", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 3, "n": 3}},
  {"idem": "v2w2", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 9, "n": 2}},
  {"idem": "v2p1", "at": 1700000000000, "type": "session", "payload": {"durationMs": 1000}}
]'::jsonb) as r \gset
select pg_temp.ok((select bool_and(x ->> 'status' = 'accepted') from jsonb_array_elements(:'r'::jsonb -> 'results') x), 'v2 events accepted');
select pg_temp.ok((:'r'::jsonb -> 'stats' ->> 'wins')::numeric = 5, 'n runs: 3 (n=3) + min(9, 2*1) = 5');
reset role;
select pg_temp.ok((select runs_count from profiles where id = '00000000-0000-0000-0000-00000000000c') = :runs0 + 6, 'profile runs: roll-up of 5 + 1');
set role authenticated;
select pg_temp.ok((select runs from user_library where user_id = auth.uid() and game_id = 'mini-old-games') = 6, 'library runs count the roll-up');
select pg_temp.ok((select playtime_ms from user_library where user_id = auth.uid() and game_id = 'mini-old-games') = 501000, 'library playtime');
select pg_temp.ok((:'r'::jsonb ->> 'schema') = '7', 'v2 response carries the schema version');

-- idempotent: the same batch again changes nothing
select ingest_batch_v2('mini-old-games', 2, '[
  {"idem": "v2s1", "at": 1700000000000, "type": "sessions", "payload": {"count": 5, "durationMs": 500000, "longestMs": 200000, "day": "2023-11-14"}},
  {"idem": "v2w1", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 3, "n": 3}}
]'::jsonb) as r2 \gset
select pg_temp.ok((select bool_and(x ->> 'status' = 'duplicate') from jsonb_array_elements(:'r2'::jsonb -> 'results') x), 'replayed roll-ups are duplicates');
reset role;
select pg_temp.ok((select runs_count from profiles where id = '00000000-0000-0000-0000-00000000000c') = :runs0 + 6, 'runs not counted twice');
set role authenticated;
select pg_temp.ok((:'r2'::jsonb -> 'stats' ->> 'wins')::numeric = 5, 'wins not counted twice');

-- split events from SDK 0.2.0 talking to an old server look like plain per-run events: v1 counts them exactly
select ingest_batch('mini-old-games', 2, '[
  {"idem": "rollA.0", "at": 1700000000000, "type": "session", "payload": {"durationMs": 1000}},
  {"idem": "rollA.1", "at": 1700000000000, "type": "session", "payload": {"durationMs": 1000}},
  {"idem": "deltaB.0", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 1}},
  {"idem": "deltaB.1", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 1}}
]'::jsonb) as r3 \gset
select pg_temp.ok((:'r3'::jsonb -> 'stats' ->> 'wins')::numeric = 7, 'split parts count once each on ingest_batch (v1)');
reset role;
select pg_temp.ok((select runs_count from profiles where id = '00000000-0000-0000-0000-00000000000c') = :runs0 + 8, 'split run parts counted on v1');
set role authenticated;

-- validation
select ingest_batch_v2('mini-old-games', 2, '[
  {"idem": "bad1", "at": 1700000000000, "type": "sessions", "payload": {"count": 0, "durationMs": 1}},
  {"idem": "bad2", "at": 1700000000000, "type": "sessions", "payload": {"count": 100001, "durationMs": 1}},
  {"idem": "bad3", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 1, "n": 0}},
  {"idem": "bad4", "at": 1700000000000, "type": "stat", "payload": {"id": "wins", "value": 1, "n": 1e30}},
  {"idem": "bad5", "at": 1700000000000, "type": "sessions", "payload": {"count": 2, "durationMs": 9e18}},
  {"idem": "bad6", "at": 1700000000000, "type": "nonsense", "payload": {}}
]'::jsonb) as r4 \gset
select pg_temp.ok((select array_agg(x ->> 'status' order by x ->> 'idem') from jsonb_array_elements(:'r4'::jsonb -> 'results') x)
  = array['rejected', 'rejected', 'rejected', 'rejected', 'accepted', 'rejected'], 'bad run counts rejected, oversized duration clamped');
select pg_temp.ok((select max(duration_ms) from play_sessions where user_id = auth.uid()) <= 2 * 86400000, 'roll-up duration clamped to 24 h per run');
select pg_temp.ok((select ingest_batch_v2('mini-old-games', 2, (select jsonb_agg(jsonb_build_object('idem', 'big' || i, 'at', 1, 'type', 'session', 'payload', '{}'::jsonb)) from generate_series(1, 201) i)) ->> 'error') = 'server', 'max 200 events per batch');

-- large roll-ups: play time above 2147483647 ms (int4) is kept in full, not clamped
reset role;
select pg_temp.ok((select data_type from information_schema.columns where table_schema = 'public' and table_name = 'play_sessions' and column_name = 'duration_ms') = 'bigint', 'play_sessions.duration_ms is bigint');
select coalesce((select playtime_ms from user_library where user_id = '00000000-0000-0000-0000-00000000000c' and game_id = 'hellvault'), 0) as pt0 \gset
set role authenticated;
select ingest_batch_v2('hellvault', 1, '[
  {"idem": "huge1", "at": 1700000000000, "type": "sessions", "payload": {"count": 100, "durationMs": 3000000000, "day": "2023-11-14"}},
  {"idem": "huge2", "at": 1700000000000, "type": "sessions", "payload": {"count": 100000, "durationMs": 8640000000000, "day": "2023-11-15"}},
  {"idem": "huge3", "at": 1700000000000, "type": "sessions", "payload": {"count": 30, "durationMs": 2147483648, "day": "2023-11-16"}}
]'::jsonb) as r6 \gset
select pg_temp.ok((select bool_and(x ->> 'status' = 'accepted') from jsonb_array_elements(:'r6'::jsonb -> 'results') x), 'large roll-ups accepted');
select pg_temp.ok((select duration_ms from play_sessions where user_id = auth.uid() and game_id = 'hellvault' and runs = 100) = 3000000000, 'roll-up above int4 keeps its full play time');
select pg_temp.ok((select duration_ms from play_sessions where user_id = auth.uid() and game_id = 'hellvault' and runs = 100000) = 8640000000000, 'largest allowed roll-up (100000 runs x 24 h) kept in full');
select pg_temp.ok((select duration_ms from play_sessions where user_id = auth.uid() and game_id = 'hellvault' and runs = 30) = 2147483648, 'int4 max + 1 kept exactly');
select pg_temp.ok((select playtime_ms from user_library where user_id = auth.uid() and game_id = 'hellvault') = :pt0 + 3000000000 + 8640000000000 + 2147483648, 'library playtime sums the large roll-ups exactly');
select pg_temp.ok((select ingest_batch_v2('hellvault', 1, '[{"idem": "huge4", "at": 1700000000000, "type": "sessions", "payload": {"count": 1, "durationMs": 9e18}}]'::jsonb) -> 'results' -> 0 ->> 'status') = 'accepted', 'absurd duration still accepted');
select pg_temp.ok((select duration_ms from play_sessions where user_id = auth.uid() and game_id = 'hellvault' and runs = 1 order by id desc limit 1) = 86400000, 'and clamped to 24 h per run');

-- snapshot: "latest" stats keep their own client time; an older snapshot value does not overwrite a newer one
select ingest_batch_v2('hellvault', 1, '[{"idem": "snapL1", "at": 1700000100000, "type": "snapshot", "payload": {"stats": {"kills": 7}, "achievements": {}, "best": {}}}]'::jsonb) as r5 \gset
select pg_temp.ok((:'r5'::jsonb -> 'stats' ->> 'kills')::numeric = 7, 'v2 snapshot applies totals with max()');

-- legacy ingest_batch is still there for ObsiGama <= 1.1 and released games
select pg_temp.ok((ingest_batch('hellvault', 1, '[]'::jsonb) -> 'results') = '[]'::jsonb, 'ingest_batch (v1) still callable');

-- notifications summary: one request for count + page
reset role;
insert into notifications (user_id, kind, payload) select '00000000-0000-0000-0000-00000000000c', 'badge', jsonb_build_object('name', 'n' || i) from generate_series(1, 5) i;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select my_notifications_summary(3) as ns \gset
select pg_temp.ok((:'ns'::jsonb ->> 'unread')::int >= 5 and jsonb_array_length(:'ns'::jsonb -> 'items') = 3, 'summary: unread count + first page');
select my_notifications_summary(3, ((:'ns'::jsonb -> 'items' -> 2 ->> 'id')::bigint)) as ns2 \gset
select pg_temp.ok(jsonb_array_length(:'ns2'::jsonb -> 'items') >= 2
  and (:'ns2'::jsonb -> 'items' -> 0 ->> 'id')::bigint < (:'ns'::jsonb -> 'items' -> 2 ->> 'id')::bigint, 'summary: next page continues after the last id');

-- friends page
select pg_temp.ok((select count(*) from my_friends_page(1, 0)) <= 1, 'friends page limit');
select pg_temp.ok((select count(*) from my_friends_page()) = (select count(*) from my_friends()), 'friends page matches my_friends');

-- reviews page: keyset cursor walks every review exactly once
reset role;
insert into auth.users (id, email, raw_user_meta_data) select ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid, 'r' || i || '@x', jsonb_build_object('username', 'rev' || i) from generate_series(1, 7) i;
insert into user_library (user_id, game_id) select ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid, 'hellvault' from generate_series(1, 7) i;
insert into reviews (user_id, game_id, rating, body, updated_at) select ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid, 'hellvault', 5, 'r' || i, '2026-01-01'::timestamptz + (i % 3) * interval '1 day' from generate_series(1, 7) i;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select get_game_reviews_page('hellvault', 3) as p1 \gset
select get_game_reviews_page('hellvault', 3, (:'p1'::jsonb -> 'next' ->> 'before')::timestamptz, (:'p1'::jsonb -> 'next' ->> 'before_user')::uuid) as p2 \gset
select get_game_reviews_page('hellvault', 3, (:'p2'::jsonb -> 'next' ->> 'before')::timestamptz, (:'p2'::jsonb -> 'next' ->> 'before_user')::uuid) as p3 \gset
select pg_temp.ok((select count(distinct x ->> 'user_id') from (
    select jsonb_array_elements(:'p1'::jsonb -> 'reviews') x union all
    select jsonb_array_elements(:'p2'::jsonb -> 'reviews') union all
    select jsonb_array_elements(:'p3'::jsonb -> 'reviews')) t) = (:'p1'::jsonb ->> 'total')::int
  and (:'p1'::jsonb ->> 'total')::int >= 7, 'reviews pages cover every review once');
select pg_temp.ok(server_info() ? 'features', 'anon can read server_info');
do $$ begin
  perform ingest_batch_v2('hellvault', 1, '[]');
  raise exception 'FAIL: anon can call ingest_batch_v2';
exception when insufficient_privilege then raise notice 'ok - anon cannot call ingest_batch_v2'; end $$;
do $$ begin
  perform my_notifications_summary();
  raise exception 'FAIL: anon can call my_notifications_summary';
exception when insufficient_privilege then raise notice 'ok - anon cannot read notifications'; end $$;
do $$ begin
  perform upsert_review('hellvault', true, 'x');
  raise exception 'FAIL: anon can call upsert_review';
exception when insufficient_privilege then raise notice 'ok - anon cannot call upsert_review'; end $$;
reset role;

-- review privacy: a "friends only" author's reviews are hidden from strangers and anon (RPCs, counters and RLS)
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000201', 'f1@x', '{"username": "privrev"}'),
  ('00000000-0000-0000-0000-000000000202', 'f2@x', '{"username": "openrev"}'),
  ('00000000-0000-0000-0000-000000000203', 'f3@x', '{"username": "friendof1"}');
select pg_temp.ok((select bool_and(not reviews_public) from profiles), 'existing and new users start with reviews_public = false');
update profiles set privacy = 'friends' where id in ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000202');
update profiles set reviews_public = true where id = '00000000-0000-0000-0000-000000000202';
insert into user_library (user_id, game_id) values ('00000000-0000-0000-0000-000000000201', 'mini-old-games'), ('00000000-0000-0000-0000-000000000202', 'mini-old-games');
insert into reviews (user_id, game_id, rating, body) values
  ('00000000-0000-0000-0000-000000000201', 'mini-old-games', 1, 'private opinion'),
  ('00000000-0000-0000-0000-000000000202', 'mini-old-games', 5, 'public opinion');
insert into friendships (user_a, user_b, status, requested_by, accepted_at)
  values ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000203', 'accepted', '00000000-0000-0000-0000-000000000201', now());

create or replace function pg_temp.sees(p jsonb, who text) returns boolean language sql as
  $$ select exists (select 1 from jsonb_array_elements(p -> 'reviews') x where x ->> 'user_id' = who) $$;

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select get_game_reviews_page('mini-old-games', 50) as pa \gset
select get_game_reviews('mini-old-games', 100) as la \gset
select pg_temp.ok(not pg_temp.sees(:'pa'::jsonb, '00000000-0000-0000-0000-000000000201'), 'anon: friends-only review hidden (page RPC)');
select pg_temp.ok(not pg_temp.sees(:'la'::jsonb, '00000000-0000-0000-0000-000000000201'), 'anon: friends-only review hidden (get_game_reviews, 1.1 path)');
select pg_temp.ok(pg_temp.sees(:'pa'::jsonb, '00000000-0000-0000-0000-000000000202'), 'anon: friends-only author who opted in is visible');
select pg_temp.ok((select count(*) from reviews where user_id = '00000000-0000-0000-0000-000000000201') = 0, 'anon: RLS hides the row from direct reads');
select pg_temp.ok((select count(*) from reviews where user_id = '00000000-0000-0000-0000-000000000202') = 1, 'anon: RLS shows the opted-in row');
select pg_temp.ok((:'pa'::jsonb ->> 'total')::int = jsonb_array_length(:'pa'::jsonb -> 'reviews')
  and (:'la'::jsonb ->> 'total')::int = (:'pa'::jsonb ->> 'total')::int, 'anon: counters count only visible reviews');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select get_game_reviews_page('mini-old-games', 50) as ps \gset
select pg_temp.ok(not pg_temp.sees(:'ps'::jsonb, '00000000-0000-0000-0000-000000000201'), 'stranger: friends-only review hidden');
select pg_temp.ok((select count(*) from reviews where user_id = '00000000-0000-0000-0000-000000000201') = 0, 'stranger: RLS hides the row');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000203', false);
select get_game_reviews_page('mini-old-games', 50) as pf \gset
select pg_temp.ok(pg_temp.sees(:'pf'::jsonb, '00000000-0000-0000-0000-000000000201'), 'accepted friend sees the review');
select pg_temp.ok((:'pf'::jsonb ->> 'total')::int = (:'ps'::jsonb ->> 'total')::int + 1, 'friend counter includes it, stranger counter does not');
select pg_temp.ok((select count(*) from reviews where user_id = '00000000-0000-0000-0000-000000000201') = 1, 'friend: RLS shows the row');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000201', false);
select get_game_reviews_page('mini-old-games', 50) as po \gset
select pg_temp.ok(pg_temp.sees(:'po'::jsonb, '00000000-0000-0000-0000-000000000201') and (:'po'::jsonb -> 'mine' ->> 'body') = 'private opinion', 'author sees own review');
-- the author opts in explicitly (column grant), then strangers see it
update profiles set reviews_public = true where id = auth.uid();
do $$ begin
  update profiles set reviews_public = false where id = '00000000-0000-0000-0000-000000000202';
  if found then raise exception 'FAIL: changed another user''s reviews_public'; end if;
  raise notice 'ok - cannot change another user''s reviews_public';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select pg_temp.ok(pg_temp.sees(get_game_reviews_page('mini-old-games', 50), '00000000-0000-0000-0000-000000000201'), 'after opting in, strangers see the review');
reset role;
update profiles set privacy = 'public', reviews_public = false where id = '00000000-0000-0000-0000-000000000201';
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.ok(pg_temp.sees(get_game_reviews_page('mini-old-games', 50), '00000000-0000-0000-0000-000000000201'), 'public profiles: reviews public as before');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
do $$ begin
  perform _apply_stat_v2(auth.uid(), 'hellvault', 'kills', '100000'::jsonb, now(), true, 1);
  raise exception 'FAIL: _apply_stat_v2 callable';
exception when insufficient_privilege then raise notice 'ok - _apply_stat_v2 is internal'; end $$;
do $$ begin
  perform * from server_config;
  raise exception 'FAIL: server_config readable';
exception when insufficient_privilege then raise notice 'ok - server_config is private'; end $$;

-- avatar URL: own file only
update profiles set avatar_url = 'https://abc.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/avatar.webp?v=123' where id = auth.uid();
select pg_temp.ok((select avatar_url like '%avatar.webp?v=123' from profiles where id = auth.uid()), 'own avatar URL accepted');
do $$ begin
  update profiles set avatar_url = 'https://abc.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/../x.png' where id = auth.uid();
  raise exception 'FAIL: odd avatar path accepted';
exception when check_violation then raise notice 'ok - avatar must be avatar.webp in the own folder'; end $$;
do $$ begin
  update profiles set avatar_url = 'https://tracker.example/x?/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/avatar.webp' where id = auth.uid();
  raise exception 'FAIL: tracking URL accepted';
exception when check_violation then raise notice 'ok - substring trick rejected'; end $$;
reset role;
insert into server_config values ('public_url', 'https://abc.supabase.co') on conflict (key) do update set value = excluded.value;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
do $$ begin
  update profiles set avatar_url = 'https://evil.example/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/avatar.webp' where id = auth.uid();
  raise exception 'FAIL: foreign host accepted';
exception when check_violation then raise notice 'ok - foreign host rejected when public_url is configured'; end $$;
update profiles set display_name = 'Alice A' where id = auth.uid();
select pg_temp.ok((select display_name from profiles where id = auth.uid()) = 'Alice A', 'other profile edits unaffected');
reset role;
delete from server_config where key = 'public_url';

-- catalog constraints
do $$ begin
  update games set launch_command = 'some-other-plugin:open' where id = 'hellvault';
  raise exception 'FAIL: foreign launch command accepted';
exception when check_violation then raise notice 'ok - launch command must belong to the plugin'; end $$;
do $$ begin
  update games set icon_url = 'https://tracker.example/pixel.gif' where id = 'hellvault';
  raise exception 'FAIL: foreign icon accepted';
exception when check_violation then raise notice 'ok - icon must be a storage WebP'; end $$;

-- running the migration again is harmless
\i supabase/migrations/20261201100000_stage1_reliability_security.sql
select pg_temp.ok((select count(*) from pg_constraint where conname = 'play_sessions_runs_check') = 1, 'migration 7 is re-runnable');
\echo ALL STAGE I TESTS PASSED
