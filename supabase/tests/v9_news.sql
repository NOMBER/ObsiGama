-- DRAFT migration v9 (news & community feed) checks. Runs on throwaway databases only (scripts/test-sql.sh):
-- on v7 + v8 + v9 and on v7 + v9. Never run against production.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- runs a statement as the current role and returns the SQLSTATE it failed with (null = no error)
create or replace function pg_temp.err(q text) returns text language plpgsql as
  $$ begin execute q; return null; exception when others then return sqlstate; end $$;
-- all keys of a feed walked page by page with p_limit = n (types / friends / library as given)
create or replace function pg_temp.walk(n int, p_types text[], p_friends boolean, p_library boolean) returns text[] language plpgsql as $$
declare v_at timestamptz; v_key text; r jsonb; acc text[] := '{}'; i int := 0;
begin
  loop
    r := public.get_feed(p_types, p_friends, p_library, n, v_at, v_key);
    acc := acc || array(select x ->> 'key' from jsonb_array_elements(r -> 'items') x);
    exit when r -> 'next' = 'null'::jsonb or r -> 'next' is null;
    v_at := (r -> 'next' ->> 'at')::timestamptz; v_key := r -> 'next' ->> 'key';
    i := i + 1; exit when i > 200;
  end loop;
  return acc;
end $$;
grant execute on function pg_temp.walk(int, text[], boolean, boolean) to anon, authenticated;
grant execute on function pg_temp.err(text) to anon, authenticated;

reset role;
select pg_temp.ok(server_info() ->> 'schema' = '9', 'server_info reports schema 9');
select pg_temp.ok(server_info() -> 'features' ? 'news', 'server_info lists the news feature');
select pg_temp.ok((server_info() -> 'features' ? 'levels') = (to_regprocedure('public.get_levels(uuid[])') is not null),
                  'levels listed exactly when the v8 draft is present');
select pg_temp.ok(server_info() -> 'features' ? 'paged-lists', 'older features still listed');

-- test data: two listed games (one with an official repo), one draft game; five players
insert into games (id, plugin_id, name, description, repo_url, status, created_at) values
  ('news-a', 'news-a', 'News A', 'first test game', 'https://github.com/example/news-a', 'listed', '2026-12-01 10:00+00'),
  ('news-b', 'news-b', 'News B', 'second test game', null, 'listed', '2026-12-02 10:00+00'),
  ('news-hidden', 'news-hidden', 'Hidden', 'not listed', null, 'draft', '2026-12-03 10:00+00');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'e1@x', '{"username": "NewsDev"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@x', '{"username": "NewsPriv"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'e3@x', '{"username": "NewsFriend"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'e4@x', '{"username": "NewsStranger"}'),
  ('00000000-0000-0000-0000-0000000000e5', 'e5@x', '{"username": "NewsEditor"}');
update games set developer_id = '00000000-0000-0000-0000-0000000000e1' where id in ('news-a', 'news-hidden');
update profiles set privacy = 'friends', reviews_public = false where id = '00000000-0000-0000-0000-0000000000e2';
update profiles set privacy = 'public' where id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000e4');
insert into friendships (user_a, user_b, status, requested_by, accepted_at)
  values ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e3', 'accepted', '00000000-0000-0000-0000-0000000000e2', now());
insert into news_editors (user_id, game_id) values ('00000000-0000-0000-0000-0000000000e5', null);
insert into user_library (user_id, game_id) values ('00000000-0000-0000-0000-0000000000e3', 'news-b');
insert into reviews (user_id, game_id, rating, body, created_at, updated_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'news-a', 5, 'public review', '2026-12-04 10:00+00', '2026-12-04 10:00+00'),
  ('00000000-0000-0000-0000-0000000000e2', 'news-b', 1, 'PRIVATE review text', '2026-12-04 11:00+00', '2026-12-04 11:00+00'),
  ('00000000-0000-0000-0000-0000000000e3', 'news-b', 5, 'friend review', '2026-12-04 11:00+00', '2026-12-04 11:00+00'),
  ('00000000-0000-0000-0000-0000000000e4', 'news-hidden', 5, 'review of an unlisted game', '2026-12-04 12:00+00', '2026-12-04 12:00+00');

