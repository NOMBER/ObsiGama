# Full achievement list of a profile — server API design (proposal, not applied)

Status: **design only**. No migration is part of this change; migration 7 is unchanged and v8/v9 are not applied.

## Today (schema v7)

- `get_profile(p_username)` returns `recent_achievements`: the newest **12** unlocks (name, icon, time). No description.
- The client (Stage IV-A.5) shows each recent achievement with its description and game by reading the public
  `achievements` definitions once for all games of the list (`achievementDefsFor`, cached 10 min).
- "Show all (N)" reads `user_achievements` for that player directly (`userAchievements`, at most 2000 rows, newest
  first). RLS policy `achievements visible` (`can_view(user_id)`) decides: own profile, public profiles, friends-only
  profiles for friends. A restricted profile shows no list and makes no request.
- If that request fails, the list says honestly that only the newest 12 are shown (server limit).

## Known limits of the client approach

1. Two requests on "Show all" (unlocks + definitions of up to 50 games); more than 50 games → definitions of the
   first 50 only (descriptions of the rest are left out, never invented).
2. Hard cap of 2000 unlocks; the UI says when the cap is reached.
3. The `achievements` table (including definitions of hidden achievements) is public. The client hides the description
   of a hidden achievement on other players' profiles, but the data itself is readable (see SECURITY_AUDIT_IV_A5.md).

## Proposed RPC (future migration, after owner approval)

```sql
-- returns only what the viewer may see; hidden descriptions only to their owner
create function public.profile_achievements(p_user uuid, p_before timestamptz default null, p_limit int default 200)
returns table (game_id text, game_name text, ach_id text, name text, description text, icon text,
               hidden boolean, unlocked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select ua.game_id, g.name, ua.ach_id, a.name,
         case when a.hidden and ua.user_id <> auth.uid() then null else a.description end,
         a.icon, a.hidden, ua.unlocked_at
    from public.user_achievements ua
    join public.achievements a on a.game_id = ua.game_id and a.ach_id = ua.ach_id
    join public.games g on g.id = ua.game_id
   where ua.user_id = p_user and public.can_view(p_user)
     and (p_before is null or ua.unlocked_at < p_before)
   order by ua.unlocked_at desc, ua.game_id, ua.ach_id
   limit least(greatest(p_limit, 1), 500);
$$;
revoke all on function public.profile_achievements(uuid, timestamptz, int) from public;
grant execute on function public.profile_achievements(uuid, timestamptz, int) to anon, authenticated;
```

- Keyset pagination by `unlocked_at` (ties: add `(game_id, ach_id)` to the cursor if needed).
- Index: v7 has only the primary key (user_id, game_id, ach_id) and `(game_id, ach_id)`; the RPC (and today's client
  query) would benefit from `create index on public.user_achievements (user_id, unlocked_at desc)` in that migration.
- Hidden definitions: separately consider `revoke select` on `achievements.description` for hidden rows (a view or
  column policy), so the public table stops exposing them.
- Client: `Backend.profileAchievements()`; `HubData` keeps the same cache keys; the current client path stays as the
  fallback for servers without the RPC (`server_info.features`).
- Tests: isolated Postgres — owner / friend / stranger / restricted / hidden / pagination / 0 rows.
