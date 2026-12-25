#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
classroom_node_bin="$HOME/.nvm/versions/node/v$(cat "$root/.nvmrc")/bin"
if [[ -x "$classroom_node_bin/node" ]]; then
  export PATH="$classroom_node_bin:$PATH"
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) === 24 ? 0 : 1)'; then
  echo 'Use Node.js 24 to run Classroom locally.' >&2
  exit 1
fi
if [[ ! -f "$root/backend/.env" && -z "${DATABASE_URL:-}" ]]; then
  echo 'Set DATABASE_URL or configure backend/.env. See the local setup in README.md.' >&2
  exit 1
fi

npm --prefix "$root/frontend" run build
cd "$root/backend"
npm run build
export CLASSROOM_SITE_DIR="$root/frontend/dist"
exec node dist/server.js
