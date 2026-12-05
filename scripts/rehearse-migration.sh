#!/usr/bin/env bash
# End-to-end rehearsal of the migration 7 procedure (docs/DATABASE_MIGRATIONS.md) on an ISOLATED scratch database
# that mimics production: migrations 1-6 with production-like data, then
#   preflight -> backup (pg_dump) -> apply -> verify -> re-apply (idempotent) -> rollback -> ingest still works
#   -> re-apply -> verify -> restore the backup into a NEW database and compare row counts.
# Fails on the first problem. Needs Postgres 15+ and pg_dump/pg_restore of the same major version (PGHOST/PGPORT/PGUSER).
# Never point this at production: it drops and recreates the ${DB}_rehearsal* databases.
set -euo pipefail
cd "$(dirname "$0")/.."
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning" LC_ALL=C
DB=${TEST_DB:-s_platform_test}_rehearsal
RESTORED=${DB}_restored
P=supabase/procedures/stage1
M7=supabase/migrations/20261201100000_stage1_reliability_security.sql
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
psqlq() { psql -X -v ON_ERROR_STOP=1 -q "$@"; }
counts() { psqlq -At -F ' ' -d "$1" -f "$P/row_counts.sql" | grep -v '^$' | sort > "$2"; }
playtime() { psqlq -At -d "$1" -c "select coalesce(sum(duration_ms), 0)::text || ' ' || (select coalesce(sum(playtime_ms), 0) from public.user_library) from public.play_sessions"; }
must_not_fail() { # $1 = result file of a check query: column 2 is the status
  if grep -E '\|(BLOCKER|FAIL)\|' "$1"; then echo "!! check failed (see above)"; exit 1; fi
}

echo "== 0. isolated database ($DB) with the 1.1.0 schema (migrations 1-6) and production-like data"
psqlq -d postgres -c "drop database if exists $DB" -c "drop database if exists $RESTORED" -c "create database $DB"
psqlq -d "$DB" -f supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do [[ "$f" < "$M7" ]] && psqlq -d "$DB" -f "$f" >/dev/null; done
psqlq -d "$DB" -f "$P/rehearsal_seed.sql"
psqlq -At -d "$DB" -c "select count(*) || ' players, ' || (select count(*) from public.play_sessions) || ' sessions, ' || (select count(*) from public.reviews) || ' reviews' from public.profiles"

echo "== 1. preflight (read-only)"
psqlq -At -F '|' -d "$DB" -f "$P/01_preflight.sql" | tee "$OUT/preflight.txt" | sed 's/^/   /'
sed 's/$/|/' "$OUT/preflight.txt" > "$OUT/preflight.chk"; must_not_fail "$OUT/preflight.chk"
counts "$DB" "$OUT/before.txt"
PT_BEFORE=$(playtime "$DB")

echo "== 2. backup (pg_dump -Fc)"
pg_dump -Fc --no-owner -d "$DB" -f "$OUT/before-m7.dump"
echo "   $(du -h "$OUT/before-m7.dump" | cut -f1) dump"

echo "== 3. apply migration 7"
psqlq -d "$DB" -f "$M7" >/dev/null

echo "== 4. verify"
psqlq -At -F '|' -d "$DB" -f "$P/03_verify.sql" | tee "$OUT/verify.txt" | sed 's/^/   /'
sed 's/$/|/' "$OUT/verify.txt" > "$OUT/verify.chk"; must_not_fail "$OUT/verify.chk"
counts "$DB" "$OUT/after.txt"
# no table may lose rows
join "$OUT/before.txt" "$OUT/after.txt" | awk '$3 < $2 { print "!! rows lost in " $1 ": " $2 " -> " $3; bad = 1 } END { exit bad }'
echo "   row counts: nothing lost ($(wc -l < "$OUT/after.txt") tables)"
test "$(playtime "$DB")" = "$PT_BEFORE" || { echo "!! play time changed: $PT_BEFORE -> $(playtime "$DB")"; exit 1; }
echo "   play time unchanged (sessions, library): $PT_BEFORE"

echo "== 5. apply again (must be a no-op)"
psqlq -d "$DB" -f "$M7" >/dev/null
counts "$DB" "$OUT/again.txt"; diff "$OUT/after.txt" "$OUT/again.txt"

echo "== 6. rollback"
psqlq -d "$DB" -f "$P/04_rollback.sql"
counts "$DB" "$OUT/rolledback.txt"; diff "$OUT/after.txt" "$OUT/rolledback.txt"
test "$(psqlq -At -d "$DB" -c "select to_regprocedure('public.ingest_batch_v2(text, integer, jsonb, jsonb)') is null")" = t
psqlq -At -d "$DB" -c "select set_config('request.jwt.claim.sub', (select id::text from public.profiles where username = 'player7'), false)" \
  -c "select public.ingest_batch('hellvault', 1, '[{\"idem\":\"after-rollback\",\"at\":1700000000000,\"type\":\"session\",\"payload\":{\"durationMs\":1000}}]'::jsonb) -> 'results' -> 0 ->> 'status'" \
  | tail -1 | grep -qx accepted
echo "   data unchanged, ingest_batch (1.1 path) accepts runs"

echo "== 7. re-apply after the rollback, verify again"
psqlq -d "$DB" -f "$M7" >/dev/null
psqlq -At -F '|' -d "$DB" -f "$P/03_verify.sql" | sed 's/$/|/' > "$OUT/verify2.chk"; must_not_fail "$OUT/verify2.chk"
echo "   ok"

echo "== 8. restore the backup into a NEW database ($RESTORED) and compare with the pre-migration counts"
psqlq -d postgres -c "create database $RESTORED"
pg_restore --no-owner --exit-on-error -d "$RESTORED" "$OUT/before-m7.dump"
counts "$RESTORED" "$OUT/restored.txt"; diff "$OUT/before.txt" "$OUT/restored.txt"
test "$(psqlq -At -d "$RESTORED" -c "select to_regprocedure('public.server_info()') is null")" = t
echo "   restored copy = pre-migration state"
psqlq -d postgres -c "drop database $RESTORED"

echo "REHEARSAL PASSED"
