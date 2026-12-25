#!/usr/bin/env bash
set -euo pipefail

api_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d /tmp/classroom-test.XXXXXX)
postgres_port="${CLASSROOM_TEST_PG_PORT:-19475}"
http_port="${CLASSROOM_TEST_HTTP_PORT:-19476}"

cleanup() {
  pg_ctl -D "$scratch/db" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT

initdb -U classroom -A trust --no-locale -D "$scratch/db" >/dev/null
pg_ctl -D "$scratch/db" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p $postgres_port -k $scratch" -w start >/dev/null
createdb -h 127.0.0.1 -p "$postgres_port" -U classroom classroom_test
export DATABASE_URL="postgresql://classroom@127.0.0.1:$postgres_port/classroom_test?sslmode=disable"
export MIGRATION_DATABASE_URL="$DATABASE_URL"
export PORT="$http_port" APP_ORIGIN="http://127.0.0.1:$http_port"
export STAFF_MFA_KEY="$(openssl rand -hex 32)"
export CLASSROOM_SITE_DIR=
export DOTENV_CONFIG_PATH="$scratch/test.env"
touch "$DOTENV_CONFIG_PATH"

if [[ -n "${CLASSROOM_TEST_FRONTEND_DIR:-}" ]]; then
  export CLASSROOM_SITE_DIR="$scratch/site"
  npm --prefix "$CLASSROOM_TEST_FRONTEND_DIR" run build -- --outDir "$CLASSROOM_SITE_DIR"
fi
cd "$api_root"
npm run db:validate
npm run build
npm run db:migrate
npm run db:migrate
node_modules/.bin/prisma migrate diff --config prisma7.config.ts --from-config-datasource --to-schema prisma/schema.prisma --exit-code
npm test
