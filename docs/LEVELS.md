# Global XP and levels (Stage III design)

Status: **design + draft server part**. The client code is in the plugin (`src/levels.ts`, profile level card);
the server part is the draft migration v8 (`supabase/drafts/20261208100000_v8_levels.sql`), **pending, not applied**.
Until the owner applies it, the hub says "Levels and XP arrive with a server update" and shows no level at all:
no fake or locally guessed levels.

## Accrual rules

| Source | XP | Cap |
|---|---|---|
| A counted run (`user_library.runs`) | 5 | 1000 runs per game |
| A full minute played (`user_library.playtime_ms`) | 1 | 6000 minutes (100 h) per game |
| An unlocked achievement (`user_achievements`) | 50 | none (achievements are finite and server-checked) |
| A badge (`user_badges`) | 100 | none |

Level L needs `50 · L · (L − 1)` XP in total: level 2 at 100, 3 at 300, 4 at 600, 10 at 4,500, 100 (highest) at
495,000. Numbers are checked in TypeScript (`test/levels.test.ts`) and in SQL (`supabase/tests/v8_levels.sql`).

## Idempotency

XP is **derived on read** from tables that are already de-duplicated by the server:

- runs and playtime come from `user_library`, which only `ingest_batch` / `ingest_batch_v2` change, and those
  accept each `idem` key once per user (`ingest_log`); a resend, a lost answer or a replayed batch is a duplicate;
- achievements and badges have primary keys `(user, game, achievement)` / `(user, badge)`.

So there is no XP ledger that could be written twice, no new write path, and no change to the game SDK or queues.
The SQL test replays the same batch and checks that XP does not change. Caps per game keep one game from
dominating and make simple farming (many tiny runs) pay little.

Trade-off: if the server ever corrects library numbers, XP follows. That is intended (XP always matches what the
profile shows).

## Data model

No new table. Functions (draft v8):

- `level_of(xp bigint) → int` (immutable, public);
- `player_xp(user uuid) → bigint` (internal; not executable by API roles);
- `get_levels(ids uuid[]) → jsonb [{id, xp, level}]` for up to 50 players, only those `can_view()` allows;
- `server_info()` reports `schema: 8` and the feature `levels`.

If levels later need history (for Replay, Stage V) or per-season resets, add a `user_xp_daily` roll-up then; the
derived total stays the source of truth.

## Client

- `Backend.supports("levels")` reads the feature list of `server_info()` (already requested once per server after
  sign-in, no extra request; guests see no levels). `Backend.levels(ids)` returns `null` **without a request** when the feature is missing.
- `HubData.levels(ids)` caches answers 60 s per set of ids, scoped to server + account like all hub data.
- The client recomputes level and progress from the server's XP with the same curve (`levelOf`), so the progress bar
  is exact; malformed answers are dropped, never guessed.
- UI: level card on profiles (own and visible others), hidden on restricted profiles. Friends lists and the
  dashboard can use the same call later (one request for up to 50 players).
