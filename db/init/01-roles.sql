-- Runs once as superuser (docker-entrypoint-initdb.d locally; the test helper in tests/helpers/db.ts).
-- Dev-only passwords: the compose port is bound to 127.0.0.1. Hosted environments set their own.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'niyog_migrator') THEN
    CREATE ROLE niyog_migrator LOGIN PASSWORD 'niyog_migrator_dev';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'niyog_app') THEN
    CREATE ROLE niyog_app LOGIN PASSWORD 'niyog_app_dev';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

GRANT CREATE, CONNECT ON DATABASE niyog TO niyog_migrator;
GRANT CONNECT ON DATABASE niyog TO niyog_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
