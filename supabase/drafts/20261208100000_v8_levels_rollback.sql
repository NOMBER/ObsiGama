-- Rollback of the DRAFT migration v8 (levels): back to exactly the migration 7 functions. No data to restore
-- (v8 adds no table or column).
begin;
drop function if exists public.get_levels(uuid[]);
drop function if exists public.player_xp(uuid);
drop function if exists public.level_of(bigint);
create or replace function public.server_info()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('schema', 7, 'features', jsonb_build_array('batched-events', 'paged-lists', 'notification-summary'));
$$;
revoke all on function public.server_info() from public;
grant execute on function public.server_info() to anon, authenticated;
commit;
