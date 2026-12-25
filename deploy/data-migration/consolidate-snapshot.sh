#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 || "$1" != /* || "$2" != /* || "$3" != /* ]]; then
  echo 'Usage: consolidate-snapshot.sh /absolute/source-dumps /absolute/classroom-base.dump /absolute/new-review-directory' >&2
  exit 2
fi

source_dir=$1
base=$2
review=$3
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
owner=classroom_review_owner
sources=(amoeba codingdb codingdb-bak dukaandb hiringdb mossdb cbhack defaultdb)
expected=(41 43 23 16 26 3 0 0)

pg_restore --version | grep -Eq ' 18\.'
test -f "$base"
for source in "${sources[@]}"; do test -f "$source_dir/$source.dump"; done
mkdir "$review"
socket=$(mktemp -d /tmp/classroom-consolidation.XXXXXX)
cleanup() {
  pg_ctl -D "$review/db" -m fast -w stop >/dev/null 2>&1 || true
  rmdir "$socket" 2>/dev/null || true
}
trap cleanup EXIT

unset PGHOST PGPORT PGDATABASE PGUSER PGOPTIONS PGSERVICE PGSERVICEFILE
initdb -D "$review/db" -U "$owner" --auth=trust --locale=C --encoding=UTF8 > "$review/init.log"
pg_ctl -D "$review/db" -l "$review/postgres.log" -o "-h '' -k '$socket' -p 18256" -w start
connection=(-h "$socket" -p 18256 -U "$owner")
createdb "${connection[@]}" -T template0 classroom_review
pg_restore "${connection[@]}" --single-transaction --no-owner --no-privileges --no-tablespaces -d classroom_review "$base"

psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d classroom_review <<'SQL'
CREATE ROLE classroom_review_app LOGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO classroom_review_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO classroom_review_app;
REVOKE ALL ON public."_prisma_migrations", public."LegacyLearningRef", public."LegacyImportRun", public."LegacyUserRef" FROM classroom_review_app;
CREATE SCHEMA snapshot_types;
CREATE EXTENSION citext WITH SCHEMA snapshot_types;
REVOKE ALL ON SCHEMA snapshot_types FROM PUBLIC;
SQL

count_rows() {
  psql "${connection[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$1" -v schema="$2" <<'SQL'
SELECT format('SELECT %L || ''|'' || count(*) FROM %I.%I;', tablename, schemaname, tablename)
FROM pg_catalog.pg_tables WHERE schemaname = :'schema' ORDER BY tablename COLLATE "C"
\gexec
SQL
}

printf 'Source\tTables\tRows\n' > "$review/source-counts.tsv"
for index in "${!sources[@]}"; do
  source=${sources[$index]}
  schema="snapshot_${source//-/_}"
  archive="$source_dir/$source.dump"
  pg_restore -l "$archive" | awk '$4 == "TABLE" && $5 == "public" {n++} END {print n+0}' > "$review/table-count"
  [[ $(cat "$review/table-count") == "${expected[$index]}" ]]
  if (( expected[index] == 0 )); then
    printf '%s\t0\t0\n' "$source" >> "$review/source-counts.tsv"
    continue
  fi

  stage="restore_${source//-/_}"
  createdb "${connection[@]}" -T template0 "$stage"
  # The old cross-database view and extensions are excluded. citext is the only extension a source table uses.
  pg_restore -l "$archive" | awk '
    $4 == "EXTENSION" || $4 == "VIEW" || ($4 == "COMMENT" && $6 == "EXTENSION") { next }
    { print }
  ' > "$review/restore.list"
  if [[ "$source" == hiringdb ]]; then
    psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d "$stage" -c 'CREATE EXTENSION citext WITH SCHEMA public'
  fi
  pg_restore "${connection[@]}" --single-transaction --no-owner --no-privileges --no-tablespaces \
    --use-list "$review/restore.list" -d "$stage" "$archive"
  if [[ "$source" == hiringdb ]]; then
    psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d "$stage" <<'SQL'
CREATE SCHEMA snapshot_types;
ALTER EXTENSION citext SET SCHEMA snapshot_types;
SQL
  fi
  psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d "$stage" -v schema="$schema" <<'SQL'
ALTER SCHEMA public RENAME TO :"schema";
REVOKE ALL ON SCHEMA :"schema" FROM PUBLIC;
SQL
  count_rows "$stage" "$schema" > "$review/source-rows"
  pg_dump "${connection[@]}" --format=custom --schema "$schema" --no-owner --no-privileges -d "$stage" |
    pg_restore "${connection[@]}" --single-transaction --no-owner --no-privileges -d classroom_review
  count_rows classroom_review "$schema" > "$review/target-rows"
  cmp -s "$review/source-rows" "$review/target-rows"
  psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d classroom_review -v schema="$schema" <<'SQL'
REVOKE ALL ON SCHEMA :"schema" FROM PUBLIC, classroom_review_app;
REVOKE ALL ON ALL TABLES IN SCHEMA :"schema" FROM PUBLIC, classroom_review_app;
SQL
  awk -F'|' -v source="$source" '{ total += $2 } END { printf "%s\t%d\t%.0f\n", source, NR, total }' \
    "$review/target-rows" >> "$review/source-counts.tsv"
  dropdb "${connection[@]}" "$stage"
done

psql "${connection[@]}" -XqAt -v ON_ERROR_STOP=1 -d classroom_review <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname LIKE 'snapshot\_%' AND has_schema_privilege('classroom_review_app', oid, 'USAGE'))
     OR NOT has_table_privilege('classroom_review_app', 'public."Course"', 'SELECT') THEN
    RAISE EXCEPTION 'Unexpected Classroom review privileges';
  END IF;
END $$;
SQL

psql "${connection[@]}" -Xq -v ON_ERROR_STOP=1 -d classroom_review -f "$script_dir/project-restored-content.sql"
pg_dump "${connection[@]}" --format=custom --no-owner --no-privileges -d classroom_review -f "$review/classroom-review.dump"
cat "$review/source-counts.tsv"
