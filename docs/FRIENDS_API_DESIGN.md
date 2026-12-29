# Friends list of a profile: limits and API design (draft, Stage IV-A.6 B)

## Now (schema v7, unchanged)

- `get_profile(username)` returns `counts.friends` (the real total) and `friends` — **at most 50** entries, already
  filtered by the viewed player's privacy (a restricted profile returns none).
- The profile shows up to 3 friends before Badges/Showcase, a clickable Friends counter and "All friends" / "+N".
  Both open a local panel with the list `get_profile` returned. No extra request is made, so there is no stale
  response to race with; a new render (navigation, account switch) removes the panel.
- If `counts.friends` is larger than the list, the panel says so: "Showing 50 of 73: the server returns at most 50
  friends per profile." Nothing is invented and no friend is hidden silently.

## Proposed (not applied; needs a migration after v7, owner's decision)

```sql
-- get_profile_friends(p_user uuid, p_after text default null, p_limit int default 50)
-- returns (user_id uuid, username text, display_name text, avatar_url text, since timestamptz)
-- * security definer, search_path = public; same visibility rule as get_profile:
--   self, public profile, or friends-only profile when the caller is a friend; otherwise empty
-- * keyset pagination on lower(username) > p_after, limit clamp 1..100
-- * rate-limited like the other profile RPCs
```

Client: the panel loads further pages with "Show more" while open; each response is checked against the panel's
profile id and the session epoch (as other requests are), so a late page of another profile or account is dropped.
