-- DRAFT migration v9: official game news and the unified News & Community feed (Stage IV-A, docs/NEWS.md).
-- STATUS: PENDING. Not applied anywhere except throwaway CI / local Postgres (scripts/test-sql.sh).
-- Lives in supabase/drafts/, not supabase/migrations/, so no tool applies it by accident.
--
-- Order: apply after migration 7 and (if used) after the v8 draft. It also works on v7 alone. If v8 is applied
-- AFTER v9, apply v9 again (v8 replaces server_info() and would hide the "news" feature; every statement here is
-- re-runnable). Rollback: supabase/drafts/20261209100000_v9_news_community_rollback.sql.
--
-- What it adds (nothing existing is changed except server_info() and one extra index on reviews):
--   game_news            official news per game: update / patch_notes / announcement. Written ONLY through
--                        upsert_game_news() / retract_game_news(); clients get no insert/update/delete grant.
--   news_editors         who may publish besides the game's developer (games.developer_id). Managed with SQL by the
--                        owner only (no client grant at all); a future Developer Center can manage it via an RPC.
--   news_write_log       rate limit bookkeeping (no client access).
--   get_feed()           one keyset-paginated feed: new games (derived from games.created_at, nothing stored),
--                        published news, and reviews the caller may see (can_view_reviews, the same rule as RLS).
--                        Computed on read: no per-follower fan-out, no extra rows per review, free-tier friendly.
--   get_game_news()      one game's news + can_publish for the caller.
-- No scraping, no webhook, no service_role: a GitHub release is entered by the owner/developer with its link,
-- and a "github_release" source must point into the game's own official repo (games.repo_url).
begin;

