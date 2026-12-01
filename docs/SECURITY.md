# Security model

## Keys and sessions

- The client ships only the **publishable** key (`sb_publishable_…`, or a legacy `anon` JWT). It reaches only what
  Row Level Security allows. Secret / `service_role` keys are refused (`isSecretKey`, `src/server.ts`), never
  requested, never stored, never used by agents.
- Invalid or incomplete custom server fields never disable the hub: the built-in server is used and settings and the
  hub say what is wrong (1.2.0). A secret key in the field is reported and ignored.
- The login session is kept in the plugin's `data.json` (`__auth`), **one key per server**
  (`obsigama-auth` for the built-in server, `obsigama-auth:<server id>` for others), so a session is never sent to
  another server. 1.1 sessions are moved to the key of the server that issued them (JWT `iss`).
- Not used yet: Obsidian `SecretStorage` (1.11.4+, would need `requireApiVersion`). It keeps the token out of synced
  files; consider it when `minAppVersion` moves up. `window.localStorage` is never used for the session.
- Game plugins never see the session or any key. They talk to `plugin.api` (in-process), which checks the
  Online / sync switch, sign-in and per-game consent.

## Accounts and consent

- A game syncs only after the player turns on "Connect to ObsiGama" in the game **and** allows it in the hub dialog.
- Consent is stored per server + account (`<accountKey>::<gameId>`). Switching account or server never reuses it.
- SDK 0.2.0 tags every queued event with the account it was made for; events are never sent to another account.
  Progress already synced to account A is offered to account B only after an explicit dialog that says so.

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
- Offline results are reported by the client. Bounds, caps, rate limits and idempotency make cheating harder and
  limited in effect; they cannot prove a result is genuine. Leaderboards should be read with that in mind.

## Reporting

Open a private security advisory on GitHub (Security → Report a vulnerability) or contact the author. Do not post
exploit details in public issues.
