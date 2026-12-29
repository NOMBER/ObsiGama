# Security model

## Keys and sessions

- The client ships only the **publishable** key (`sb_publishable_…`, or a legacy `anon` JWT). It reaches only what
  Row Level Security allows. Secret / `service_role` keys are refused (`isSecretKey`, `src/server.ts`), never
  requested, never stored, never used by agents.
- Invalid or incomplete custom server fields never disable the hub: the built-in server is used for browsing and
  settings and the hub say what is wrong (1.2.0). A secret key in the field is reported and ignored.
- **Game progress never silently goes to another project:** while the custom fields are invalid, game sync is paused
  (`syncPaused()`, `src/server.ts`; games see "not configured" and keep their results) until the player confirms the
  built-in server in a dialog. The confirmation is tied to a fingerprint of the fields; editing them pauses sync again.
- The login session is kept in the plugin's `data.json` (`__auth`), **one key per server**
  (`obsigama-auth` for the built-in server, `obsigama-auth:<server id>` for others), so a session is never sent to
  another server. 1.1 sessions are moved to the key of the server that issued them (JWT `iss`).
- Not used yet: Obsidian `SecretStorage` (1.11.4+, would need `requireApiVersion`). It keeps the token out of synced
  files; consider it when `minAppVersion` moves up. `window.localStorage` is never used for the session.
- Answers that arrive after an account or server switch are dropped (`SessionEpoch`, `src/session-epoch.ts`), and
  the request cache never stores an answer started before an invalidation: one account's data never shows up in
  another account's session.
- Game plugins never see the session or any key. They talk to `plugin.api` (in-process), which checks the
  Online / sync switch, sign-in and per-game consent.

## Accounts and consent

- **Sign out** (hub header menu, or settings) is one path, `backend.signOut()`: this device only, the saved session is
  removed from the plugin data file even when the network is down (so a restart does not bring the account back), and
  the sign-in form forgets email, nickname and password. Games' saves and the SDK queue are not touched. Creating an
  account while signed in signs the current account out first; a sign-up that needs email confirmation never looks
  like a sign-in.
- A game syncs only after the player turns on "Connect to ObsiGama" in the game **and** allows it in the hub dialog.
- Consent is stored per server + account (`<accountKey>::<gameId>`). Switching account or server never reuses it.
- SDK 0.2.0 tags every queued event with the account it was made for; events are never sent to another account.
  Progress already synced to account A is offered to account B only after an explicit dialog that says so.
- Results made while signed out or while another account than the linked one is signed in are **unassigned**: never
  put into the previous account's queue and never sent by themselves. Only an explicit "Add to @user" or the hub's
  consent dialog (which names the account and the number of results) assigns them. Declining keeps them on the device.
- **A batch for account A never goes out with B's auth** (owner review t60u). Three layers:
  1. SDK (`packages/sdk/src/client.ts`, `flushOnce()` → `stillSendable()`): after the state is saved and right before
     `submit()`, the SDK checks again that the signed-in account (server + user) is still the batch's account and the
     game is still linked; otherwise the batch stays queued. `SubmitRequest.accountKey` carries the expected account.
  2. Hub (`src/platform-api.ts`, `submit()` → `submitAccountMatches()`): a batch whose `accountKey` is not the account
     signed in now is refused (`signed-out`), before any network call. SDK 0.1.x sends no key: the batch is pinned to
     the account signed in when `submit()` starts.
  3. Backend (`src/backend.ts`, `ingest()`): the Supabase client, user and access token are captured once; every RPC
     of the batch (including the v2 → v1 fallback) sends that token explicitly (`Authorization` header), and no new
     RPC starts after an account, server or client change (`AccountChangedError`). A request already on the wire
     finishes for A; its answer updates A's events only; account-wide stats/badges are applied only if A is still
     signed in. A lost answer is resent later with the same `idem` keys; the server counts it once.

## Network

- All requests go through Obsidian `requestUrl` (`src/net.ts`). With Online / sync off, the guard throws before any
  request; images from the network are not rendered either.
- Images: only `https://<server>/storage/v1/object/public/{avatars,game-icons,badge-icons}/….webp` of the server in
  use, or images bundled in the plugin (`src/image-trust.ts`). Anything else shows a letter placeholder. The database
  enforces the same for new avatar URLs and catalog icons (migration 7).
- Play button: runs only `<plugin_id>:<launch_command>` from the catalog or one of `open`, `play`, `launch`,
  `open-hub`, `open-game`, `start` of that plugin. Never another plugin's command, never "the first command".

## Server side

- RLS on every table. Progress tables are written only by `SECURITY DEFINER` functions with `search_path = ''`.
- New functions revoke `execute` from `public`/`anon` explicitly (Supabase grants it by default).
- `ingest_batch_v2` serialises batches per user (advisory lock), keeps the v1 rate limit, limits a batch to 200 events
  and 256 KB, rejects bad values per event, caps every delta at `maxDelta × runs` and every roll-up's duration at
  24 h per run.
- `play_sessions.duration_ms` is `bigint` (migration 7): large roll-ups keep their full play time.
- Reviews: authors with a "friends only" profile are visible only to themselves and accepted friends unless they turn
  on "Show my game reviews to everyone" (`profiles.reviews_public`, default off for everyone, existing users included).
  Enforced in RLS (`reviews visible` → `can_view_reviews()`) and in both review RPCs, counters included.
- Offline results are reported by the client. Bounds, caps, rate limits and idempotency make cheating harder and
  limited in effect; they cannot prove a result is genuine. Leaderboards should be read with that in mind.

## Reporting

Open a private security advisory on GitHub (Security → Report a vulnerability) or contact the author. Do not post
exploit details in public issues.
