#!/usr/bin/env bash
set -euo pipefail

psql --username "${POSTGRES_USER:-postgres}" --dbname classroom_stage -v ON_ERROR_STOP=1 <<'SQL'
\getenv migrator_password STAGE_MIGRATOR_PASSWORD
\getenv app_password STAGE_APP_PASSWORD

CREATE ROLE classroom_stage_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE classroom_stage_app LOGIN PASSWORD :'app_password';
ALTER DATABASE classroom_stage OWNER TO classroom_stage_migrator;
REVOKE ALL ON DATABASE classroom_stage FROM PUBLIC;
GRANT CONNECT ON DATABASE classroom_stage TO classroom_stage_app;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO classroom_stage_app;
SQL
