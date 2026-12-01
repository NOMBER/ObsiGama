# Testing

## Everything at once

```bash
npm ci
npm run check                      # build (typecheck hub + SDK + examples, esbuild) + lint + unit tests
PGHOST=/tmp PGPORT=55432 PGUSER=postgres bash scripts/test-sql.sh   # SQL, needs a scratch Postgres 15+
```

Never point `scripts/test-sql.sh` at production: it drops and recreates the databases `s_platform_test` and
`s_platform_test_upgrade` on the server you give it.

## Scratch Postgres (no Docker needed)

```bash
sudo apt-get install -y postgresql            # binaries only; we start our own cluster
PGBIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
$PGBIN/initdb -D /tmp/pgdata -U postgres --auth=trust
$PGBIN/pg_ctl -D /tmp/pgdata -o "-p 55432 -k /tmp -c listen_addresses=''" -l /tmp/pg.log start
# … run the tests …
$PGBIN/pg_ctl -D /tmp/pgdata stop
```

`supabase/tests/stub_supabase.sql` creates what Supabase normally provides (roles `anon`, `authenticated`,
`service_role`, `auth.uid()`, `auth.users`, `storage.*`), so the migrations run unchanged.

## SQL suites

| File | Runs on | Checks |
|---|---|---|
| `supabase/tests/smoke.sql` | migrations 1–7 (fresh) | sign-up trigger, RLS, ingest_batch rules, badges, friends, notifications, reviews (73 checks) |
| `supabase/tests/stage1.sql` | fresh, and upgrade path 1–6 + data → 7 | ingest_batch_v2 (roll-ups, `n`, idempotency, validation, size), v1 still works with split parts, paging RPCs, grants, avatar/icon/launch checks, re-run of 7 (37 checks) |
| `supabase/tests/stage1_rollback.sql` | upgrade path | documented rollback keeps v1 working; 7 can be re-applied |

## Unit tests (`npm test`, vitest)

| Area | Files |
|---|---|
| SDK queue, state, client | `packages/sdk/test/queue.test.ts`, `state.test.ts`, `client.test.ts` |
| Stage I sync guarantees (repros of the 0.1.1 bugs, lost responses, 5,000-run offline, account isolation, crash safety) | `packages/sdk/test/stage1-sync.test.ts` |
| Hub + real SDK against new / old / rolled-back servers | `test/hub-sdk-compat.test.ts` |
| Server fallback, per-server ids, session ownership | `test/server.test.ts` |
| ingest v2 → v1 fallback | `test/ingest-route.test.ts` |
| Links per server + account, 1.1 migration | `test/links.test.ts` |
| Launch command safety | `test/plugin-host.test.ts` |
| Trusted images | `test/image-trust.test.ts` |
| Request cache (TTL, LRU, dedupe, scope) | `test/request-cache.test.ts` |
| Offline library model and cache file | `test/offline.test.ts` |
| Network guard while offline | `test/net-guard.test.ts` |

## Manual test in Obsidian (owner, before a release)

Use a **test vault**, not your main one.

1. Copy `main.js`, `manifest.json`, `styles.css` from the PR build (or `npm run build`) into
   `<test vault>/.obsidian/plugins/obsigama/`; install HELLVAULT and Mini Old Games from the community directory.
2. Sign in, open the catalog, library, friends, a profile, a game page with reviews ("Show more").
3. In a game, turn on "Connect to ObsiGama", allow it, finish a run; check runs and stats in the hub library.
4. Turn Online / sync off: the hub shows "On this device" with installed games and local progress; Play works.
   Play a few runs, turn it back on, check the runs arrive once.
5. Settings → custom server: paste only a URL (no key) → Apply: a notice explains the problem and the hub keeps working
   on the official server. Clear both fields → Apply.
6. Sign out: the hub returns to the signed-out catalog.
