# Where the ObsiGama session is stored

- The Supabase session (access token, refresh token, expiry, user) is kept by supabase-js through a small storage
  adapter (`src/backend.ts` → `PluginDataFile.getAuth/setAuth/removeAuth`) in the plugin's own data file:
  `<vault>/.obsidian/plugins/obsigama/data.json`, under the key `__auth`, one entry per server
  (`obsigama-auth`, or `obsigama-auth:<server id>` for other servers). Writes are serialized with the settings so
  neither overwrites the other.
- The file is plain JSON, not encrypted — the same as every Obsidian plugin's data. Anyone who can read the vault's
  `.obsidian` folder (a synced vault, a backup, a shared copy) can use the session until it expires or is revoked.
- Games never see it: they talk to ObsiGama through the in-process API; the SDK stores only results and an account key.
- Sign-out removes the entry; switching servers keeps sessions apart. Passwords are never stored.
- Advice for players: do not share or publish the `.obsidian/plugins/obsigama` folder; exclude it from public vault
  syncs; sign out (or change the password, which revokes refresh tokens) if a copy leaked.
- Possible later hardening (not done): Obsidian's `SecretStorage`/OS keychain when it is available to plugins on all
  platforms; shorter refresh-token lifetime on the server.