create table if not exists public.game_news (
  id           bigint generated always as identity primary key,
  game_id      text not null references public.games (id) on delete cascade,
  kind         text not null check (kind in ('update', 'patch_notes', 'announcement')),
  title        text not null check (char_length(title) between 3 and 120),
  summary      text check (char_length(summary) <= 300),
  body         text check (char_length(body) <= 8000),
  version      text check (version ~ '^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$'),
  source_url   text not null check (char_length(source_url) <= 500 and source_url ~ '^https://[^[:space:]]+$'),
  source_kind  text not null check (source_kind in ('owner', 'developer', 'github_release')),
  author_id    uuid references public.profiles (id) on delete set null,
  status       text not null default 'published' check (status in ('draft', 'published', 'retracted')),
  published_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
-- de-duplication: one live entry per game + source link, and one live entry per game + kind + version
create unique index if not exists game_news_source_uq on public.game_news (game_id, source_url) where status <> 'retracted';
create unique index if not exists game_news_version_uq on public.game_news (game_id, kind, version) where status <> 'retracted' and version is not null;
create index if not exists game_news_feed_idx on public.game_news (published_at desc, id desc) where status = 'published';
create index if not exists game_news_game_idx on public.game_news (game_id, published_at desc, id desc);
-- the feed's review part walks reviews newest first
create index if not exists reviews_feed_idx on public.reviews (updated_at desc, user_id desc, game_id desc);

alter table public.game_news enable row level security;
drop policy if exists "news readable" on public.game_news;
create policy "news readable" on public.game_news for select
  using (status = 'published' and exists (select 1 from public.games g where g.id = game_id and g.status = 'listed'));
revoke all on public.game_news from anon, authenticated;
grant select on public.game_news to anon, authenticated;

create table if not exists public.news_editors (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  game_id    text references public.games (id) on delete cascade,   -- null = every game (the owner)
  created_at timestamptz not null default now()
);
create unique index if not exists news_editors_uq on public.news_editors (user_id, coalesce(game_id, ''));
alter table public.news_editors enable row level security;
revoke all on public.news_editors from anon, authenticated;

create table if not exists public.news_write_log (
  user_id uuid not null,
  at      timestamptz not null default now(),
  is_new  boolean not null
);
create index if not exists news_write_log_idx on public.news_write_log (user_id, at desc);
alter table public.news_write_log enable row level security;
revoke all on public.news_write_log from anon, authenticated;

-- Server-side permission check: the game's developer or an editor (for that game or all games).
create or replace function public.can_publish_news(p_game_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (
       exists (select 1 from public.games g where g.id = p_game_id and g.developer_id = (select auth.uid()))
    or exists (select 1 from public.news_editors e where e.user_id = (select auth.uid()) and (e.game_id is null or e.game_id = p_game_id)));
$$;

-- Create (p_id null) or edit one news entry. Limits: 20 new entries and 60 writes per user per 24 h.
create or replace function public.upsert_game_news(
  p_id bigint, p_game_id text, p_kind text, p_title text, p_summary text, p_body text,
  p_version text, p_source_url text, p_source_kind text, p_published_at timestamptz default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_row public.game_news;
  v_repo text;
  v_id bigint;
  v_title text := btrim(coalesce(p_title, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_version text := nullif(btrim(coalesce(p_version, '')), '');
  v_url text := btrim(coalesce(p_source_url, ''));
  v_at timestamptz := coalesce(p_published_at, now());
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if p_id is not null then
    select * into v_row from public.game_news where id = p_id for update;
    if not found then raise exception 'news not found' using errcode = 'P0002'; end if;
    if v_row.game_id <> p_game_id then raise exception 'game of a news entry cannot change' using errcode = '22023'; end if;
  end if;
  if not public.can_publish_news(p_game_id) then raise exception 'not allowed to publish news for this game' using errcode = '42501'; end if;
  if v_at > now() + interval '5 minutes' then raise exception 'published_at is in the future' using errcode = '22023'; end if;
  if p_source_kind = 'github_release' then
    select rtrim(repo_url, '/') into v_repo from public.games where id = p_game_id;
    if v_repo is null or position(lower(v_repo || '/releases/') in lower(v_url)) <> 1 then
      raise exception 'a github_release source must be a release of the game''s official repo' using errcode = '22023';
    end if;
  end if;
  if (select count(*) from public.news_write_log where user_id = v_uid and at > now() - interval '24 hours') >= 60
     or (p_id is null and (select count(*) from public.news_write_log where user_id = v_uid and is_new and at > now() - interval '24 hours') >= 20) then
    raise exception 'news rate limit reached, try again tomorrow' using errcode = '54000';
  end if;

  if p_id is null then
    -- a replay of the same entry (lost answer, double click) returns the existing id instead of a duplicate
    select id into v_id from public.game_news
     where game_id = p_game_id and source_url = v_url and status <> 'retracted' and title = v_title and kind = p_kind;
    if v_id is not null then return v_id; end if;
    begin
      insert into public.game_news (game_id, kind, title, summary, body, version, source_url, source_kind, author_id, published_at)
      values (p_game_id, p_kind, v_title, v_summary, v_body, v_version, v_url, p_source_kind, v_uid, v_at)
      returning id into v_id;
    exception when unique_violation then
      raise exception 'this game already has news with that source link or version' using errcode = '23505';
    end;
  else
    begin
      update public.game_news set kind = p_kind, title = v_title, summary = v_summary, body = v_body, version = v_version,
             source_url = v_url, source_kind = p_source_kind, published_at = v_at, updated_at = now(),
             status = case when status = 'retracted' then 'published' else status end
       where id = p_id returning id into v_id;
    exception when unique_violation then
      raise exception 'this game already has news with that source link or version' using errcode = '23505';
    end;
  end if;
  insert into public.news_write_log (user_id, is_new) values (v_uid, p_id is null);
  delete from public.news_write_log where user_id = v_uid and at < now() - interval '2 days';
  return v_id;
end $$;

create or replace function public.retract_game_news(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game text;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select game_id into v_game from public.game_news where id = p_id;
  if v_game is null then raise exception 'news not found' using errcode = 'P0002'; end if;
  if not public.can_publish_news(v_game) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.game_news set status = 'retracted', updated_at = now() where id = p_id;
end $$;

create or replace function public.news_json(n public.game_news)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'game_id', n.game_id, 'kind', n.kind, 'title', n.title, 'summary', n.summary,
    'body', n.body, 'version', n.version, 'source_url', n.source_url, 'source_kind', n.source_kind,
    'published_at', n.published_at, 'status', n.status,
    'author', (select p.username from public.profiles p where p.id = n.author_id));
$$;

-- One game's news, newest first. Everyone sees published entries of listed games; the game's publishers also see
-- their retracted ones (so they can restore them). Keyset: (published_at, id) < (p_before_at, p_before_id).
create or replace function public.get_game_news(p_game_id text, p_limit integer default 20,
                                                p_before_at timestamptz default null, p_before_id bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_pub boolean := public.can_publish_news(p_game_id);
  v_items jsonb;
  v_last record;
  v_n integer;
begin
  if not v_pub and not exists (select 1 from public.games g where g.id = p_game_id and g.status = 'listed') then
    return jsonb_build_object('items', '[]'::jsonb, 'next', null, 'can_publish', false);
  end if;
  with page as (
    select n.* from public.game_news n
     where n.game_id = p_game_id
       and (n.status = 'published' or (v_pub and n.status = 'retracted'))
       and (p_before_at is null or (n.published_at, n.id) < (p_before_at, coalesce(p_before_id, 9223372036854775807)))
     order by n.published_at desc, n.id desc
     limit v_lim)
  select coalesce(jsonb_agg(public.news_json(page) order by page.published_at desc, page.id desc), '[]'::jsonb), count(*)
    into v_items, v_n from page;
  if v_n = v_lim then
    select (x ->> 'published_at') as at, (x ->> 'id')::bigint as id into v_last from jsonb_array_elements(v_items) x offset v_n - 1;
    return jsonb_build_object('items', v_items, 'next', jsonb_build_object('at', v_last.at, 'id', v_last.id), 'can_publish', v_pub);
  end if;
  return jsonb_build_object('items', v_items, 'next', null, 'can_publish', v_pub);
end $$;

-- The unified feed. p_types: any of new_game, update, patch_notes, announcement, review (null/empty = all).
-- p_friends: only reviews by accepted friends. p_library: only games in the caller's library.
-- Order (at desc, key desc) with keys g:<game> / n:<12-digit id> / r:<user>:<game>, compared in "C" collation so the
-- client sorts the same way. Each source reads at most p_limit rows past the cursor, then the union is cut to p_limit.
create or replace function public.get_feed(p_types text[] default null, p_friends boolean default false, p_library boolean default false,
                                           p_limit integer default 20, p_before_at timestamptz default null, p_before_key text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_all boolean := p_types is null or cardinality(p_types) = 0;
  v_key text := coalesce(p_before_key, '');
  v_items jsonb;
  v_n integer;
begin
  if (p_friends or p_library) and v_uid is null then
    return jsonb_build_object('items', '[]'::jsonb, 'next', null);
  end if;
  with
  lib as (select l.game_id from public.user_library l where p_library and l.user_id = v_uid),
  new_games as (
    select g.created_at as at, ('g:' || g.id) collate "C" as key, 'new_game'::text as kind, g.id as game_id,
           g.name as title, g.description as summary, null::text as body, null::text as version, null::text as source_url,
           'catalog'::text as source_kind, null::uuid as author_id, null::boolean as recommend, null::timestamptz as created_at,
           null::bigint as news_id
      from public.games g
     where (v_all or 'new_game' = any (p_types)) and not p_friends and g.status = 'listed'
       and (not p_library or g.id in (select game_id from lib))
       and (p_before_at is null or g.created_at <= p_before_at)
       and (p_before_at is null or (g.created_at, ('g:' || g.id) collate "C") < (p_before_at, v_key collate "C"))
     order by g.created_at desc, g.id desc limit v_lim),
  news as (
    select n.published_at, ('n:' || lpad(n.id::text, 12, '0')) collate "C", n.kind, n.game_id, n.title, n.summary, n.body,
           n.version, n.source_url, n.source_kind, n.author_id, null::boolean, n.created_at, n.id
      from public.game_news n join public.games g on g.id = n.game_id and g.status = 'listed'
     where n.status = 'published' and (v_all or n.kind = any (p_types)) and not p_friends
       and (not p_library or n.game_id in (select game_id from lib))
       and (p_before_at is null or n.published_at <= p_before_at)
       and (p_before_at is null or (n.published_at, ('n:' || lpad(n.id::text, 12, '0')) collate "C") < (p_before_at, v_key collate "C"))
     order by n.published_at desc, n.id desc limit v_lim),
  revs as (
    select r.updated_at, ('r:' || r.user_id || ':' || r.game_id) collate "C", 'review'::text, r.game_id, null::text,
           null::text, r.body, null::text, null::text, null::text, r.user_id, r.rating = 5, r.created_at, null::bigint
      from public.reviews r join public.games g on g.id = r.game_id and g.status = 'listed'
     where (v_all or 'review' = any (p_types))
       and public.can_view_reviews(r.user_id)                      -- the same privacy rule as the RLS policy
       and (not p_friends or (r.user_id <> v_uid and exists (select 1 from public.friendships f where f.status = 'accepted'
              and f.user_a = least(r.user_id, v_uid) and f.user_b = greatest(r.user_id, v_uid))))
       and (not p_library or r.game_id in (select game_id from lib))
       and (p_before_at is null or r.updated_at <= p_before_at)
       and (p_before_at is null or (r.updated_at, ('r:' || r.user_id || ':' || r.game_id) collate "C") < (p_before_at, v_key collate "C"))
     order by r.updated_at desc, r.user_id desc, r.game_id desc limit v_lim),
  page as (
    select * from (select * from new_games union all select * from news union all select * from revs) u
     order by at desc, key desc limit v_lim)
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', p.key, 'kind', p.kind, 'at', p.at, 'game_id', p.game_id, 'title', p.title, 'summary', p.summary,
           'body', p.body, 'version', p.version, 'source_url', p.source_url, 'source_kind', p.source_kind,
           'recommend', p.recommend, 'created_at', p.created_at, 'news_id', p.news_id,
           'author', (select jsonb_build_object('id', pr.id, 'username', pr.username, 'display_name', pr.display_name, 'avatar_url', pr.avatar_url)
                        from public.profiles pr where pr.id = p.author_id))
           order by p.at desc, p.key desc), '[]'::jsonb), count(*)
    into v_items, v_n from page p;
  if v_n = v_lim then
    return jsonb_build_object('items', v_items, 'next', jsonb_build_object('at', v_items -> (v_n - 1) -> 'at', 'key', v_items -> (v_n - 1) -> 'key'));
  end if;
  return jsonb_build_object('items', v_items, 'next', null);
end $$;

-- server_info: schema 9, and "levels" only when the v8 draft is present.
create or replace function public.server_info()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('schema', 9, 'features',
    jsonb_build_array('batched-events', 'paged-lists', 'notification-summary')
    || case when to_regprocedure('public.get_levels(uuid[])') is not null then '["levels"]'::jsonb else '[]'::jsonb end
    || '["news"]'::jsonb);
$$;

revoke all on function public.can_publish_news(text) from public;
revoke all on function public.upsert_game_news(bigint, text, text, text, text, text, text, text, text, timestamptz) from public, anon;
revoke all on function public.retract_game_news(bigint) from public, anon;
revoke all on function public.news_json(public.game_news) from public, anon, authenticated;
revoke all on function public.get_game_news(text, integer, timestamptz, bigint) from public;
revoke all on function public.get_feed(text[], boolean, boolean, integer, timestamptz, text) from public;
revoke all on function public.server_info() from public;
grant execute on function public.can_publish_news(text) to anon, authenticated;
grant execute on function public.upsert_game_news(bigint, text, text, text, text, text, text, text, text, timestamptz) to authenticated;
grant execute on function public.retract_game_news(bigint) to authenticated;
grant execute on function public.get_game_news(text, integer, timestamptz, bigint) to anon, authenticated;
grant execute on function public.get_feed(text[], boolean, boolean, integer, timestamptz, text) to anon, authenticated;
grant execute on function public.server_info() to anon, authenticated;

commit;
