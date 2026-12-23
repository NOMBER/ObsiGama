# SDK & security audit — Stage IV-A.5E

Scope: SDK 0.2.1 → 0.2.2 (`packages/sdk`), the hub's ingest route, server schema v7 (`supabase/migrations`, unchanged),
HELLVAULT and Mini Old Games OBSIGAMA glue. Method: code reading, tests that fail before a fix, `supabase/tests/security_audit.sql`
(30 checks on an isolated Postgres with synthetic users), `npm audit`. Production Supabase was not touched.

## Confirmed vulnerabilities

None found. No secret in code or history found by the review; GitGuardian green on all PRs.

## Logic bugs (all fixed, each with a test that failed before)

| # | Where | Bug | Fix |
|---|---|---|---|
| E1 | SDK snapshot | A consented full-progress snapshot included achievements, bests and deltas of runs that belong to another account or to none yet (0.2.1 counted another account's queued run for both). | 0.2.2: `foreignExclusions` + `pendingDeltas(allAccounts)`; snapshot leaves them out. |
| E2 | SDK op keys | Event keys of a repeated `endRun(opId)` shifted when an achievement was already unlocked → a resend could count twice. | Positional `<opId>#n` keys. |
| E3 | SDK unlocks | Achievements returned by the server were applied after the account had switched. | Applied only while the same account is signed in. |
| C1 | HELLVAULT | A failed run-journal write let the result be recomputed later (different payload). | Frozen payload, journal retried, run not completed until written. |
| C2 | HELLVAULT | Device-wide max stats / flags leaked to whichever account played next. | Per-context baseline. |
| D3 | Mini Old Games | After a failed SDK write + restart the session row was lost (totals healed only by the snapshot); a failed `data.json` write was silent. | Session journal with stable op ids; notice + automatic retry. |

## Potential risks (no fix in this stage)

- `achievements` table is public, including definitions of hidden achievements (descriptions). The UI hides them on
  other players' profiles, the data stays readable. Proposal in `ACHIEVEMENTS_API_DESIGN.md`.
- `can_view` / `can_view_reviews` are callable by clients (return booleans about privacy relations).
- Trigger functions `on_badge_notify` / `on_friendship_notify` keep EXECUTE grants (cannot be called directly as triggers).
- Default TRIGGER/REFERENCES table grants for `anon`/`authenticated` exist (no effect without ownership; cleanup candidate).
- Dev-only dependencies: `cross-spawn` (critical), `minimatch`, `esbuild` (moderate). Production dependencies: 0.
- The Supabase session token is stored in the plugin's `data.json` (supabase-js storage), like any Obsidian plugin data.

## Architectural limitations

- Snapshot totals use `greatest()` capped only by each stat's `max_value`: a modified client can raise its own totals.
  Server rules cannot verify local play.
- Claim achievements (`{"claim": true}`, all 67 of Mini Old Games) are trusted from the client.
- Offline-first: results are only as reliable as the vault's disk; both games now journal before sending.

## Verified (no issue)

RLS on every table; internal `_apply_*`, `apply_manifest`, `award_badges` revoked from clients; `ingest_batch_v2` uses
`auth.uid()`; external URLs `https://` only; `repo_url` checked by a DB regex; plugin id `obsigama` unchanged.

## Stage IV-A.6 follow-up

- **Account integrity (P0, fixed):** SDK 0.2.2 sent the device-wide totals to every newly allowed account (A's
  runs, stats, bests and achievements appeared in B on a shared device; reproduced on Postgres v7 with both games).
  SDK 0.2.3 keeps per-account progress; import is a separate explicit choice. See `INTEGRATION.md`.
- **Grants (draft only):** `supabase/drafts/20261223100000_grants_hardening.sql` + rollback + `supabase/tests/grants_hardening_draft.sql`
  (run by `scripts/test-sql.sh` on scratch databases). Not in `supabase/migrations`, not applied to production.
- **Dev dependencies:** cross-spawn 7.1.2, minimatch 11.0.22 (lockfile only). Left: minimatch 9.0.9 inside
  eslint-plugin-n and jsdom/parse5 (test only) — their fixes are major upgrades of lint/test tooling.
- **Token storage:** `docs/TOKEN_STORAGE.md`.
- **HELLVAULT export:** CSV formula neutralisation, no overwrite, folder checks (HELLVAULT CHANGELOG).