-- clients have no write access to the tables
select pg_temp.ok(not has_table_privilege('authenticated', 'public.game_news', 'insert')
              and not has_table_privilege('authenticated', 'public.game_news', 'update')
              and not has_table_privilege('authenticated', 'public.game_news', 'delete'), 'no direct writes to game_news');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.news_editors', 'select')
              and not has_table_privilege('anon', 'public.news_editors', 'select'), 'news_editors invisible to clients');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.news_write_log', 'select'), 'news_write_log invisible to clients');
select pg_temp.ok(not has_function_privilege('anon', 'public.upsert_game_news(bigint, text, text, text, text, text, text, text, text, timestamptz)', 'execute'), 'anon cannot publish');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.news_json(public.game_news)', 'execute'), 'news_json is internal');

-- ---------- publishing permissions (server side) ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e4', false);
select pg_temp.ok(not can_publish_news('news-a'), 'stranger may not publish');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'Fake update', null, null, '9.9.9', 'https://example.com/fake', 'owner')$q$) = '42501',
                  'stranger: upsert refused (42501)');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false);
select pg_temp.ok(can_publish_news('news-a') and not can_publish_news('news-b'), 'developer may publish for their own game only');
select upsert_game_news(null, 'news-a', 'update', 'Version 1.2.0', 'Faster loading', 'Full notes', '1.2.0',
                        'https://github.com/example/news-a/releases/tag/1.2.0', 'github_release', '2026-12-05 10:00+00') as n1 \gset
select pg_temp.ok(:n1 > 0, 'developer published an update from the official repo');
select pg_temp.ok(upsert_game_news(null, 'news-a', 'update', 'Version 1.2.0', 'Faster loading', 'Full notes', '1.2.0',
                        'https://github.com/example/news-a/releases/tag/1.2.0', 'github_release', '2026-12-05 10:00+00') = :n1,
                  'replay of the same entry returns the same id (no duplicate)');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'patch_notes', 'Other text', null, null, null, 'https://github.com/example/news-a/releases/tag/1.2.0', 'owner')$q$) = '23505',
                  'dedupe: same source link with another title refused');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'Version 1.2.0 again', null, null, '1.2.0', 'https://example.com/other', 'owner')$q$) = '23505',
                  'dedupe: same game + kind + version refused');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'Version 2', null, null, '2.0.0', 'https://github.com/someone-else/repo/releases/tag/2.0.0', 'github_release')$q$) = '22023',
                  'github_release must be a release of the game''s own repo');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'Insecure', null, null, null, 'http://example.com/x', 'owner')$q$) is not null,
                  'http source refused');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'Future', null, null, null, 'https://example.com/future', 'owner', now() + interval '1 day')$q$) = '22023',
                  'future dates refused');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'rumour', 'Bad kind', null, null, null, 'https://example.com/k', 'owner')$q$) is not null,
                  'unknown kind refused');
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-a', 'update', 'x', null, null, null, 'https://example.com/short', 'owner')$q$) is not null,
                  'title shorter than 3 characters refused');
select upsert_game_news(null, 'news-hidden', 'announcement', 'Hidden game news', null, null, null, 'https://example.com/hidden', 'owner', '2026-12-06 09:00+00') as nh \gset

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e5', false);
select pg_temp.ok(can_publish_news('news-b'), 'editor (all games) may publish');
select upsert_game_news(null, 'news-b', 'patch_notes', 'Patch notes 0.3', 'Bug fixes', null, '0.3', 'https://example.com/b/0.3', 'owner', '2026-12-06 10:00+00') as n2 \gset
select upsert_game_news(null, 'news-b', 'announcement', 'Tournament', 'This weekend', null, null, 'https://example.com/b/tournament', 'owner', '2026-12-06 10:00+00') as n3 \gset
select pg_temp.ok(pg_temp.err(format('select upsert_game_news(%s, %L, %L, %L, null, null, null, %L, %L)', :n2, 'news-a', 'patch_notes', 'Move', 'https://example.com/m', 'owner')) = '22023',
                  'the game of an entry cannot change');
select pg_temp.ok(upsert_game_news(:n2, 'news-b', 'patch_notes', 'Patch notes 0.3.1', 'Bug fixes', null, '0.3.1', 'https://example.com/b/0.3', 'owner', '2026-12-06 10:00+00') = :n2,
                  'editor edited an entry');
reset role;
select pg_temp.ok((select title from game_news where id = :n2) = 'Patch notes 0.3.1' and (select author_id from game_news where id = :n2) = '00000000-0000-0000-0000-0000000000e5',
                  'edit stored, author kept');

