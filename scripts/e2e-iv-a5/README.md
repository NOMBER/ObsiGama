# Stage IV-A.5F end-to-end acceptance (headless + isolated Postgres)

Runs the 18 acceptance scenarios across ObsiGama (server schema v7 = `supabase/migrations`, applied to a scratch
database on a **local** Postgres with synthetic users), HELLVAULT and Mini Old Games (their real OBSIGAMA glue and
vendored SDK, bundled with an `obsidian` stub). Never touches Supabase or real accounts. Not a real-Obsidian test.

```
# a local cluster (example): initdb -D /tmp/pg && pg_ctl -D /tmp/pg -o "-p 55432 -k /tmp" start
HV_ROOT=../HELLVAULT MOG_ROOT=../Mini-Old-Games node scripts/e2e-iv-a5/e2e.mjs --json e2e.json
```

`PGHOST` / `PGPORT` select the cluster (default `/tmp`, `55432`, user `postgres`). The database `og_e2e` is dropped and
recreated for each scenario. Scenarios marked `[headless]` run without the server (Kill Log, game suites).
