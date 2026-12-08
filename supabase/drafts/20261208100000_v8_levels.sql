-- DRAFT migration v8: global XP and levels (Stage III design, docs/LEVELS.md).
-- STATUS: PENDING. Not applied anywhere except throwaway CI / local Postgres (scripts/test-sql.sh).
-- Lives in supabase/drafts/, not supabase/migrations/, so no tool applies it by accident. The owner decides if and
-- when it moves to supabase/migrations/ (docs/DATABASE_MIGRATIONS.md, "Pending: v8").
--
-- Additive only: two new read functions and a new server_info(). No table, no column, no change to any write path,
-- ingest function, RLS policy or existing RPC. Rollback: supabase/drafts/20261208100000_v8_levels_rollback.sql.
--
-- XP is derived on read from data the server already keeps de-duplicated (user_library roll-ups, user_achievements,
-- user_badges). Replaying a batch, a lost answer or a resend cannot add XP twice, because those sources are already
-- idempotent (ingest_log idem keys, primary keys on achievements and badges). Caps per game stop grinding one game.
-- Rules (keep in sync with src/levels.ts, both tested against the same numbers):
--   per game: 5 XP per run (at most 1000 runs) + 1 XP per full minute played (at most 6000 minutes)
--   50 XP per unlocked achievement, 100 XP per badge
--   level L needs 50 * L * (L - 1) XP in total (L1 = 0, L2 = 100, L3 = 300, ...), highest level 100
begin;

create or replace function public.level_of(p_xp bigint)
returns integer language plpgsql immutable set search_path = '' as $$
declare v_level integer;
begin
  if p_xp is null or p_xp <= 0 then return 1; end if;
  v_level := floor((1 + sqrt(1 + 4 * p_xp::numeric / 50)) / 2)::integer;
  while v_level > 1 and 50::bigint * v_level * (v_level - 1) > p_xp loop v_level := v_level - 1; end loop;
  while v_level < 100 and 50::bigint * (v_level + 1) * v_level <= p_xp loop v_level := v_level + 1; end loop;
  return least(greatest(v_level, 1), 100);
end $$;

-- internal: no privacy check here, only called by get_levels after can_view()
create or replace function public.player_xp(p_user uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(least(greatest(l.runs, 0), 1000) * 5
                            + least(greatest(l.playtime_ms, 0) / 60000, 6000))
                     from public.user_library l where l.user_id = p_user), 0)::bigint
       + coalesce((select count(*) from public.user_achievements a where a.user_id = p_user), 0) * 50
       + coalesce((select count(*) from public.user_badges b where b.user_id = p_user), 0) * 100;
$$;

-- Levels of up to 50 players in one call; players the caller may not see (private profile, not a friend) are left out.
create or replace function public.get_levels(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'xp', x.xp, 'level', public.level_of(x.xp)) order by x.id), '[]'::jsonb)
    from (select p.id, public.player_xp(p.id) as xp
            from (select distinct u as id from unnest(coalesce(p_ids, '{}'::uuid[])) u limit 50) ids
            join public.profiles p on p.id = ids.id
           where public.can_view(p.id)) x;
$$;

create or replace function public.server_info()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('schema', 8, 'features', jsonb_build_array('batched-events', 'paged-lists', 'notification-summary', 'levels'));
$$;

revoke all on function public.level_of(bigint) from public;
revoke all on function public.player_xp(uuid) from public, anon, authenticated;
revoke all on function public.get_levels(uuid[]) from public;
revoke all on function public.server_info() from public;
grant execute on function public.level_of(bigint) to anon, authenticated;
grant execute on function public.get_levels(uuid[]) to anon, authenticated;
grant execute on function public.server_info() to anon, authenticated;

commit;
