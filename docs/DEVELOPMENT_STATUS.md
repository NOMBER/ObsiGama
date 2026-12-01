# Development status

Updated after every stage. Newest first.

## Stage I: Reliability & Security (branch `stage-1-reliability-security`)

STAGE_I_RESULT_PLACEHOLDER

## Baseline (before Stage I)

- Base commit: `d1ddf99` (release 1.1.0, 25 Nov 2026), branch `main`.
- Environment: Node 24.22.1, npm ci from the lockfile, Postgres 17.12 (local scratch cluster, not Supabase).
- `npm run build`: passed (typecheck of hub, SDK and examples; esbuild production bundle identical to the committed `main.js`).
- `npm run lint`: passed, 0 problems (eslint-plugin-obsidianmd recommended).
- `npm test`: passed, 10 files, 55 tests.
- `npm run check`: passed.
- `scripts/test-sql.sh` (migrations 1–6 on the Supabase stub + `supabase/tests/smoke.sql`): passed, 73 checks.

## Audit findings (1 Dec 2026)

Severity: **H** data loss / security, **M** wrong behaviour, **L** hygiene.

### Sync (SDK 0.1.x, `packages/sdk/src/queue.ts`, `client.ts`)

1. **H** `replaceWithSnapshot()` drops every unsent event the snapshot "covers", but a snapshot has no sessions:
   unsent `session` events (runs, playtime) are lost whenever a snapshot is queued (first link, toggle on, import,
   queue overflow). Reproduced in `packages/sdk/test/stage1-sync.test.ts`.
2. **H** The snapshot goes in front of sent-but-unacknowledged events. If the first request was lost, the server
   applies `max(total, local total)` and then the resent delta again: double counting.
3. **H** `sum`/`count` totals in a snapshot are merged with `max()`. Unsent deltas replaced by the snapshot are lost
   when the account already has a larger total from another device.
4. **H** Queue overflow (2,000) drops the oldest events, sessions included, and "repairs" it with a snapshot (see 1).
   With "Online / sync" off for a long time the queue overflows by design.
5. **M** Events are not tied to an account: after switching ObsiGama accounts, events queued for account A are sent to
   account B after B's consent. Runs played while the game's toggle was off are never counted as sessions.
6. **M** A `retry` result would loop `flush()` forever (`again` is set whenever results are non-empty).
7. **M** The state file is written in place; a crash during the write leaves invalid JSON and the SDK starts empty.

### Hub (`src/`)

8. **M** "Server is not configured": `serverOf()` uses the custom server whenever both fields are non-empty, and
   `configured()` then rejects it (not https, short key, secret key). No fallback, unclear message. Reported by the owner.
9. **M** One session key (`obsigama-auth`) for every server: switching servers reuses the other server's session.
10. **M** `linkedGames` is keyed by game only; linking under account B silently replaces A's consent.
11. **M** `reconfigure()` has no generation guard: a slow `getSession()` from the previous client can overwrite the
    new state. Notifications can apply after an account switch.
12. **M** `resolveLaunchCommand()` falls back to the plugin's *first* command; `launch_command` from the catalog is not
    checked against `plugin_id` when it contains a colon.
13. **M** Images: any `avatar_url`/`icon_url` host is loaded (the DB check only looks for the path substring), so a
    crafted avatar URL makes every viewer's client contact a third-party host. Images are not blocked by the
    Online / sync switch if the view stays open.
14. **M** Offline (switch off) shows only "ObsiGama is offline": no library, no launching, no cache.
15. **L** Each render refreshes notifications (2 RPCs) and the catalog loads the full profile only to know which
    games are owned. Polling every 3 minutes regardless of focus/visibility. No in-flight dedupe.
16. **L** `data.json` changed by Obsidian Sync while the plugin runs is not reloaded (`onExternalSettingsChange`).

### Database (`supabase/migrations/`)

17. **M** `profiles.avatar_url` check accepts any host (`position(...) > 0`).
18. **M** `games.launch_command` has no constraint tying it to `plugin_id`.
19. **L** Functions created after migration 1 rely on Supabase default privileges; `upsert_review`/`delete_review` are
    executable by `anon` (harmless: they require `auth.uid()`), but new functions must revoke explicitly.
20. **L** `ingest_batch` has no per-user serialisation; two parallel batches can both pass the rate limit.
21. **L** Growing lists without pagination: reviews (fixed 50), friends (all), notifications (fixed 40).
22. **Info** `get_game_reviews` shows reviews of friends-only profiles (username + avatar) to everyone. Reviews are
    public statements, so this was kept; listed for the owner's decision.
23. **Info** Offline results are client-reported. Server checks (bounds, per-event caps, rate limits, dedupe) raise
    plausibility; they cannot prove a result is genuine.

What was verified as fine: RLS is enabled on every table; progress tables are written only by SECURITY DEFINER
functions with `search_path = ''`; internal helpers are revoked from API roles; storage policies keep avatars in the
user's own folder; buckets are WebP-only with size limits; the publishable key is the only key in the client and
secret keys are refused.
