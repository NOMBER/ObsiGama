-- Migration 7 verification. READ-ONLY. Run right after applying. Every row must say ok.
begin transaction read only;

select 'schema version' as check, case when public.server_info() ->> 'schema' = '7' then 'ok' else 'FAIL' end as status,
       public.server_info()::text as detail
union all select 'ingest_batch (v1, released games) still callable',
  case when has_function_privilege('authenticated', 'public.ingest_batch(text, integer, jsonb)', 'execute') then 'ok' else 'FAIL' end, ''
union all select 'ingest_batch_v2 for signed-in users only',
  case when has_function_privilege('authenticated', 'public.ingest_batch_v2(text, integer, jsonb, jsonb)', 'execute')
        and not has_function_privilege('anon', 'public.ingest_batch_v2(text, integer, jsonb, jsonb)', 'execute') then 'ok' else 'FAIL' end, ''
union all select 'internal helper not callable',
  case when not has_function_privilege('authenticated', 'public._apply_stat_v2(uuid, text, text, jsonb, timestamptz, boolean, integer)', 'execute') then 'ok' else 'FAIL' end, ''
union all select 'notifications summary not anon',
  case when not has_function_privilege('anon', 'public.my_notifications_summary(integer, bigint)', 'execute') then 'ok' else 'FAIL' end, ''
union all select 'play_sessions.runs',
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'play_sessions' and column_name = 'runs') then 'ok' else 'FAIL' end, ''
union all select 'play_sessions.duration_ms is bigint',
  case when (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'play_sessions' and column_name = 'duration_ms') = 'bigint' then 'ok' else 'FAIL' end, ''
union all select 'profiles.reviews_public (default off)',
  case when (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'reviews_public') = 'false' then 'ok' else 'FAIL' end,
  (select count(*) filter (where reviews_public) || ' opted in' from public.profiles)
union all select 'reviews RLS is privacy-aware',
  case when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'reviews' and policyname = 'reviews visible')
        and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'reviews' and policyname = 'reviews readable') then 'ok' else 'FAIL' end, ''
union all select 'catalog checks validated',
  case when (select count(*) from pg_constraint where conname in ('games_launch_command_check', 'games_icon_url_check') and convalidated) = 2 then 'ok' else 'FAIL' end, ''
union all select 'avatar trigger',
  case when exists (select 1 from pg_trigger where tgname = 'profiles_check_avatar') then 'ok' else 'FAIL' end, ''
union all select 'server_config is private (RLS on, no API access)',
  case when (select relrowsecurity from pg_class where oid = 'public.server_config'::regclass)
        and not has_table_privilege('anon', 'public.server_config', 'select')
        and not has_table_privilege('authenticated', 'public.server_config', 'select') then 'ok' else 'FAIL' end, '';

rollback;
