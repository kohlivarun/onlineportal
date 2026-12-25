-- Run inside one read-only snapshot. Only table names, totals and digests leave the DB.
SELECT format(
  'SELECT %L, count(*)::text, md5(coalesce(string_agg(digest, '''' ORDER BY digest), '''')) FROM (SELECT md5(to_jsonb(row_data)::text) AS digest FROM %I.%I AS row_data) AS digests',
  table_name, table_schema, table_name
)
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name COLLATE "C"
\gexec
