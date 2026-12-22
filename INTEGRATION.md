# Connecting a game plugin to ObsiGama

Your game stays a normal, fully offline Obsidian plugin. The SDK adds:

- **local progress** kept by the SDK itself (stats, best scores, achievements) in `obsigama-sync.json` next to your
  `data.json`; works with or without ObsiGama installed, never throws;
- an opt-in **"Connect to ObsiGama"** toggle for your settings tab (off by default) with a live sync status line;
- after **every finished run**, one small request with that run's results (only when connected);
- an offline **queue** with idempotency keys, backfill of everything earned before connecting, and retries.

Accounts exist only in ObsiGama. Your game never sees a password, token or Supabase key.

## 1. Add the SDK

The SDK is plain TypeScript with zero dependencies (`packages/sdk/src`, about 22 KB minified). Either copy that folder
into your plugin (e.g. `src/s-sdk/`) or add the package from git, and let esbuild bundle it.

## 2. Describe your game: `obsigama-manifest.json`

```json
{
  "gameId": "my-game",            // [a-z0-9-]{3,40}, unique on ObsiGama, never change it
  "pluginId": "my-game",          // your Obsidian plugin id
  "name": "My Game",
  "manifestVersion": 1,           // bump when you add things; old versions keep working
  "stats": [
    { "id": "runs",        "agg": "count" },
    { "id": "kills",       "agg": "sum",    "maxDelta": 2000 },
    { "id": "best_wave",   "agg": "max",    "max": 500 },
    { "id": "fastest_ms",  "agg": "min" },
    { "id": "last_weapon", "agg": "latest", "type": "string" }
  ],
  "leaderboards": [
    { "id": "score", "sort": "desc", "min": 0, "max": 5000000 },
    { "id": "time",  "sort": "asc",  "min": 1000 }
  ],
  "achievements": [
    { "id": "first_blood", "name": "First blood", "rule": { "stat": "kills", "gte": 1 } },
    { "id": "no_damage",   "name": "Untouchable", "rule": { "claim": true } }
  ]
}
```

**Stats (`agg`) — also the conflict rules:**

| agg | the game reports | merge on device and server |
|---|---|---|
| `sum` | a delta (e.g. kills this run) | added; one report capped by `maxDelta`; never decreases |
| `count` | usually `1` | same as sum |
| `max` / `min` | a value | the best one is kept; `max` caps it |
| `latest` | a value (number or string) | the newest by time wins |

Backfill (first connect, or switching the toggle off and on) sends **totals**: the server keeps the larger value for
sum/count, so nothing is counted twice. Achievements are a **union**: once unlocked, always unlocked (earliest date).

**Achievements:** prefer `{"stat": x, "gte": n}` — the **server** unlocks them from its own copy of your stats, so
a modified client can't just claim them. `{"claim": true}` is for moments stats can't express; the server accepts
claims with rate limits and marks them as claimed.

**Leaderboards:** `min`/`max` are hard bounds; scores outside are rejected. Choose them realistically.

The server validates against **its registered copy** of the manifest, not what the client sends.

When the game is listed in the catalog, the server can also store an optional `launch_command` (the Obsidian command
id that opens the game, with or without the `pluginId:` prefix, e.g. `open-hub` or `my-game:open`). The ObsiGama
library uses it for the **Play** button. If it is missing, ObsiGama tries a command of your plugin whose id contains
`open`, `play` or `launch`, then your first command, and finally your plugin settings.

## 3. Wire it in (three places)

```ts
import { Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import { SClient, addConnectSetting } from "./s-sdk";
import manifest from "./obsigama-manifest.json";

export default class MyGame extends Plugin {
  s!: SClient;

  async onload() {
    // ...load your own data first...
    this.s = await SClient.create({ plugin: this, manifest });          // never throws
    this.s.importTotals({ stats: { kills: this.data.kills }, best: { score: this.data.best } }); // optional, idempotent
    this.s.on("badge", (b) => new Notice(`ObsiGama badge: ${b.name}`));        // optional toasts
    this.s.on("achievement", (a) => { /* a.source: "local" | "server" */ });
    this.addSettingTab(new MySettings(this));
  }

  // when a match/run ends:
  onRunEnd(r: { score: number; kills: number; ms: number; noDamage: boolean }) {
    void this.s.endRun({
      durationMs: r.ms,
      stats: { runs: 1, kills: r.kills },
      scores: { score: r.score },
      achievements: r.noDamage ? ["no_damage"] : [],
    });
  }
}

class MySettings extends PluginSettingTab {
  private dispose: (() => void) | null = null;
  constructor(private p: MyGame) { super(p.app, p); }
  display() {
    this.containerEl.empty();
    // ...your settings...
    this.dispose = addConnectSetting(this.containerEl, this.p.s, Setting, { lang: "en" }); // or "ru"
  }
  hide() { this.dispose?.(); }
}
```

