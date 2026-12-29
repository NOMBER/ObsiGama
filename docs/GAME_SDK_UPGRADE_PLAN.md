# Plan: upgrading the vendored SDK in HELLVAULT and Mini Old Games to 0.2.0

Status: **plan only.** Nothing in the game repositories has been changed. Each game gets its own branch and its
own pull request in a separate stage, after ObsiGama PR #1 is approved and SDK 0.2.0 is tagged.

| Game | Repository | Plugin id | Vendored SDK now | Where |
|---|---|---|---|---|
| HELLVAULT | `NOMBER/HELLVAULT` (checked at `8048a4c`) | `vault-shards` | 0.1.0 | `src/obsigama/sdk/` (TypeScript, bundled by `scripts/build.mjs`) |
| Mini Old Games | `NOMBER/Mini-Old-Games` (checked at `2b5e7dd`) | `good-old-games` | 0.1.1 | `src/obsigama/sdk/` (TypeScript, bundled by `build.mjs`) |

Both games use the SDK only through `SClient`, `addConnectSetting()` and `statusText()` (glue in
`src/obsigama/index.ts` / `index.js`). Neither game changes plugin id, `data.json` format or gameplay.

## Why upgrade

Fixed in 0.2.0 (see `packages/sdk/README.md`): runs queued before a snapshot are no longer dropped; progress made
while the toggle was off is no longer lost to `max()`; a lost request is not counted twice; the queue is bounded
(roll-ups, never truncated); `obsigama-sync.json` is crash-safe (`.bak` written first); events are bound to the
server + account they were made for; results made after an account switch or while signed out are **unassigned**
and are only added to an account by an explicit choice ("Add to @user" in the settings row, or the hub's consent
dialog, which names the account and the count).

Compatibility: protocol 1 is unchanged and additive. SDK 0.2.0 works with hub 1.1.0 and 1.2.0, with a server
with or without migration 7 (it falls back to plain events; tested in `test/hub-sdk-compat.test.ts`). Games keep
working offline and without ObsiGama installed. Old 0.1.x state files load as-is (`normalizeState`).

## Steps (per game, separate PR each)

1. Branch from the game's `main`, e.g. `obsigama-sdk-0.2.0`.
2. Replace the files in `src/obsigama/sdk/` with `packages/sdk/src/*.ts` from the approved ObsiGama commit/tag
   (`client.ts`, `index.ts`, `manifest.ts`, `protocol.ts`, `queue.ts`, `settings-ui.ts`, `state.ts`, `storage.ts`).
   Keep `LICENSE` (MIT); update the first line of the vendored `README.md` to the new tag/commit.
3. No glue changes are needed: the public API is a superset (`assignUnassigned()`, `SyncStatus.unassigned`,
   `LinkRequest.unassigned` are new). The ready-made settings row shows the new "Results not assigned to an account"
   row by itself (hidden when there are none).
4. Two test-only changes (the game code stays as it is):
   - **Both games:** the "SDK writes only its own file" assertion must also allow `obsigama-sync.json.bak`
     (crash-safe storage writes a backup copy first).
     - HELLVAULT `tests/obsigama.test.js`: `name.endsWith("/obsigama-sync.json") || name.endsWith("/obsigama-sync.json.bak")`
     - Mini Old Games `test/integration/test15.js`: same for `.obsidian/plugins/good-old-games/obsigama-sync.json.bak`
   - **Mini Old Games only** (`test15.js`, backfill check): the first sync now sends the snapshot **minus** the
     deltas that travel in the same request (so nothing is counted twice). Assert `snapshot + deltas in the same
     submit = local total` (8 for `snake.runs`) instead of `snapshot = 8`.
5. `npm ci && npm run build && npm test`.
6. Manual check in a test vault (not the main vault): game without ObsiGama; with ObsiGama offline; sign in, allow
   the game, finish a run, check the hub; switch account, play, check that the run is shown as "not assigned" and is
   not sent; "Add to @user"; restart Obsidian mid-sync and check no run is lost or doubled.
7. Bump the game's patch/minor version (its own release process), PR, review, merge, release — each by the owner.

## Already verified (scratch copies only, not pushed)

With SDK 0.2.0 from this PR dropped into copies of both repositories:
- both games build;
- without the test changes: HELLVAULT 14/15 pass (the `.bak` assertion fails), Mini Old Games `test15.js` fails
  (`.bak` + the snapshot expectation);
- with the two test changes: HELLVAULT 15/15, Mini Old Games 84/84 unit + all integration suites (test … test16) pass.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| A player switches accounts and wonders why a run did not sync | Status line says "N not assigned to an account"; one click adds them; nothing is lost |
| The first sync after the upgrade sends a new snapshot | Snapshot = local total − pending deltas; the server merges totals with `max()`: no double counting (tested) |
| Server without migration 7 | SDK splits roll-ups into plain events (`mode: split`) and strips `n`; hub falls back to `ingest_batch` |
| Older hub (1.1.0) | No `accountKey`: the SDK uses the user id, as 0.1.x did; no `import-consent`: the hub may skip the dialog for a re-link |
| `.bak` file next to `obsigama-sync.json` | Expected (crash safety); same folder, same plugin, never `data.json` |
| Bundle size | HELLVAULT `main.js` 303.9 → 320.9 KB (+17 KB, measured on the scratch build); Mini Old Games similar |
| Mobile | No Node APIs; timers fall back gracefully when `window` is missing (tested in the games' sandboxes) |

Rollback for a game: revert its PR. 0.1.x loads the 0.2.0 state file (unknown fields are ignored), but roll-up
events (`sessions`, `n`) still in the queue would be rejected by 0.1.x's path, so let the queue sync empty
(status "Synced", nothing pending or unassigned) before downgrading.
