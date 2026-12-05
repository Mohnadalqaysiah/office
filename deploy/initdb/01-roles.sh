#!/bin/sh
# Runs once, on the first start of the PostgreSQL container (empty data volume).
# Creates the three roles used by the app and the main + test databases. Passwords come from .env.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE vc_owner LOGIN PASSWORD '${VC_OWNER_PASSWORD}';
CREATE ROLE vc_app LOGIN PASSWORD '${VC_APP_PASSWORD}' NOINHERIT;
CREATE ROLE vc_platform LOGIN PASSWORD '${VC_PLATFORM_PASSWORD}' BYPASSRLS;
CREATE DATABASE vc OWNER vc_owner;
CREATE DATABASE vc_test OWNER vc_owner;
SQL
for db in vc vc_test; do
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<SQL
GRANT CONNECT ON DATABASE $db TO vc_app, vc_platform;
GRANT USAGE ON SCHEMA public TO vc_app, vc_platform;
ALTER SCHEMA public OWNER TO vc_owner;
SQL
done
