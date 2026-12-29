-- ObsiGama 1.2.0 (Stage I: Reliability & Security). Migration 7.
-- After: 20261125100100_reviews_and_catalog.sql
--
-- Additive: no table, column or row is dropped, no existing function changes its signature. The one type change
-- widens play_sessions.duration_ms from integer to bigint (every old value fits; the table is rewritten once,
-- under a short exclusive lock).
-- ingest_batch() (used by ObsiGama <= 1.1 and every released game) keeps working unchanged.
-- Safe to run more than once. Runs in one transaction: if any statement fails, nothing is applied.
--
-- 1. play_sessions.runs + counters: one row may stand for several runs (offline roll-ups from SDK 0.2.0);
--    play_sessions.duration_ms becomes bigint, so a large roll-up keeps all of its play time (int4 stops at 2147483647 ms)
-- 2. ingest_batch_v2(): per-user serialisation, `sessions` roll-ups, `stat` events with a run count `n`,
--    `latest` stats in snapshots ordered by their own client time
-- 3. server_info(): schema version and features (anon-readable, no data)
-- 4. Paged lists: my_notifications_summary(), get_game_reviews_page(), my_friends_page()
-- 5. profiles.avatar_url: must be the user's own avatars/<id>/avatar.webp (optionally on a configured host)
-- 6. games.launch_command must belong to games.plugin_id; games.icon_url must be a storage URL
-- 7. Grants: new functions are callable only by the roles that need them
-- 8. Review privacy: reviews of a "friends only" profile are visible only to the author and accepted friends,
--    unless the author turns on profiles.reviews_public. Enforced in RLS and in both review RPCs; counters count
--    only the reviews the caller may see. Existing users start with reviews_public = false (the safe default).

begin;

-- ---------------------------------------------------------------------
-- 1. Runs per play_sessions row
-- ---------------------------------------------------------------------
alter table public.play_sessions add column if not exists runs integer not null default 1;
-- A roll-up of many runs can exceed 2147483647 ms (~24.8 days): widen instead of clamping, so no play time is lost.
-- No-op when it is already bigint.
alter table public.play_sessions alter column duration_ms type bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'play_sessions_runs_check') then
    alter table public.play_sessions add constraint play_sessions_runs_check check (runs between 1 and 100000);
  end if;
end $$;

create or replace function public.on_play_session()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_runs int := greatest(coalesce(new.runs, 1), 1);
begin
  update public.profiles set runs_count = runs_count + v_runs, last_seen_at = now() where id = new.user_id;
  update public.user_library set runs = runs + v_runs, playtime_ms = playtime_ms + new.duration_ms,
         last_played_at = now(), first_played_at = coalesce(first_played_at, now())
   where user_id = new.user_id and game_id = new.game_id;
  if not found then -- first run of this game: add it to the library
    insert into public.user_library (user_id, game_id, first_played_at, last_played_at, runs, playtime_ms)
    values (new.user_id, new.game_id, now(), now(), v_runs, new.duration_ms);
  end if;
  perform public.award_badges(new.user_id, 'count_runs');
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 2. Sync v2
-- ---------------------------------------------------------------------

-- Like _apply_stat(), but a sum/count delta may stand for p_runs runs: the per-run cap becomes max_delta * p_runs.
create or replace function public._apply_stat_v2(p_user uuid, p_game text, p_stat text, p_value jsonb, p_at timestamptz,
                                                 p_as_total boolean, p_runs int)
returns text language plpgsql security definer set search_path = '' as $$
declare
  sd public.stat_defs%rowtype;
  n numeric;
