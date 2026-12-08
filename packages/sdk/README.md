# @obsigama/sdk

Zero-dependency SDK for Obsidian game plugins: offline-first local stats / best scores / achievements, and optional
sync of every finished run to the player's **OBSIGAMA** account. See [INTEGRATION.md](../../INTEGRATION.md).

```ts
const s = await SClient.create({ plugin: this, manifest });
await s.endRun({ durationMs, stats: { runs: 1, kills }, scores: { score }, achievements: ["no_damage"] });
addConnectSetting(containerEl, s, Setting, { lang: "en" });
```

## Changelog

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