-- rate limit: 20 new entries per user per day (this editor already created 2 above)
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e5', false);
do $$ begin
  for i in 1..18 loop
    perform public.upsert_game_news(null, 'news-hidden', 'announcement', 'Bulk ' || i, null, null, null, 'https://example.com/bulk/' || i, 'owner', '2026-11-01 10:00+00');
  end loop;
end $$;
select pg_temp.ok(pg_temp.err($q$select upsert_game_news(null, 'news-hidden', 'announcement', 'One too many', null, null, null, 'https://example.com/bulk/x', 'owner')$q$) = '54000',
                  'rate limit: the 21st new entry in 24 h is refused');

-- ---------- reading news ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select get_game_news('news-b', 20) as gb \gset
select pg_temp.ok(jsonb_array_length(:'gb'::jsonb -> 'items') = 2 and (:'gb'::jsonb ->> 'can_publish')::boolean = false, 'anon: two news for news-b, cannot publish');
select pg_temp.ok((select count(*) from game_news) = 3, 'anon: RLS shows published news of listed games only (3)');
select pg_temp.ok(jsonb_array_length(get_game_news('news-hidden', 20) -> 'items') = 0, 'anon: no news of an unlisted game');
select pg_temp.ok(get_game_news('news-b', 1) -> 'next' ->> 'id' is not null, 'game news: next cursor when the page is full');
select pg_temp.ok((select jsonb_array_length(get_game_news('news-b', 1, (x ->> 'at')::timestamptz, (x ->> 'id')::bigint) -> 'items') from (select get_game_news('news-b', 1) -> 'next' as x) s) = 1,
                  'game news: second page');

-- retract: gone for readers, kept for publishers
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e4', false);
select pg_temp.ok(pg_temp.err(format('select retract_game_news(%s)', :n3)) = '42501', 'stranger cannot retract');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e5', false);
select retract_game_news(:n3);
select pg_temp.ok(jsonb_array_length(get_game_news('news-b', 20) -> 'items') = 2 and (get_game_news('news-b', 20) ->> 'can_publish')::boolean, 'publisher still sees the retracted entry');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e4', false);
select pg_temp.ok(jsonb_array_length(get_game_news('news-b', 20) -> 'items') = 1, 'readers no longer see it');

-- ---------- the unified feed ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select get_feed(null, false, false, 50) as f \gset
select pg_temp.ok(not (:'f'::text like '%PRIVATE review%'), 'anon feed: private review never leaks');
select pg_temp.ok(not (:'f'::text like '%unlisted game%') and not (:'f'::text like '%Hidden game news%') and not (:'f'::text like '%news-hidden%'), 'anon feed: nothing about an unlisted game');
select pg_temp.ok(:'f'::text like '%friend review%' and :'f'::text like '%public review%', 'anon feed: public reviews shown');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'f'::jsonb -> 'items') x where x ->> 'key' = 'g:news-b' and x ->> 'kind' = 'new_game' and x ->> 'source_kind' = 'catalog'),
                  'new games derived from games.created_at');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'f'::jsonb -> 'items') x where x ->> 'key' = 'n:' || lpad(:'n1', 12, '0') and x ->> 'version' = '1.2.0' and x -> 'author' ->> 'username' = 'NewsDev'),
                  'published update in the feed with version and author');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'f'::jsonb -> 'items') x where x ->> 'key' = 'n:' || lpad(:'n3', 12, '0')), 'retracted news not in the feed');
select pg_temp.ok((select bool_and(a.k > b.k) from (select x ->> 'at' as at, x ->> 'key' as key, row_number() over () as i from jsonb_array_elements(:'f'::jsonb -> 'items') x) a0
                    cross join lateral (select (a0.at::timestamptz, a0.key collate "C") as k) a
                    join (select x ->> 'at' as at, x ->> 'key' as key, row_number() over () as i from jsonb_array_elements(:'f'::jsonb -> 'items') x) b0 on b0.i = a0.i + 1
                    cross join lateral (select (b0.at::timestamptz, b0.key collate "C") as k) b), 'feed sorted newest first, ties by key');
select pg_temp.ok(get_feed(array['review'], false, false, 50)::text not like '%"new_game"%', 'type filter: reviews only');
select pg_temp.ok((select bool_and(x ->> 'kind' in ('update', 'patch_notes', 'announcement')) from jsonb_array_elements(get_feed(array['update', 'patch_notes', 'announcement'], false, false, 50) -> 'items') x), 'type filter: game news only');
select pg_temp.ok(jsonb_array_length(get_feed(null, true, false, 50) -> 'items') = 0 and jsonb_array_length(get_feed(null, false, true, 50) -> 'items') = 0,
                  'anon: friends / library filters return nothing');