begin
  if coalesce(p_runs, 1) <= 1 then
    return public._apply_stat(p_user, p_game, p_stat, p_value, p_at, p_as_total);
  end if;
  if p_runs > 100000 then return 'bad run count'; end if;
  select * into sd from public.stat_defs where game_id = p_game and stat_id = p_stat;
  if not found or sd.retired then return 'unknown stat'; end if;
  if sd.agg not in ('sum', 'count') then
    return public._apply_stat(p_user, p_game, p_stat, p_value, p_at, p_as_total);
  end if;
  if jsonb_typeof(p_value) <> 'number' then return 'bad value'; end if;
  n := (p_value #>> '{}')::numeric;
  if n < 0 then return 'negative'; end if;
  if sd.max_delta is not null then n := least(n, sd.max_delta * p_runs); end if;
  if sd.max_value is not null then n := least(n, sd.max_value); end if;
  insert into public.user_stats as us (user_id, game_id, stat_id, value, client_at)
  values (p_user, p_game, p_stat, n, p_at)
  on conflict (user_id, game_id, stat_id) do update set
    value = case when sd.max_value is null then us.value + excluded.value else least(us.value + excluded.value, sd.max_value) end,
    client_at = greatest(us.client_at, excluded.client_at),
    updated_at = now();
  return null;
end $$;

create or replace function public.ingest_batch_v2(p_game_id text, p_manifest_version int, p_events jsonb, p_client jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_game    public.games%rowtype;
  v_now     timestamptz := now();
  v_n       int;
  v_recent  int;
  e         jsonb;
  p         jsonb;
  v_idem    text;
  v_type    text;
  v_at      timestamptz;
  v_stat_at timestamptz;
  v_reason  text;
  v_status  text;
  v_runs    int;
  v_dur     bigint;
  v_results jsonb := '[]'::jsonb;
  k         text;
  val       jsonb;
begin
  if v_uid is null then return jsonb_build_object('error', 'signed-out'); end if;
  select * into v_game from public.games where id = p_game_id;
  if not found or (v_game.status <> 'listed' and v_game.developer_id is distinct from v_uid) then
    return jsonb_build_object('error', 'unknown-game');
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' then return jsonb_build_object('error', 'server', 'message', 'events must be an array'); end if;
  v_n := jsonb_array_length(p_events);
  if v_n > 200 then return jsonb_build_object('error', 'server', 'message', 'max 200 events per batch'); end if;
  if pg_column_size(p_events) > 262144 then return jsonb_build_object('error', 'server', 'message', 'batch too large'); end if;

  -- one batch per user at a time: parallel requests (two games, two windows) cannot both pass the rate limit
  -- or interleave the max()/sum merges of the same rows
  perform pg_advisory_xact_lock(hashtextextended('obsigama.ingest:' || v_uid::text, 0));

  -- rate limit: 1,000 events per 10 minutes per user (a roll-up counts as one event, its runs are capped below)
  select count(*) into v_recent from public.ingest_log where user_id = v_uid and received_at > v_now - interval '10 minutes';
  if v_recent + v_n > 1000 then return jsonb_build_object('error', 'rate-limited', 'retryAfterMs', 600000); end if;

  update public.profiles set last_seen_at = v_now where id = v_uid;

  for e in select value from jsonb_array_elements(p_events) loop
    v_idem := e ->> 'idem';
    v_type := e ->> 'type';
    p := e -> 'payload';
    if v_idem is null or char_length(v_idem) > 64 or jsonb_typeof(p) is distinct from 'object' then
      v_results := v_results || jsonb_build_object('idem', coalesce(v_idem, ''), 'status', 'rejected', 'reason', 'malformed');
      continue;
    end if;
    begin
      v_at := least(to_timestamp((e ->> 'at')::double precision / 1000), v_now); -- never in the future
    exception when others then
      v_at := v_now;
    end;

    insert into public.ingest_log (user_id, idem, game_id) values (v_uid, v_idem, p_game_id) on conflict do nothing;
    if not found then
      v_results := v_results || jsonb_build_object('idem', v_idem, 'status', 'duplicate');
      continue;
    end if;

    v_reason := null;
    begin
      case v_type
        when 'stat' then
          v_runs := coalesce(case when jsonb_typeof(p -> 'n') = 'number' then floor((p ->> 'n')::numeric)::int end, 1);
          if v_runs < 1 then v_reason := 'bad run count';
          else v_reason := public._apply_stat_v2(v_uid, p_game_id, p ->> 'id', p -> 'value', v_at, false, v_runs);
          end if;
        when 'score' then
          v_reason := public._apply_score(v_uid, p_game_id, p ->> 'lb', p -> 'value', v_at);
        when 'achievement' then
          v_reason := public._apply_claim(v_uid, p_game_id, p ->> 'id',
                        coalesce(to_timestamp((p ->> 'unlockedAt')::double precision / 1000), v_at));
        when 'session' then
          insert into public.play_sessions (user_id, game_id, duration_ms, client_at)
          values (v_uid, p_game_id, least(greatest(coalesce((p ->> 'durationMs')::numeric, 0), 0), 86400000)::int, v_at);
        when 'sessions' then
          -- runs of one client day rolled up by the SDK when the queue got long
          v_runs := floor((p ->> 'count')::numeric)::int;
          if v_runs is null or v_runs < 1 or v_runs > 100000 then
            v_reason := 'bad run count';
          else
            -- at most 24 h per run; no int4 clamp any more (duration_ms is bigint)
            v_dur := least(greatest(coalesce((p ->> 'durationMs')::numeric, 0), 0), 86400000::numeric * v_runs)::bigint;
            insert into public.play_sessions (user_id, game_id, duration_ms, client_at, runs)
            values (v_uid, p_game_id, v_dur, v_at, v_runs);
          end if;
        when 'snapshot' then
          -- backfill of progress no queued event carries: totals take the larger value, achievements union
          for k, val in select key, value from jsonb_each(coalesce(p -> 'stats', '{}')) loop
            v_stat_at := null;
            if jsonb_typeof(p -> 'statAt' -> k) = 'number' then
              begin
                v_stat_at := least(to_timestamp((p -> 'statAt' ->> k)::double precision / 1000), v_now);
              exception when others then
                v_stat_at := null;
              end;
            end if;
            perform public._apply_stat(v_uid, p_game_id, k, val, coalesce(v_stat_at, v_at), true);
          end loop;
          for k, val in select key, value from jsonb_each(coalesce(p -> 'best', '{}')) loop
            perform public._apply_score(v_uid, p_game_id, k, val, v_at);
          end loop;
          for k, val in select key, value from jsonb_each(coalesce(p -> 'achievements', '{}')) loop
            perform public._apply_claim(v_uid, p_game_id, k, least(to_timestamp((val #>> '{}')::double precision / 1000), v_now));
          end loop;
          insert into public.user_library (user_id, game_id, first_played_at, last_played_at)
          values (v_uid, p_game_id, v_now, v_now) on conflict do nothing;
        else
          v_reason := 'unknown type';
      end case;
    exception when data_exception then
      v_reason := 'bad value'; -- e.g. a number that does not fit; the event is final, the batch goes on
    end;

    v_status := case when v_reason is null then 'accepted' when v_reason = 'deferred' then 'deferred' else 'rejected' end;
    update public.ingest_log set status = v_status where user_id = v_uid and idem = v_idem;
    v_results := v_results || case when v_reason is null
      then jsonb_build_object('idem', v_idem, 'status', v_status)
      else jsonb_build_object('idem', v_idem, 'status', v_status, 'reason', v_reason) end;
  end loop;

  -- server-side rule achievements ({"stat": x, "gte": n}) for this game
  insert into public.user_achievements (user_id, game_id, ach_id, unlocked_at, source)
  select v_uid, a.game_id, a.ach_id, v_now, 'rule'
    from public.achievements a
    join public.user_stats us on us.user_id = v_uid and us.game_id = a.game_id and us.stat_id = a.rule ->> 'stat'
   where a.game_id = p_game_id and a.rule ? 'stat' and us.value >= (a.rule ->> 'gte')::numeric
  on conflict do nothing;

  return jsonb_build_object(
    'results', v_results,
    'unlocked', coalesce((select jsonb_agg(ua.ach_id) from public.user_achievements ua
                           where ua.user_id = v_uid and ua.game_id = p_game_id and ua.created_at = v_now), '[]'::jsonb),
    'badges', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'description', b.description, 'iconUrl', b.icon_url) order by b.sort_order)
                          from public.user_badges ub join public.badges b on b.id = ub.badge_id
                         where ub.user_id = v_uid and ub.awarded_at = v_now), '[]'::jsonb),
    'stats', coalesce((select jsonb_object_agg(us.stat_id, coalesce(to_jsonb(us.value), to_jsonb(us.value_text)))
                         from public.user_stats us where us.user_id = v_uid and us.game_id = p_game_id), '{}'::jsonb),
    'schema', 7
  );
end $$;

-- ---------------------------------------------------------------------
-- 3. Server info (lets self-hosted servers and the client see what is installed)
-- ---------------------------------------------------------------------
create or replace function public.server_info()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('schema', 7, 'features', jsonb_build_array('batched-events', 'paged-lists', 'notification-summary'));
$$;

-- ---------------------------------------------------------------------
-- 4. Paged lists
-- ---------------------------------------------------------------------

-- Bell: unread count and one page of notifications in one request. Keyset paging by id (p_before = last id seen).
create or replace function public.my_notifications_summary(p_limit integer default 20, p_before bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'unread', (select count(*)::integer from public.notifications where user_id = (select auth.uid()) and read_at is null),
    'items', coalesce((select jsonb_agg(row_to_json(x)::jsonb order by x.id desc) from (
        select n.id, n.kind, n.actor_id, p.username as actor_username, p.avatar_url as actor_avatar_url,
               n.badge_id, coalesce(b.name, n.payload ->> 'name') as badge_name, n.created_at, n.read_at
          from public.notifications n
          left join public.profiles p on p.id = n.actor_id
          left join public.badges b on b.id = n.badge_id
         where n.user_id = (select auth.uid()) and (p_before is null or n.id < p_before)
         order by n.id desc
         limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'::jsonb)
  );
$$;

-- Reviews, newest first, keyset paging by (updated_at, user_id). Same counters as get_game_reviews().
create or replace function public.get_game_reviews_page(p_game_id text, p_limit integer default 20,
                                                        p_before timestamptz default null, p_before_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_me uuid := (select auth.uid());
  v_up integer;
  v_down integer;
  v_mine jsonb;
  v_list jsonb;
  v_count integer;
begin
  if p_game_id is null or p_game_id = '' then
    return jsonb_build_object('game_id', p_game_id, 'up', 0, 'down', 0, 'total', 0, 'mine', null, 'reviews', '[]'::jsonb, 'next', null);
  end if;
  -- only reviews the caller may see (section 8): counters do not leak hidden reviews either
  select count(*) filter (where r.rating = 5)::integer, count(*) filter (where r.rating = 1)::integer
    into v_up, v_down from public.reviews r where r.game_id = p_game_id and public.can_view_reviews(r.user_id);
  if v_me is not null then
    select jsonb_build_object('recommend', r.rating = 5, 'body', r.body, 'created_at', r.created_at, 'updated_at', r.updated_at)
      into v_mine from public.reviews r where r.game_id = p_game_id and r.user_id = v_me;
  end if;
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.updated_at desc, x.user_id desc), '[]'::jsonb), count(*)
    into v_list, v_count
    from (
      select r.user_id, p.username, p.display_name, p.avatar_url, (r.rating = 5) as recommend, r.body, r.created_at, r.updated_at
        from public.reviews r join public.profiles p on p.id = r.user_id
       where r.game_id = p_game_id and public.can_view_reviews(r.user_id)
         and (p_before is null or (r.updated_at, r.user_id) < (p_before, coalesce(p_before_user, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       order by r.updated_at desc, r.user_id desc
       limit v_limit
    ) x;
  return jsonb_build_object(
    'game_id', p_game_id, 'up', coalesce(v_up, 0), 'down', coalesce(v_down, 0), 'total', coalesce(v_up, 0) + coalesce(v_down, 0),
    'mine', v_mine, 'reviews', v_list,
    'next', case when v_count = v_limit then jsonb_build_object(
      'before', v_list -> (v_count - 1) ->> 'updated_at', 'before_user', v_list -> (v_count - 1) ->> 'user_id') end
  );
end $$;

-- Friends and requests, paged (requests first, then friends by name).
create or replace function public.my_friends_page(p_limit integer default 100, p_offset integer default 0)
returns table (user_id uuid, username text, display_name text, avatar_url text, status text, direction text, since timestamptz, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id, o.username, o.display_name, o.avatar_url, f.status,
         case when f.status = 'accepted' then 'mutual' when f.requested_by = auth.uid() then 'outgoing' else 'incoming' end,
         coalesce(f.accepted_at, f.created_at), o.last_seen_at
    from public.friendships f
    join public.profiles o on o.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
   where auth.uid() in (f.user_a, f.user_b)
   order by f.status desc, o.username, o.id
   limit least(greatest(coalesce(p_limit, 100), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- ---------------------------------------------------------------------
-- 5. Avatar URL: the user's own avatars/<id>/avatar.webp, optionally only on the configured host
-- ---------------------------------------------------------------------
-- Server settings readable only by the database owner / service role (no policies, RLS on).
-- Optional: insert into public.server_config values ('public_url', 'https://<project-ref>.supabase.co');
create table if not exists public.server_config (
  key   text primary key check (key ~ '^[a-z_]{2,40}$'),
  value text not null check (char_length(value) <= 500)
);
alter table public.server_config enable row level security;
revoke all on public.server_config from anon, authenticated;

create or replace function public.profiles_check_avatar()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_base text;
begin
  if new.avatar_url is null or (tg_op = 'UPDATE' and new.avatar_url is not distinct from old.avatar_url) then
    return new;
  end if;
  if new.avatar_url !~ ('^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/storage/v1/object/public/avatars/'
                        || new.id::text || '/avatar\.webp(\?v=[0-9]{1,20})?$') then
    raise exception 'avatar_url must be your own avatars/<id>/avatar.webp' using errcode = '23514';
  end if;
  select rtrim(value, '/') into v_base from public.server_config where key = 'public_url';
  if v_base is not null and not starts_with(new.avatar_url, v_base || '/storage/v1/object/public/avatars/') then
    raise exception 'avatar_url must be on this server' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists profiles_check_avatar on public.profiles;
create trigger profiles_check_avatar before insert or update of avatar_url on public.profiles
  for each row execute function public.profiles_check_avatar();

-- ---------------------------------------------------------------------
-- 6. Catalog: launch command belongs to the game's plugin; icons come from storage
-- ---------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'games_launch_command_check') then
    alter table public.games add constraint games_launch_command_check check (
      launch_command is null
      or (starts_with(launch_command, plugin_id || ':') and launch_command ~ '^[A-Za-z0-9._-]+:[A-Za-z0-9._:-]{1,100}$')
    ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_icon_url_check') then
    alter table public.games add constraint games_icon_url_check check (
      icon_url is null
      or icon_url ~ '^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/storage/v1/object/public/game-icons/[A-Za-z0-9/_.-]+\.webp$'
    ) not valid;
  end if;
end $$;
-- Existing rows are checked here; if one does not match, the whole migration rolls back and nothing changes.
alter table public.games validate constraint games_launch_command_check;
alter table public.games validate constraint games_icon_url_check;

-- ---------------------------------------------------------------------
-- 8. Review privacy (enforced server-side: RLS + RPCs)
-- ---------------------------------------------------------------------
-- Opt-in for "friends only" profiles that still want their reviews public. Public profiles are unaffected.
alter table public.profiles add column if not exists reviews_public boolean not null default false;
grant update (reviews_public) on public.profiles to authenticated;
grant select (reviews_public) on public.profiles to anon, authenticated;

-- May the caller see reviews written by p_author? (public profile, own review, accepted friend, or opted in)
create or replace function public.can_view_reviews(p_author uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_author = (select auth.uid()), false)
      or exists (select 1 from public.profiles p where p.id = p_author and (p.privacy = 'public' or p.reviews_public))
      or exists (select 1 from public.friendships f
                 where f.status = 'accepted'
                   and f.user_a = least(p_author, (select auth.uid())) and f.user_b = greatest(p_author, (select auth.uid())));
$$;

-- Direct table reads (PostgREST) follow the same rule as the RPCs.
drop policy if exists "reviews readable" on public.reviews;
drop policy if exists "reviews visible" on public.reviews;
create policy "reviews visible" on public.reviews for select using (public.can_view_reviews(user_id));

-- get_game_reviews() (used by ObsiGama <= 1.1): same signature and shape, now privacy-aware.
create or replace function public.get_game_reviews(p_game_id text, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_me uuid := (select auth.uid());
  v_up integer;
  v_down integer;
  v_mine jsonb;
  v_list jsonb;
begin
  if p_game_id is null or p_game_id = '' then
    return jsonb_build_object('game_id', p_game_id, 'up', 0, 'down', 0, 'total', 0, 'mine', null, 'reviews', '[]'::jsonb);
  end if;
  select count(*) filter (where r.rating = 5)::integer, count(*) filter (where r.rating = 1)::integer
    into v_up, v_down
    from public.reviews r where r.game_id = p_game_id and public.can_view_reviews(r.user_id);
  if v_me is not null then
    select jsonb_build_object('recommend', r.rating = 5, 'body', r.body, 'created_at', r.created_at, 'updated_at', r.updated_at)
      into v_mine from public.reviews r where r.game_id = p_game_id and r.user_id = v_me;
  end if;
  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_list
    from (
      select r.user_id, p.username, p.display_name, p.avatar_url, (r.rating = 5) as recommend, r.body, r.created_at, r.updated_at
        from public.reviews r join public.profiles p on p.id = r.user_id
       where r.game_id = p_game_id and public.can_view_reviews(r.user_id)
       order by r.updated_at desc
       limit v_limit
    ) x;
  return jsonb_build_object('game_id', p_game_id, 'up', coalesce(v_up, 0), 'down', coalesce(v_down, 0),
    'total', coalesce(v_up, 0) + coalesce(v_down, 0), 'mine', v_mine, 'reviews', v_list);
end $$;

revoke all on function public.can_view_reviews(uuid) from public;
grant execute on function public.can_view_reviews(uuid) to anon, authenticated;
revoke all on function public.get_game_reviews(text, integer) from public;
grant execute on function public.get_game_reviews(text, integer) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Grants (Supabase grants EXECUTE on new functions to anon/authenticated by default: revoke explicitly)
-- ---------------------------------------------------------------------
revoke all on function public._apply_stat_v2(uuid, text, text, jsonb, timestamptz, boolean, int) from public, anon, authenticated;
revoke all on function public.profiles_check_avatar() from public, anon, authenticated;
revoke all on function public.ingest_batch_v2(text, int, jsonb, jsonb) from public, anon;
revoke all on function public.my_notifications_summary(integer, bigint) from public, anon;
revoke all on function public.get_game_reviews_page(text, integer, timestamptz, uuid) from public;
revoke all on function public.my_friends_page(integer, integer) from public, anon;
revoke all on function public.server_info() from public;
grant execute on function public.ingest_batch_v2(text, int, jsonb, jsonb) to authenticated;
grant execute on function public.my_notifications_summary(integer, bigint) to authenticated;
grant execute on function public.get_game_reviews_page(text, integer, timestamptz, uuid) to anon, authenticated;
grant execute on function public.my_friends_page(integer, integer) to authenticated;
grant execute on function public.server_info() to anon, authenticated;
-- hygiene: write RPCs from migration 6 need a signed-in user anyway
revoke execute on function public.upsert_review(text, boolean, text) from anon;
revoke execute on function public.delete_review(text) from anon;

commit;
