# AGENTS.md: rules for agents working on ObsiGama

Read this file, then `docs/DEVELOPMENT_STATUS.md` (where work stopped) and `docs/ROADMAP.md` (what comes next).

## Project in one paragraph

ObsiGama (listed as **GAMA Hub** in the Obsidian community directory) is a Steam-like game hub inside Obsidian.
The hub plugin (`src/`, id `obsigama`, AGPL-3.0) talks to Supabase. Games are separate, offline-first Obsidian plugins
that vendor the MIT-licensed SDK (`packages/sdk/`) and opt in to sync through the hub's in-process API.
Integrated games: HELLVAULT (`vault-shards`) and Mini Old Games (`good-old-games`).

## Hard rules

- Never commit to `main`. One feature branch per stage (`stage-N-…`), small logical commits, a Pull Request at the end.
- Never merge, tag, publish a release or push to `main` without the owner's explicit permission.
- Never touch the production Supabase project (`eravzmmusvdtsqsxplij`) without the owner's explicit approval.
  No destructive SQL (`drop table`, `delete` of user data, `truncate`, column drops or narrowing type changes).
- Never edit an already applied migration. Add a new file in `supabase/migrations/` with a later timestamp and list it
  in `docs/DATABASE_MIGRATIONS.md` and in the README migration order.
- Test every migration on a scratch Postgres: `scripts/test-sql.sh` (see `docs/TESTING.md`). Never claim a test ran
  if it did not.
- Do not change the plugin id `obsigama`, the SDK constant `PLATFORM_PLUGIN_ID`, or the licenses
  (hub AGPL-3.0, SDK and examples MIT).
- Games must keep working offline and without ObsiGama. Released games vendor older SDKs (HELLVAULT: 0.1.0,
  Mini Old Games: 0.1.1); the hub API (`PlatformAPI`, protocol 1) and `ingest_batch` must stay compatible with them.
- No paid services. No secret / service_role key anywhere in the client or the repo.

## Obsidian review rules (the community directory scanner enforces them)

- Network only through `requestUrl` (supabase-js gets a `requestUrl`-based fetch, see `src/net.ts`); no `fetch`.
- No `window.localStorage` for the session (it lives in plugin data, keyed per server). `app.saveLocalStorage` is
  allowed for non-secret, per-device values.
- No `!important` and no inline styles in CSS/TS; use classes and CSS variables.
- `minAppVersion` is 1.8.7. Anything newer must be guarded with `requireApiVersion("x.y.z")`.
- Settings use `getSettingDefinitions()` (1.13+) with the `display()` fallback.
- The README H1 stays `GAMA Hub` (equals the manifest name). The in-app brand stays **ObsiGama** (`src/brand.ts`).
- Releases carry build attestations (`.github/workflows/release.yml`).

## Before you push

```bash
npm ci
npm run build && npm run lint && npm test   # or: npm run check
PGHOST=… PGPORT=… PGUSER=postgres bash scripts/test-sql.sh   # scratch Postgres 15+, never production
```

`main.js` is committed (the directory reads it from releases, but the repo keeps the current build): rebuild it with
`npm run build` in the same commit as source changes that affect the bundle.

## After every stage, update `docs/DEVELOPMENT_STATUS.md` with

what was implemented, files changed, tests actually run and their results, open problems, whether SQL migrations
are needed, what the owner must do, and where the next agent continues.