-- pagination: walking 1, 2 and 3 at a time gives the same keys as one big page, with no duplicates
select pg_temp.ok(pg_temp.walk(1, null, false, false) = array(select x ->> 'key' from jsonb_array_elements(:'f'::jsonb -> 'items') x), 'pagination by 1: same items, same order');
select pg_temp.ok(pg_temp.walk(2, null, false, false) = pg_temp.walk(3, null, false, false), 'pagination by 2 and 3 agree');
select pg_temp.ok((select count(*) = count(distinct k) from unnest(pg_temp.walk(2, null, false, false)) k), 'pagination: no duplicates');
select pg_temp.ok(jsonb_array_length(get_feed(null, false, false, 500) -> 'items') <= 50, 'page size capped at 50');

-- signed in: the private author's friend sees the private review, a stranger does not
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e3', false);
select pg_temp.ok(get_feed(array['review'], false, false, 50)::text like '%PRIVATE review%', 'friend: sees the friends-only review');
select get_feed(null, true, false, 50) as ff \gset
select pg_temp.ok((select bool_and(x ->> 'kind' = 'review') and count(*) = 1 from jsonb_array_elements(:'ff'::jsonb -> 'items') x)
              and :'ff'::text like '%PRIVATE review%' and :'ff'::text not like '%friend review%', 'friends filter: only friends'' reviews, not my own');
select pg_temp.ok((select bool_and(x ->> 'game_id' = 'news-b') and count(*) >= 3 from jsonb_array_elements(get_feed(null, false, true, 50) -> 'items') x), 'library filter: my games only');
select pg_temp.ok((select bool_and(x ->> 'game_id' = 'news-b' and x ->> 'kind' = 'review') from jsonb_array_elements(get_feed(array['review'], true, true, 50) -> 'items') x), 'filters combine');
select pg_temp.ok(pg_temp.walk(1, array['review'], false, false) = array(select x ->> 'key' from jsonb_array_elements(get_feed(array['review'], false, false, 50) -> 'items') x), 'friend: review pagination');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e4', false);
select pg_temp.ok(get_feed(null, false, false, 50)::text not like '%PRIVATE review%', 'stranger: private review not in the feed');
select pg_temp.ok(get_feed(null, true, false, 50) -> 'items' = '[]'::jsonb, 'stranger without friends: empty friends feed');
-- the same viewer switching account sees the other account's view at once (no server-side cache)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e2', false);
select pg_temp.ok(get_feed(array['review'], false, false, 50)::text like '%PRIVATE review%', 'account switch: the author sees their own review');

-- review edit / delete show up in the feed at once (computed on read)
reset role;
update reviews set body = 'edited friend review', updated_at = now() + interval '1 minute'
 where user_id = '00000000-0000-0000-0000-0000000000e3' and game_id = 'news-b';
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.ok(get_feed(array['review'], false, false, 1) -> 'items' -> 0 ->> 'body' = 'edited friend review', 'edited review moves to the top');
reset role;
delete from reviews where user_id = '00000000-0000-0000-0000-0000000000e3' and game_id = 'news-b';
set role anon;
select pg_temp.ok(get_feed(null, false, false, 50)::text not like '%friend review%', 'deleted review gone from the feed');

-- privacy flip: the author turns on reviews_public, then off again
reset role;
update profiles set reviews_public = true where id = '00000000-0000-0000-0000-0000000000e2';
set role anon;
select pg_temp.ok(get_feed(null, false, false, 50)::text like '%PRIVATE review%', 'reviews_public on: visible to everyone');
reset role;
update profiles set reviews_public = false where id = '00000000-0000-0000-0000-0000000000e2';
set role anon;
select pg_temp.ok(get_feed(null, false, false, 50)::text not like '%PRIVATE review%', 'reviews_public off: hidden again');
-- the direct table read the v7 client uses follows the same rule
select pg_temp.ok(not exists (select 1 from reviews where body like 'PRIVATE%'), 'RLS: direct reviews read hides it too');

reset role;
delete from reviews where game_id like 'news-%';
delete from news_write_log;
delete from game_news;
delete from news_editors;
delete from games where id like 'news-%';
delete from auth.users where id::text like '00000000-0000-0000-0000-0000000000e%';
