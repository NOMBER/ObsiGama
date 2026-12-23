#!/usr/bin/env bash
# Applies the migrations to scratch databases with a Supabase stub and runs the SQL tests:
#   1. fresh install: every migration, then supabase/tests/smoke.sql and supabase/tests/stage1.sql
#   2. upgrade path (like production): migrations 1-6, smoke data, then migration 7 on top, then stage1.sql
# Needs a running Postgres 15+; set PGHOST/PGPORT/PGUSER (superuser) as usual.
# Never point this at production: it drops and recreates $TEST_DB and $TEST_DB_upgrade.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-s_platform_test}
STAGE1=supabase/migrations/20261201100000_stage1_reliability_security.sql
run() { psql -v ON_ERROR_STOP=1 -q -d "$1" -f "$2"; }

echo "== fresh install ($DB)"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
run "$DB" supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do run "$DB" "$f" >/dev/null; done
run "$DB" supabase/tests/smoke.sql
run "$DB" supabase/tests/stage1.sql
run "$DB" supabase/tests/security_audit.sql

echo "== upgrade path (${DB}_upgrade): 1.1.0 schema with data, then migration 7"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists ${DB}_upgrade" -c "create database ${DB}_upgrade"
run "${DB}_upgrade" supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do
  [[ "$f" < "$STAGE1" ]] && run "${DB}_upgrade" "$f" >/dev/null
done
run "${DB}_upgrade" supabase/tests/smoke.sql >/dev/null 2>&1 || { echo "smoke.sql failed on the 1.1.0 schema"; exit 1; }
for f in supabase/migrations/*.sql; do
  [[ "$f" < "$STAGE1" ]] || run "${DB}_upgrade" "$f" >/dev/null
done
run "${DB}_upgrade" supabase/tests/stage1.sql

echo "== DRAFT migration v8 (levels) on the fresh install ($DB): not applied anywhere else"
run "$DB" supabase/drafts/20261208100000_v8_levels.sql >/dev/null
run "$DB" supabase/tests/v8_levels.sql
run "$DB" supabase/drafts/20261208100000_v8_levels_rollback.sql >/dev/null
psql -v ON_ERROR_STOP=1 -q -At -d "$DB" -c "select server_info() ->> 'schema'" | grep -qx 7 || { echo "v8 rollback did not restore schema 7"; exit 1; }
psql -v ON_ERROR_STOP=1 -q -At -d "$DB" -c "select to_regprocedure('public.get_levels(uuid[])') is null" | grep -qx t || { echo "v8 rollback left get_levels"; exit 1; }
run "$DB" supabase/drafts/20261208100000_v8_levels.sql >/dev/null   # applying again after a rollback works
echo "v8 draft: tests, rollback and re-apply ok"

echo "== rollback of migration 7 (${DB}_upgrade)"
run "${DB}_upgrade" supabase/tests/stage1_rollback.sql
