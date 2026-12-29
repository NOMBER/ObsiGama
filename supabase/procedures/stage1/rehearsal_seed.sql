-- Production-like data for the migration rehearsal (scripts/rehearse-migration.sh). Runs on the 1.1.0 schema
-- (migrations 1-6) of a scratch database only. 300 players, friendships, libraries, runs through ingest_batch (v1),
-- sessions close to the int4 limit, reviews by public and friends-only players, notifications.
\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email, raw_user_meta_data)
select ('10000000-0000-0000-0000-' || lpad(to_hex(i), 12, '0'))::uuid, 'p' || i || '@rehearsal.test',
       jsonb_build_object('username', 'player' || i)
  from generate_series(1, 300) i;
update public.profiles set privacy = 'friends' where username ~ '^player[0-9]*[05]$'; -- every 5th player
insert into public.user_library (user_id, game_id)
select id, g from public.profiles cross join (values ('hellvault'), ('mini-old-games')) v(g)
 where username like 'player%' and (g = 'hellvault' or username ~ '[02468]$');
insert into public.friendships (user_a, user_b, status, requested_by, accepted_at)
select least(a.id, b.id), greatest(a.id, b.id), case when a.n % 3 = 0 then 'pending' else 'accepted' end, a.id,
       case when a.n % 3 = 0 then null else now() end
  from (select id, row_number() over (order by id) n from public.profiles where username like 'player%') a
  join (select id, row_number() over (order by id) n from public.profiles where username like 'player%') b on b.n = a.n + 1
on conflict do nothing;

-- runs through the real ingest path (as each player)
do $$
declare u record; i int;
begin
  for u in select id, row_number() over (order by id) n from public.profiles where username like 'player%' loop
    perform set_config('request.jwt.claim.sub', u.id::text, true);
    for i in 1 .. 3 loop
      perform public.ingest_batch('hellvault', 1, jsonb_build_array(
        jsonb_build_object('idem', 'reh-' || u.n || '-' || i || '-s', 'at', 1700000000000 + i * 1000, 'type', 'session',
                           'payload', jsonb_build_object('durationMs', 60000 * i)),
        jsonb_build_object('idem', 'reh-' || u.n || '-' || i || '-k', 'at', 1700000000000 + i * 1000, 'type', 'stat',
                           'payload', jsonb_build_object('id', 'kills', 'value', i))));
    end loop;
  end loop;
end $$;
-- sessions close to the int4 limit (legacy rows can be up to 2147483647 ms)
insert into public.play_sessions (user_id, game_id, duration_ms, client_at)
select id, 'hellvault', 2147483647 - (row_number() over (order by id))::int, now()
  from public.profiles where username like 'player1%';
insert into public.reviews (user_id, game_id, rating, body)
select l.user_id, l.game_id, case when random() < 0.7 then 5 else 1 end, 'review by ' || p.username
  from public.user_library l join public.profiles p on p.id = l.user_id
 where p.username ~ '[0-9]$' and right(p.username, 1)::int % 2 = 1;
insert into public.notifications (user_id, kind, payload)
select id, 'friend_request', '{}'::jsonb from public.profiles where username like 'player2%';
