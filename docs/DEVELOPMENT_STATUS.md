# Development status

Updated after every stage. Newest first.

## Stage I: Reliability & Security (branch `stage-1-reliability-security`)

Target 1.2.0 (hub), SDK 0.2.0, migration 7. Pull Request to `main`, **not merged, no tag, no release**.
Production database **not touched**.

### Done (audit findings in brackets)

- SDK 0.2.0: no lost sessions/playtime, no double counting with snapshots, bounded queue with roll-ups, `retry`
  without loops, crash-safe state file, events tagged per account, explicit import dialog [1–7].
- Hub: invalid or incomplete custom server → built-in server + clear reason in settings and hub (the
  "Server is not configured" bug) [8]; per-server session keys with 1.1 migration [9]; consent per server + account
  with 1.1 migration [10]; reconfigure generation guard [11]; safe Play command [12]; trusted images only, none
  offline [13]; offline library [14]; request cache, notification summary, focus-aware polling, library ids instead of
  the full profile, paged reviews/friends [15, 21]; reload of settings changed by sync [16].
- Migration 7 (`20261201100000_stage1_reliability_security.sql`): `ingest_batch_v2` (roll-ups, `n`, per-user lock,
  size limit, per-event bad-value rejection), `play_sessions.runs`, paging RPCs, `server_info`, avatar trigger,
  launch-command and icon constraints, explicit grants [17–21].
- Docs: `AGENTS.md`, `docs/ROADMAP.md`, `DATABASE_MIGRATIONS.md`, `SECURITY.md`, `TESTING.md`, `SUPABASE_BUDGET.md`,
  `DESIGN_SYSTEM.md` (draft), `CLOUD_SAVES.md` (design); README migration order (it listed only 2 of 6 files),
  privacy section, `INTEGRATION.md` (SDK 0.2.0), `ARCHITECTURE.md`.
- Found while testing and fixed: SDK 0.2.0 sent `n` on deltas within one run's cap; an old server would have answered
  `retry` forever (`test/hub-sdk-compat.test.ts`).

### Tests actually run (1 Dec 2026, Node 24, Postgres 17 scratch cluster, Supabase stub)

- `npm run check` (build + lint + unit tests): passed. 18 test files, 104 tests (baseline: 10 files, 55 tests).
- `scripts/test-sql.sh`: passed. Fresh install 1→7 + `smoke.sql` (73) + `stage1.sql` (37); upgrade path 1→6 with
  smoke data, then 7, then `stage1.sql` (37); rollback test (2).
- Game compatibility (copies of HELLVAULT and Mini Old Games in a scratch folder, SDK 0.2.0 dropped in, nothing
  pushed): both build; HELLVAULT 15/15 and Mini Old Games 84 unit tests + 6 integration suites pass after the
  test-only edits described in `INTEGRATION.md` (file list includes `.bak`; snapshot totals exclude pending deltas).
  Without the edits: HELLVAULT 14/15 and Mini Old Games suite `test15.js` fail on exactly those assertions.
  This check found that SDK timers threw without `window` (Node tests) and could skip a save; fixed.
- Not run: anything against real Supabase (by rule), Obsidian itself (no desktop here; manual checklist in
  `docs/TESTING.md`), iOS/Android.

### Open problems / follow-ups

- Manual test in Obsidian is still needed (settings UI on 1.8.7 and 1.13+, offline view, consent dialog).
- Games still vendor SDK 0.1.0/0.1.1; they get the sync fixes only after copying SDK 0.2.0 (no API change).
- SecretStorage for the session (needs `minAppVersion` ≥ 1.11.4 or a guarded path) – documented, not done.
- `ingest_log` / `scores` retention (`docs/SUPABASE_BUDGET.md`) – needs approval.
- Reviews of friends-only profiles stay visible (finding 22) – owner decision.
- `hub-view.ts` is ~1,000 lines; split it at the start of Stage II.

### Owner actions

1. Review the PR. 2. Back up production (`docs/DATABASE_MIGRATIONS.md`, Free plan has no automatic backups).
3. Run the read-only pre-check, then migration 7 in the SQL editor. 4. Optionally insert `server_config.public_url`.
5. Manual test in a test vault (`docs/TESTING.md`). 6. Approve merge and the 1.2.0 tag/release.
7. Later: update the games' vendored SDK to 0.2.0.

### Next agent continues

Stage II (redesign + full offline library) from `docs/ROADMAP.md`, starting by splitting `src/views/hub-view.ts`,
after the owner has merged this PR. If review comments arrive first, fix them on `stage-1-reliability-security`.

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
