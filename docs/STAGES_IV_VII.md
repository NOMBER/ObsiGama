# Stages IV–VII: groundwork and architecture notes (prepared in Stage III)

Nothing here adds server permissions, migrations or public APIs. What already runs in the plugin is marked
**built**; everything else is a design for the owner to approve before any server work.

## IV. Leaderboards and friend challenges

**Built (on today's server):** game page → Leaderboards tab (`src/ui/leaderboard.ts`, `renderLeaderboardsTab`).
Board ("mode") picker from the public `leaderboards` table, all-time top 100 from the existing `get_leaderboard`
(privacy by `can_view`, flagged scores excluded), Everyone / Friends (friends = the same top 100 filtered to me and
accepted friends, ranks stay global, the screen says so). Two requests, only when the tab is opened, cached.

**Needs a server update (design):**

- Periods (week / month): a `leaderboard_period_best(game_id, lb_id, period, period_start, user_id, value)` roll-up
  written by `ingest_batch_v2` in the same transaction as `leaderboard_best` (idempotent through `ingest_log`), and
  `get_leaderboard_v2(game, lb, period, scope, limit, cursor)` with `scope = 'friends'` evaluated server-side
  (friends outside the global top included). The period selector in the UI already exists with one option.
- Friend challenges: `challenges(id, game_id, lb_id, from_user, to_user, target numeric, period, status, created_at,
  expires_at)`; created by an RPC that checks friendship and a daily rate limit (like friend requests), resolved by
  comparing `leaderboard_best` / period best at expiry (no client trust). Notifications reuse `notifications`
  (`kind = 'challenge'`). No push, no polling: the bell summary already loads them.

## V. Replay (monthly / yearly summaries)

**Built groundwork:** session roll-ups are grouped per UTC day since migration 7; profiles carry runs, playtime and
achievements per game.

**Design:** a client component "Replay card" that renders a period summary object
`{period, runs, playtime_ms, games: [{game_id, runs, playtime_ms}], achievements: n, best: [...]}` with share-free
output (no public URLs). Server: `my_replay(period_start, period)` reading `play_sessions` day roll-ups and
`user_achievements.unlocked_at`; own account only (no other players' data). Empty months show an empty state,
never estimates.

## VI. Cloud saves

See `docs/CLOUD_SAVES.md` (design draft). Refinements from Stages II–III:

- the per-account + server scoping used for hub preferences (`__ui` in `data.json`) is the model for save slots:
  a slot belongs to `accountKey` and never follows another account after a switch;
- the Online / sync switch must block uploads and downloads alike (same `net` guard as every request);
- a save download is a conflict-prone write into a game's own files: games must opt in through the SDK
  (`saves: { export, import }`), the hub never writes into another plugin's folder directly.

## VII. Developer Center and moderation

**Design only.**

- Developer Center: a hub section visible to users who own a `games.developer_id` row; reads its own games' public
  data plus aggregate counts (players, runs, reviews) through a definer RPC that checks `developer_id = auth.uid()`.
  Manifest publishing keeps the existing `game_keys` / `game_manifests` design (signed manifests from a CLI); the
  plugin never holds a signing key.
- Moderation: `reports(id, reporter, target_kind, target_id, reason, created_at, status)`, insert-only for users with
  a rate limit; review / hide actions only through definer RPCs restricted to a `moderators` table — never the
  `service_role` key in any client. Reviews and bios already have size limits and plain-text rendering.
- Performance budget stays the free tier: every new list is paged, cached client-side with the existing
  `RequestCache`, and loaded only when its screen is open (see `docs/SUPABASE_BUDGET.md`).
