#!/bin/sh
set -eu

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 \
  --set=app_password="$POSTGRES_APP_PASSWORD" --set=database_name="$POSTGRES_DB" <<'SQL'
SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qamar_app') AS role_exists \gset
\if :role_exists
\else
CREATE ROLE qamar_app LOGIN PASSWORD :'app_password';
\endif
ALTER ROLE qamar_app WITH PASSWORD :'app_password';
GRANT CONNECT, CREATE ON DATABASE :"database_name" TO qamar_app;
SQL
