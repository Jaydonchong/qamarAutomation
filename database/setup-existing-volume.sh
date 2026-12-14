#!/bin/sh
set -eu

docker compose exec -T postgres sh -c '
  /docker-entrypoint-initdb.d/00-create-app-role.sh
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 \
    --file=/docker-entrypoint-initdb.d/10-schema.sql
'