`endRun()` updates local progress, evaluates local achievements, and if **Connect to ObsiGama** is on, sends this run in one
request right away. If ObsiGama is missing, switched offline, signed out, or the network fails, the run stays queued and
goes out with the next run or as soon as ObsiGama reports it is back (no polling). Failed requests also retry with backoff
(30 s → 30 min).

Other calls: `reportStat(id, value)`, `submitScore(lb, value)`, `unlockAchievement(id)` (go out with the next sync),
`syncNow()`, `assignUnassigned()` (see "Accounts" below), `getStatus()` / `on("status")` / `statusText(status, lang)`, `getStats()`, `getBest(lb)`,
`getAchievements()`, `getServerStats()` (account-wide values from the last sync), `openPlatform()`.

## 4. What the player sees

1. Plays offline as always. Nothing is sent.
2. Turns on **Connect to ObsiGama** in your settings. If ObsiGama isn't installed: the status line says so, progress stays local.
3. With ObsiGama installed and signed in, ObsiGama asks once: *"Connect My Game to ObsiGama?"* → **Allow**.
4. The SDK sends one snapshot with everything earned so far (backfill), then one request per finished run.
5. The game shows up in their ObsiGama library and public profile; ObsiGama badges may pop up as toasts.

Status values: `off`, `no-platform`, `platform-disabled` (ObsiGama switched offline), `not-configured`, `signed-out`,
`needs-link`, `link-denied`, `syncing`, `pending`, `synced`, `error`.

## 5. Submit the game to ObsiGama

