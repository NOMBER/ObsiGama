-- Rollback of the DRAFT 20261223100000_grants_hardening.sql (restores the v7 grants).
begin;
grant execute on function public.on_badge_notify() to public, anon, authenticated;
grant execute on function public.on_friendship_notify() to public, anon, authenticated;
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') loop
    execute format('grant trigger, references on table public.%I to anon, authenticated', r.relname);
  end loop;
end $$;
commit;
