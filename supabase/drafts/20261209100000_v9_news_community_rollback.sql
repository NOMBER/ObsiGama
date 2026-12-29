-- Rollback of DRAFT v9 (news & community feed). Removes only what v9 added; restores server_info() to schema 8
-- (when the v8 draft is present) or 7. Official news rows are dropped: export them first if they matter.
begin;
drop function if exists public.get_feed(text[], boolean, boolean, integer, timestamptz, text);
drop function if exists public.get_game_news(text, integer, timestamptz, bigint);
drop function if exists public.news_json(public.game_news);
drop function if exists public.retract_game_news(bigint);
drop function if exists public.upsert_game_news(bigint, text, text, text, text, text, text, text, text, timestamptz);
drop function if exists public.can_publish_news(text);
drop table if exists public.news_write_log;
drop table if exists public.news_editors;
drop table if exists public.game_news;
drop index if exists public.reviews_feed_idx;

do $$
begin
  if to_regprocedure('public.get_levels(uuid[])') is not null then
    create or replace function public.server_info()
    returns jsonb language sql stable security definer set search_path = '' as $f$
      select jsonb_build_object('schema', 8, 'features', jsonb_build_array('batched-events', 'paged-lists', 'notification-summary', 'levels'));
    $f$;
  else
    create or replace function public.server_info()
    returns jsonb language sql stable security definer set search_path = '' as $f$
      select jsonb_build_object('schema', 7, 'features', jsonb_build_array('batched-events', 'paged-lists', 'notification-summary'));
    $f$;
  end if;
end $$;
revoke all on function public.server_info() from public;
grant execute on function public.server_info() to anon, authenticated;
commit;
