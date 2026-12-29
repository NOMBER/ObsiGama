# @obsigama/sdk

Zero-dependency SDK for Obsidian game plugins: offline-first local stats / best scores / achievements, and optional
sync of every finished run to the player's **OBSIGAMA** account. See [INTEGRATION.md](../../INTEGRATION.md).

```ts
const s = await SClient.create({ plugin: this, manifest });
await s.endRun({ durationMs, stats: { runs: 1, kills }, scores: { score }, achievements: ["no_damage"] });
addConnectSetting(containerEl, s, Setting, { lang: "en" });
```

## Reliable operations (0.2.1)

A game that may repeat a result later (after a crash or restart) passes a stable operation id:

```ts
const acct = s.accountForNewEvents();             // store with the result in your own journal
const r = await s.endRun({ opId: `hv:${runId}:final`, at, acct, durationMs, stats, scores });
if (r.saved) markFinal(runId);                    // confirmed on disk
else if (r.conflict) reportBug(runId);            // same id, other result: nothing was changed
else retryLater(runId);                           // same call again later; never counted twice
```

- `opId`: 1–48 characters `[A-Za-z0-9:_.-]`, unique for the player across games (prefix + run id). Event keys are
  `<opId>#0`, `<opId>#1`, … (session, then stats, scores, achievements, each sorted; since 0.2.2 every item of the
  call keeps its position even when it adds no event, e.g. an achievement already unlocked here), so with the split suffix of old
  servers (`.<n>`) a key stays within the server's 64 characters.
- The id and a fingerprint of the result are written **in the same write** as the events. `saved: true` only after the
  disk confirmed that write. A repeat returns `duplicate: true`; if the first write failed, the repeat writes again and
  reports the real result. Concurrent calls with the same id share one set of events. Another result under a known id
  is a `conflict` and changes nothing.
- Nothing is sent to the hub unless the state that marks it as sent is on disk.
- `getOp(opId)`: `prepared` → `save-failed` (in memory, write failed) → `queued` (on disk, waits for the server) →
  `acknowledged` (server answered for all its events); `null` if unknown on this device.
- Retention: an id is kept while any of its events is queued or its write is unconfirmed, and otherwise at least
  30 days and as one of the newest 1,000. Only completed ids older than both are removed.
- `at` / `acct`: pass the original time and owner when repeating, so a recovered result keeps its day and its account.
- Limits: the server dedups keys through `ingest_log`. Schema v7 deletes nothing from it, but marks the keys as "safe to
  prune after 30 days" and a retention job (e.g. 180 days) is planned, so the guarantee only covers repeats within the
  retention that will be chosen. A repeat after that, or after restoring a state file older than the operation once its
  events had been merged in a roll-up, can count twice.

## Changelog

- **0.2.4** — per-account achievement unlock on a shared device (Stage IV-A.7). `endRun()` and `unlockAchievement()` check the active account's own achievements, so account B can independently earn an achievement account A already unlocked on this device.
- **0.2.3** — account integrity (Stage IV-A.6H). Connecting a game to an account is no longer an import: the snapshot
  for an account carries only progress attributed to it (its own runs, unassigned results the player added, an
  explicit import). New `importLocalProgress()`, `SyncStatus.importable` / `importedAt`, LinkRequest `intent` /
  `importable`, LinkResponse `importLocal` / `assignUnassigned`, hub feature `link-choices`. State file: new
  `accounts` map; 0.2.2 files load with nothing attributed (no owner guessed, queues kept).
