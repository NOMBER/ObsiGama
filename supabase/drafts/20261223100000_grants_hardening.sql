-- DRAFT (Stage IV-A.6 J), NOT a migration: never applied to production, not in supabase/migrations.
-- Grant cleanup found by the IV-A.5E audit. Behaviour for clients is unchanged (tested on an isolated Postgres v7).
-- Rollback: 20261223100000_grants_hardening_rollback.sql. Tests: supabase/tests/grants_hardening_draft.sql.
begin;

-- 1. trigger functions: only the triggers call them; nobody needs EXECUTE through the API
revoke execute on function public.on_badge_notify() from public, anon, authenticated;
revoke execute on function public.on_friendship_notify() from public, anon, authenticated;

-- 2. default TRIGGER / REFERENCES table privileges of the API roles (no use without ownership; least privilege)
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') loop
    execute format('revoke trigger, references on table public.%I from anon, authenticated', r.relname);
  end loop;
end $$;

-- Not changed on purpose: can_view / can_view_reviews keep EXECUTE for authenticated/anon because RLS policies call
-- them with the caller's privileges; revoking would break every profile read.
commit;
