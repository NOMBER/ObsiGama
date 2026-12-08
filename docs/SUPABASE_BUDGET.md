# Supabase budget

Plan limits checked on supabase.com/pricing (Dec 2026). **Free:** 500 MB database, 1 GB file storage, 5 GB egress
+ 5 GB cached egress per month, 50,000 monthly active users, unlimited API requests, pauses after 7 days without
requests, **no automatic backups**. **Pro ($25/month):** 8 GB disk, 100 GB storage, 250 GB egress, 100,000 MAU,
7 daily backups; spend cap on by default. No paid service is added without the owner's approval.

## What one player costs (estimates, to be measured)

| Item | Estimate | Basis |
|---|---|---|
| Rows per finished run | ~5 events → 5 `ingest_log` rows, 1 `play_sessions`, ≤ 3 `user_stats` updates, ≤ 1 `scores` | SDK event mix of the two games |
| Bytes per `ingest_log` row incl. index | ~200 B | uuid + text key + timestamps + btree |
| Database growth per active player | ~10 runs/day × 5 × 200 B ≈ 10 KB/day ≈ 300 KB/month | |
| Avatar | 10–50 KB WebP, once | bucket limit 50 KB |
| Egress per active day | ~100–200 KB (catalog 5 KB, profile/library 10–20 KB, notifications, ingest responses) | 1.2.0 cache: catalog 10 min, other reads 60 s, bell only when visible |

Stage I lowered requests: one notification request instead of two, no full-profile load for the catalog, polling only
when the hub is visible and focused, per-key request dedupe, paged reviews/friends, offline roll-ups so a long offline
period is sent in a few batches instead of thousands of events.

## Scenarios (30 % of players active on a given day; egress = players × 0.3 × 30 days × 100–200 KB)

| Players | DB growth / month | DB after 12 months (no retention) | Egress / month | Storage | Plan |
|---|---|---|---|---|---|
| 100 | ~9 MB | ~110 MB | ~0.1–0.2 GB | ~5 MB | Free, comfortable |
| 1,000 | ~90 MB | ~1.1 GB → **over 500 MB after ~5 months** | ~1–2 GB | ~50 MB | Free only with `ingest_log`/`scores` retention |
| 10,000 | ~900 MB | ~11 GB | ~9–18 GB | ~500 MB | **Pro** required (database size and egress) |

## Levers before paying

1. Retention for `ingest_log` (idempotency keys): keep e.g. 180 days, longer than any realistic offline period, so a
   late resend is still recognised. Needs a migration + `pg_cron` job; **not enabled without approval**.
2. `scores`: keep only each player's best per leaderboard and period after N days.
3. Avatars and game icons are WebP with `cacheControl` one year, served from the CDN (cached egress).
4. Measure: Dashboard → *Reports* (API requests, egress) and `select pg_total_relation_size('public.ingest_log');`.