You don't run any SQL and never get server keys. Open an issue with the
[Add a game / Добавить игру](https://github.com/NOMBER/ObsiGama/issues/new?template=add-game.yml) template: game name,
plugin id, public repo, short description, the full `obsigama-manifest.json` and a square icon. The maintainer
validates the manifest, reviews the code, play-tests the game by hand and then registers it on the server. Every game is
reviewed manually and can be rejected or delisted; the rules are in the README
([Add your game](README.md#add-your-game--как-добавить-свою-игру-в-obsigama)).

Until your game is approved, the sync status says "This game is not registered on ObsiGama yet" and the SDK keeps
everything in its local queue; nothing is lost, it syncs after approval.

To change the manifest later, bump `manifestVersion` (additive changes only: removed stats/boards are marked retired,
never deleted) and submit it again.

## How it works inside

- Discovery: `app.plugins.getPlugin("obsigama")?.api` (undocumented Obsidian API, guarded) plus the workspace
  events `obsigama:ready` / `obsigama:unload`, so load order doesn't matter.
- The SDK hands batches to ObsiGama (`api.submit`). ObsiGama checks its master switch, the session and the player's consent for
  this game, then calls `ingest_batch_v2` (servers with migration 7) or `ingest_batch` (older servers) with the player's JWT.
- `ingest_batch` (SECURITY DEFINER): dedups by `(user, idem)`, rate-limits (1,000 events / 10 min), clamps
  stats per the registered manifest, rejects out-of-bounds scores, records runs, unlocks stat-rule achievements,
  bumps counters, awards badges, writes activity, and returns per-event results + new unlocks + new badges + the
  account's stats for this game.
- Trust model: anything in a plugin can be read and modified, so the server never trusts the client for rules it
  can check itself. For single-player offline games this is plausibility checking, not real anti-cheat.

## SDK 0.2.0 (ObsiGama 1.2.0): what changed for games

Protocol 1 is unchanged; everything is additive, so games on SDK 0.1.x keep working with hub 1.2.0, and games on
SDK 0.2.0 work with hub 1.1.0.

- **No lost runs:** sessions and deltas are never dropped by a snapshot or by a full queue. A snapshot sends
  `local total − deltas still waiting`, so nothing is counted twice even if a request was lost.
- **Long offline:** above 500 queued events, runs are rolled up per day (`sessions`) and deltas per stat (`n` = number
  of runs). The hub sends roll-ups whole when it advertises `features: ["batched-events"]`; otherwise the SDK splits them
  into per-run events (`<idem>.0`, `<idem>.1`, …) that every server counts exactly. The queue never exceeds 2,000.
- **Accounts:** every event is tagged with the account it was made for (`PlatformStatus.accountKey` = server + user).
  It is never sent to another account. SDK 0.2.0 also sends `SubmitRequest.accountKey` (the account the batch
  belongs to, optional): hub 1.2.0 refuses the batch if another account is signed in and pins the auth of that
  account for every request of the batch; older hubs ignore the field (the SDK still rechecks the account right
  before sending). Progress synced to one account is offered to another only through
  `requestLink({ importLocal: true })`, which shows an explicit dialog.
- **Unassigned results (SDK 0.2.0):** a run finished while the player is signed out of ObsiGama, or while another
  account than the linked one is signed in, belongs to no account. It is never put into the previous account's queue
  and never sent by itself; `getStatus().unassigned` counts these events. The player adds them explicitly: the
  ready-made settings row shows "Add to @user" (`assignUnassigned()`), or the consent dialog (told the count via
  `LinkRequest.unassigned`) names the account. Offline play (ObsiGama off or not installed) keeps the linked account.
- **Crash-safe state:** `obsigama-sync.json` is written with a `.bak` copy first; a broken file is recovered from the other.
- **Upgrading a game:** copy `packages/sdk/src` over your vendored copy (e.g. `src/obsigama/sdk/`). No code change is
  needed in the game. Bump your game's version as usual. HELLVAULT (0.1.0) and Mini Old Games (0.1.1) can upgrade
  when convenient; the step-by-step plan is `docs/GAME_SDK_UPGRADE_PLAN.md`. Checked on 1 Dec 2026 by dropping SDK 0.2.0 into copies of both repos: both build; their own tests
  pass after two test-only edits:
  - tests that assert the SDK writes only `obsigama-sync.json` must also allow `obsigama-sync.json.bak`;
  - tests that read a snapshot's `sum` totals right after offline runs must add the deltas sent in the same request
    (the snapshot now carries `local total − pending deltas`; the server total is the same).
  In plain Node tests (no `window`) the SDK saves right away and skips retry timers instead of failing; inject
  `setTimer`/`clearTimer` to test retries.

## SDK 0.2.1: reliable operations (draft, Stage IV-A.4)

Additive on top of 0.2.0; protocol 1, hubs and servers (v7) are unchanged. A game that ends a run and may have to
repeat that call after a crash passes `opId` (plus the original `at` and `acct`) to `endRun()`: the events get keys
derived from the id, the id is stored in the same write as the events, the call reports whether the write was
confirmed (`saved`), and a repeat never adds a second set of events (details: `packages/sdk/README.md`).
Games must store the full result in their own journal before calling `endRun()` and repeat exactly that result;
they must not recompute it from the current game state or the current account. HELLVAULT does this (`obsigama-runs.json`).
Server-side dedup stays `ingest_log` (v7 deletes no keys, but the schema allows pruning after 30 days and a retention
job is planned); a long-term design is in
HELLVAULT `docs/OBSIGAMA_RUN_ACCOUNTING_PROPOSAL.md`.

## SDK 0.2.2: audit fixes (draft, Stage IV-A.5)

Drop-in for 0.2.1 (same protocol, state file and API): positional `<opId>#n` keys, snapshots that never include results
queued for another account or for none, server unlocks applied only for the account still signed in. See the changelog
in `packages/sdk/README.md`.

## SDK 0.2.3: connecting is not importing (draft, Stage IV-A.6)

0.2.2 queued, after every consent, a snapshot of the device-wide totals for the account that was just allowed. On a
shared device this put account A's runs, stats, best scores and achievements into account B (reproduced on Postgres v7
with Mini Old Games and HELLVAULT). 0.2.3 keeps per-account progress (`accounts` in the state file) built only from
results queued for that account, unassigned results the player added to it and an explicit import, and the snapshot
carries only that.

- **Connect without import** is the default. `importTotals()` (called by games on start) only fills local totals.
- **Import local progress** is a separate explicit action: `client.importLocalProgress()` (a button in
  `addConnectSetting`) opens the hub's dialog that names the account and the counts; nothing is imported on "Not now",
  with an older hub (no `link-choices`) or when the account changed while the dialog was open.
- **Add unassigned results** stays separate (`assignUnassigned()` or a toggle in the consent dialog, ticked only on the
  device's first connection or for "Add to @user").
- Migration from 0.2.2: nothing is attributed and no owner is guessed; queues are kept and delivered to the account
  they were made for; local totals stay and can be imported explicitly.
- Contract change: a test or a game that expected the consent to back-fill device totals must now import explicitly.
- Old games on SDK ≤ 0.2.2 with the new hub still send device totals after a consent (the SDK does that, not the
  hub); updating the game's SDK is the fix.

## The two existing games

- `examples/mini-old-games/` — [Mini Old Games](https://github.com/NOMBER/Mini-Old-Games) (plugin id `good-old-games`,
  12 games): manifest generated from the real game list and its 67 achievement ids, `importTotals` from its
  `stats.games`, `onSession` hook for `recordSession()`, settings toggle.
- `examples/hellvault/` — [HELLVAULT](https://github.com/NOMBER/HELLVAULT) (plugin id `vault-shards`, Doom-like shooter
  with story, linear path and endless arena): manifest from its real `progress.stats` counters and 21 achievements
  (all server-evaluated stat rules), per-run deltas, arena wave / arena kills / fastest story boards.
