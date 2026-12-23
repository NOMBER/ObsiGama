#!/usr/bin/env bash
# Applies the migrations to scratch databases with a Supabase stub and runs the SQL tests:
#   1. fresh install: every migration, then supabase/tests/smoke.sql and supabase/tests/stage1.sql
#   3. drafts v8 and v9 (PENDING) on scratch copies only, with rollback and re-apply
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

echo "== DRAFT migration v9 (news & feed) on v7 + v8 ($DB)"
V9=supabase/drafts/20261209100000_v9_news_community.sql
V9RB=supabase/drafts/20261209100000_v9_news_community_rollback.sql
info() { psql -v ON_ERROR_STOP=1 -q -At -d "$1" -c "select (server_info() ->> 'schema') || ' ' || (server_info() -> 'features')::text"; }
run "$DB" "$V9" >/dev/null
run "$DB" supabase/tests/v9_news.sql
run "$DB" "$V9RB" >/dev/null
info "$DB" | grep -q '^8 .*"levels"' || { echo "v9 rollback did not restore schema 8 with levels"; exit 1; }
psql -v ON_ERROR_STOP=1 -q -At -d "$DB" -c "select to_regclass('public.game_news') is null and to_regprocedure('public.get_feed(text[],boolean,boolean,integer,timestamptz,text)') is null" | grep -qx t || { echo "v9 rollback left objects"; exit 1; }
run "$DB" "$V9" >/dev/null && run "$DB" "$V9" >/dev/null   # re-apply after a rollback, and twice in a row
run "$DB" supabase/tests/v9_news.sql >/dev/null
echo "v9 draft on v7+v8: tests, rollback and re-apply ok"

echo "== DRAFT migration v9 on v7 alone (${DB}_upgrade, the production-like database)"
run "${DB}_upgrade" "$V9" >/dev/null
info "${DB}_upgrade" | grep -q '^9 ' || { echo "v9 on v7: schema is not 9"; exit 1; }
info "${DB}_upgrade" | grep -q '"levels"' && { echo "v9 on v7 must not announce levels"; exit 1; }
run "${DB}_upgrade" supabase/tests/v9_news.sql
run "${DB}_upgrade" "$V9RB" >/dev/null
info "${DB}_upgrade" | grep -q '^7 ' || { echo "v9 rollback on v7 did not restore schema 7"; exit 1; }
# documented order: v8 applied after v9 hides "news" until v9 is applied again
run "${DB}_upgrade" "$V9" >/dev/null
run "${DB}_upgrade" supabase/drafts/20261208100000_v8_levels.sql >/dev/null
info "${DB}_upgrade" | grep -q '"news"' && { echo "expected v8 to replace server_info"; exit 1; }
run "${DB}_upgrade" "$V9" >/dev/null
info "${DB}_upgrade" | grep -q '^9 .*"levels".*"news"' || { echo "re-applying v9 after v8 did not list levels + news"; exit 1; }
run "${DB}_upgrade" "$V9RB" >/dev/null
run "${DB}_upgrade" supabase/drafts/20261208100000_v8_levels_rollback.sql >/dev/null
info "${DB}_upgrade" | grep -q '^7 ' || { echo "rolling back v9 and v8 did not restore schema 7"; exit 1; }
echo "v9 draft on v7 alone: tests, rollback, order with v8 ok"

echo "== DRAFT grants hardening on a fresh v7 (${DB}_grants): not a migration, never applied to production"
G=${DB}_grants
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $G" -c "create database $G"
run "$G" supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do run "$G" "$f" >/dev/null; done
run "$G" supabase/tests/smoke.sql >/dev/null
run "$G" supabase/drafts/20261223100000_grants_hardening.sql >/dev/null
run "$G" supabase/tests/grants_hardening_draft.sql
run "$G" supabase/tests/stage1.sql >/dev/null
run "$G" supabase/tests/security_audit.sql >/dev/null
run "$G" supabase/drafts/20261223100000_grants_hardening_rollback.sql >/dev/null
psql -v ON_ERROR_STOP=1 -q -At -d "$G" -c "select has_function_privilege('authenticated', 'public.on_badge_notify()', 'execute')" | grep -qx t || { echo "grants rollback did not restore EXECUTE"; exit 1; }
run "$G" supabase/drafts/20261223100000_grants_hardening.sql >/dev/null   # re-apply after rollback
echo "grants draft: tests, unchanged behaviour (stage1 + audit), rollback and re-apply ok"

echo "== rollback of migration 7 (${DB}_upgrade)"
run "${DB}_upgrade" supabase/tests/stage1_rollback.sql
