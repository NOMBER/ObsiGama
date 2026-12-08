-- Exact row counts of every table in public and auth. READ-ONLY. Run before and after migration 7 and compare:
-- no count may go down (migration 7 deletes nothing).
begin transaction read only;
select table_schema || '.' || table_name as "table",
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint as rows
  from information_schema.tables
 where table_schema in ('public', 'auth') and table_type = 'BASE TABLE'
 order by 1;
rollback;
