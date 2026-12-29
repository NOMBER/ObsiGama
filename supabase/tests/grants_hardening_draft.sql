-- Checks for the DRAFT supabase/drafts/20261223100000_grants_hardening.sql. Run on a scratch database after the v7
-- migrations + the draft (scripts/test-sql-draft.sh). Never against production.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
reset role;
select pg_temp.ok(not has_function_privilege('authenticated', 'public.on_badge_notify()', 'execute'), 'on_badge_notify: no EXECUTE for authenticated');
select pg_temp.ok(not has_function_privilege('anon', 'public.on_friendship_notify()', 'execute'), 'on_friendship_notify: no EXECUTE for anon');
select pg_temp.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
  and grantee in ('anon', 'authenticated') and privilege_type in ('TRIGGER', 'REFERENCES')), 'no TRIGGER/REFERENCES grants for API roles');
select pg_temp.ok(has_function_privilege('authenticated', 'public.can_view(uuid)', 'execute'), 'can_view still callable (RLS uses it)');
-- the triggers still fire: a friendship request notifies, as before
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000006a1', 'g1@x', '{"username": "draft_a"}'),
  ('00000000-0000-0000-0000-0000000006a2', 'g2@x', '{"username": "draft_b"}') on conflict do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000006a1', false);
select send_friend_request('draft_b');
reset role;
select pg_temp.ok(exists (select 1 from notifications where user_id = '00000000-0000-0000-0000-0000000006a2'), 'friendship trigger still notifies');
