# Game → SDK → hub → server → profile integration checks (Stage IV-A.1)

Runs the **real glue code of a game copy** (`src/obsigama/index.*`) with the SDK it vendors, a fake hub
(`PlatformAPI`, protocol 1) and a scratch Postgres with schema v7 (`ingest_batch_v2`, `get_profile`). Nothing talks to
Supabase. Needs Node, the repo's `npm ci`, and a local Postgres (`PGHOST=/tmp PGPORT=55432`, see `docs/TESTING.md`).
The scripts recreate the scratch database `og_integ`.

```bash
node scripts/integration/scenarios.mjs <game-copy> hv|mog [scenario-number]   # 8 scenarios
node scripts/integration/accounts.mjs  <game-copy> hv|mog                    # A → B → A, sign out
OLD_ROOT=<copy with SDK 0.1.x> NEW_ROOT=<copy with SDK 0.2.0> node scripts/integration/upgrade.mjs hv|mog
```

Each line prints the profile (`get_profile`: runs, playtime, last played, achievements, stats) and the local SDK state.
Game copies are read-only clones; nothing is pushed to the game repositories.
