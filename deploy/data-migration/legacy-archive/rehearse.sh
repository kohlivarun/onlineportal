#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 || "$1" != /* || ! "$2" =~ ^[1-9][0-9]{1,4}$ || ! "$3" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; then
  echo "Usage: bash $0 /absolute/rehearsal/socket port UTC-cutoff" >&2
  exit 2
fi
socket=$1
port=$2
cutoff=$3
[[ -S "$socket/.s.PGSQL.$port" ]]
scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=$(mktemp -d /tmp/classroom-archive-projection.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
unset PGHOST PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGOPTIONS
cd "$scratch"
psql -XqAt -h "$socket" -p "$port" -U rehearsal -d amoeba_source -v ON_ERROR_STOP=1 -v cutoff="$cutoff" -f "$scripts/extract.sql"
fingerprint=$(cat courses.csv batches.csv modules.csv lessons.csv learners.csv enrollments.csv outcomes.csv | shasum -a 256 | cut -c 1-64)
psql -XqAt -h "$socket" -p "$port" -U rehearsal -d classroom_history_rehearsal \
  -v ON_ERROR_STOP=1 -v cutoff="$cutoff" -v fingerprint="$fingerprint" -f "$scripts/load.sql"
