#!/usr/bin/env bash
set -euo pipefail
umask 077

# This exercise deliberately knows only the private Classroom staging stack.
staging=/opt/cb-classroom/identity-staging
recovery=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd "$staging"
compose() { docker compose --env-file staging.env -f deploy/identity-staging/compose.yml "$@"; }
source_db=$(compose ps -q db)
source_app=$(compose ps -q app)
[[ -n "$source_db" && -n "$source_app" ]]
for service in "$source_db" "$source_app"; do
  [[ $(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$service") == classroom-identity-staging ]]
done
[[ $(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' "$source_db") == db ]]
[[ $(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' "$source_app") == app ]]

candidate=$(docker inspect -f '{{.Image}}' "$source_app")
database_image=$(docker inspect -f '{{.Image}}' "$source_db")
rollback_image=$(docker image inspect -f '{{.Id}}' classroom-identity-staging:phase6-workbooks-v1)
[[ "$candidate" != "$rollback_image" ]]
source_port_map=$(docker port "$source_app" 18140/tcp)
[[ "$source_port_map" == '127.0.0.1:18140' ]]

stage_psql() {
  compose exec -T db psql -XqAt -v ON_ERROR_STOP=1 --username postgres --dbname classroom_stage "$@"
}
[[ $(stage_psql -c 'SELECT current_database() || chr(58) || current_user') == classroom_stage:postgres ]]
source_size=$(stage_psql -c 'SELECT pg_database_size(current_database())')
[[ "$source_size" =~ ^[0-9]+$ && "$source_size" -le 67108864 ]] || {
  echo 'Staging database exceeds the size of this temporary restore rehearsal.' >&2
  exit 1
}

scratch=$(mktemp -d /tmp/classroom-recovery.XXXXXX)
id=$(openssl rand -hex 6)
clone="classroom-recovery-$id"
probe="classroom-recovery-api-$id"
snapshot_pid=
cleanup() {
  exec 3>&- 4<&-
  if [[ -n "$snapshot_pid" ]]; then
    kill "$snapshot_pid" 2>/dev/null || true
    wait "$snapshot_pid" 2>/dev/null || true
  fi
  docker rm -fv "$probe" "$clone" >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

postgres_password=$(openssl rand -hex 24)
migrator_password=$(openssl rand -hex 24)
app_password=$(openssl rand -hex 24)
probe_token=$(openssl rand -base64 32 | tr '/+' '_-' | tr -d '=\n')
printf 'POSTGRES_DB=classroom_stage\nPOSTGRES_PASSWORD=%s\nSTAGE_MIGRATOR_PASSWORD=%s\nSTAGE_APP_PASSWORD=%s\n' \
  "$postgres_password" "$migrator_password" "$app_password" > "$scratch/db.env"
printf 'DATABASE_URL=postgresql://classroom_stage_app:%s@127.0.0.1:5432/classroom_stage\nAPP_ORIGIN=http://127.0.0.1:18148\nPORT=18148\nCLASSROOM_SITE_DIR=/srv/classroom/site\nREHEARSAL_PROBE_ID=%s\nREHEARSAL_PROBE_TOKEN=%s\n' \
  "$app_password" "$id" "$probe_token" > "$scratch/probe.env"
printf 'MIGRATION_DATABASE_URL=postgresql://classroom_stage_migrator:%s@127.0.0.1:5432/classroom_stage\n' \
  "$migrator_password" > "$scratch/migrate.env"

docker run -d --name "$clone" --network none --memory 384m \
  --tmpfs /var/lib/postgresql/data:rw,size=192m \
  --mount "type=bind,source=$staging/deploy/identity-staging/init-db.sh,target=/docker-entrypoint-initdb.d/init-classroom.sh,readonly" \
  --env-file "$scratch/db.env" "$database_image" postgres -c listen_addresses=127.0.0.1 -c shared_buffers=32MB >/dev/null

ready=false
for ((attempt = 0; attempt < 25; attempt++)); do
  if docker exec "$clone" pg_isready -h 127.0.0.1 -U postgres -d classroom_stage >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
[[ "$ready" == true ]]
[[ $(docker inspect -f '{{.HostConfig.NetworkMode}}' "$clone") == none ]]
[[ $(docker port "$clone") == '' ]]
clone_psql() { docker exec -i "$clone" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d classroom_stage "$@"; }

# Keep the source transaction open only for the dump and source fingerprint.
start=$(date +%s)
mkfifo "$scratch/snapshot-in" "$scratch/snapshot-out"
stage_psql < "$scratch/snapshot-in" > "$scratch/snapshot-out" &
snapshot_pid=$!
exec 3>"$scratch/snapshot-in" 4<"$scratch/snapshot-out"
printf "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL idle_in_transaction_session_timeout = '90s';\nSELECT pg_export_snapshot();\n" >&3
IFS= read -r -t 10 snapshot <&4
[[ "$snapshot" =~ ^[A-Fa-f0-9]+-[A-Fa-f0-9]+-[0-9]+$ ]]

{
  printf "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET TRANSACTION SNAPSHOT '%s';\nSET LOCAL TIME ZONE 'UTC';\nSET LOCAL statement_timeout = '15s';\n" "$snapshot"
  cat "$recovery/fingerprint.sql"
  printf 'COMMIT;\n'
} | stage_psql > "$scratch/source.txt"

# Keep the archive on this machine and stream it directly into the disposable database.
if ! compose exec -T db pg_dump --username postgres --dbname classroom_stage --format=custom \
  --lock-wait-timeout=5s --snapshot="$snapshot" 2>"$scratch/dump.err" |
  docker exec -i "$clone" pg_restore --username postgres --dbname classroom_stage --exit-on-error --single-transaction 2>"$scratch/restore.err"; then
  echo 'The synchronized PostgreSQL dump or isolated restore failed.' >&2
  exit 1
fi

printf 'ROLLBACK;\n\\q\n' >&3
wait "$snapshot_pid"
snapshot_pid=
exec 3>&- 4<&-
restored_seconds=$(( $(date +%s) - start ))

{ printf "SET TIME ZONE 'UTC';\n"; cat "$recovery/fingerprint.sql"; } | clone_psql > "$scratch/restore.txt"
[[ -s "$scratch/source.txt" ]]
# A mismatch fails the gate without sending table digests or row data to logs.
cmp -s "$scratch/source.txt" "$scratch/restore.txt"
tables=$(wc -l < "$scratch/restore.txt" | tr -d '[:space:]')
lineage=$(clone_psql -c 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')
printf 'Matched %s table fingerprints and %s applied migrations; dump and restore took %ss.\n' "$tables" "$lineage" "$restored_seconds"

docker run --rm --network "container:$clone" --env-file "$scratch/migrate.env" \
  "$candidate" npm run db:migrate

probe_app() {
  local step=$1 image=$2
  docker run --rm -i --name "$probe" --network "container:$clone" --env-file "$scratch/probe.env" \
    -e "REHEARSAL_STEP=$step" "$image" node --input-type=module - < "$recovery/check-restored-app.mjs"
}
probe_app candidate "$candidate"
probe_app rollback "$rollback_image"
probe_app roll-forward "$candidate"

[[ $(docker inspect -f '{{.Image}}' "$(compose ps -q app)") == "$candidate" ]]
curl -fsS --max-time 6 http://127.0.0.1:18140/health/ready
printf '\nCandidate image %s\nRollback image %s\nDatabase image %s\n' "$candidate" "$rollback_image" "$database_image"