- **0.2.2** — audit fixes (Stage IV-A.5E). Protocol, state file and API unchanged; drop-in for 0.2.1.
  - Keys `<opId>#n` no longer depend on the local state: every stat, score and achievement of the call keeps its
    position even when it adds no event (already unlocked, refused by the manifest). 0.2.1 shifted the following keys,
    so a repeat on a device that already had an achievement could reuse another event's key and lose that event on the
    server. Operations already queued keep the keys they were stored with.
  - Snapshots (full totals sent after the toggle is switched on, after a roll-up dropped scores, after `importTotals`)
    no longer carry results that belong to another account or to none yet: every queued delta is subtracted (0.2.1
    subtracted only the account's own and unassigned ones), and achievements and bests set since the oldest such queued
    result, as well as non-additive stats and leaderboards it touches, are left out. They reach their owner with their
    own events once the player assigns them.
  - Achievements a server reports as unlocked are applied only while that account is still the one signed in.
- **0.2.1** — reliable operations (Stage IV-A.4). Additive; games that do not pass `opId` behave as with 0.2.0.
  - `RunResult.opId` (deterministic keys, stable event order, operation stored in the same write as its events),
    `RunResult.at`, `RunResult.acct`; `accountForNewEvents()`, `getOp()`, `hasOp()`.
  - `endRun()` returns `{ status, saved, queued, duplicate, conflict }` (0.2.0 returned nothing). Write errors of the
    state file are reported (`saved: false`) instead of being swallowed.
  - A batch is not sent if the state file could not be written first (`lastError: "local save failed"`, retried later).
  - State file: new `ops` field, events may carry a local `ops` list (never sent). 0.2.0 files load as is; 0.2.0 ignores
    the new field if a game is rolled back (it then forgets the ids, the keys of queued events stay the same).
- **0.2.0** — sync reliability (ObsiGama 1.2.0 / Stage I). Drop-in replacement for 0.1.x: same API, same state file
  (older files load as is), works with ObsiGama 1.0–1.1 and 1.2.
  - Fix: a snapshot no longer drops queued runs (`session` events). Runs and playtime played offline are never lost.
  - Fix: a snapshot goes *after* events that were sent but not acknowledged, and its sum/count totals exclude what the
    queued deltas add, so a lost request followed by a snapshot cannot double count.
  - Fix: progress made while the game's "Connect" toggle was off is kept as real runs/deltas
    (0.1.x merged it with `max()` and lost it when the account had more progress from another device).
  - Unassigned results: a run made while the toggle is off, while the player is signed out of OBSIGAMA, or while
    another account than the linked one is signed in belongs to no account (`acct: null`). It is never sent by
    itself and never put into the previous account's queue. `getStatus().unassigned` counts these events; they are
    added to an account only by an explicit choice: `client.assignUnassigned()` (the ready-made settings row shows
    "Add to @user"), or by allowing the game in OBSIGAMA's consent dialog, which is told the count
    (`LinkRequest.unassigned`) and names the account. Declining keeps them on the device. Offline play (OBSIGAMA
    off or not installed) keeps binding runs to the linked account as before.
  - The queue never drops runs or deltas. Above 500 events, unsent events are rolled up: runs per client day
    (`sessions`: count, total, longest), deltas per stat with a run count `n`, best score / newest value only.
    Hubs that advertise `batched-events` take roll-ups whole; otherwise they are split into per-run events with
    derived keys (`idem.0`, `idem.1`, …), so old servers apply them exactly once.
  - Events belong to an account (`acct`): a run made for account A is never sent to account B. Linking a game to a
    different account than before passes `importLocal: true`, and the hub asks the player explicitly.
  - Server + account identity (`PlatformStatus.accountKey`, hub 1.2.0+): the same user id on another server is
    another account. Links stored by older hubs are upgraded without asking again.
  - `SubmitRequest.accountKey` (optional): the account a batch belongs to. The SDK rechecks the account after saving
    its state and right before `submit()`; hub 1.2.0 refuses a batch for another account and pins that account's auth
    for the whole batch. Older hubs ignore the field.
  - Crash-safe state file: `obsigama-sync.json.bak` is written first, then the main file; the newest valid one loads.
  - `retry` results no longer make `flush()` loop; `syncNow()` waits for a flush already in progress.

- **0.1.1** — fix: unsent `sum`/`count` deltas collected offline were merged into one event, but the server caps every
  event at the stat's `maxDelta`, so e.g. two offline wins (`maxDelta: 1`) counted as one. Merging now stops at
  `maxDelta` (stats without one: the server default 1,000,000), so nothing is lost and requests stay small. Drop-in
  replacement for 0.1.0, no API or storage changes.
- **0.1.0** — first release.
