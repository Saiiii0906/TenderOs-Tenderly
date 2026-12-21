-- Production/Staging Least-Privilege Application Role Setup
-- Execute as RDS master user (`tenderly_master`) during provisioning:
--   psql "$MASTER_DATABASE_URL" -v app_password="$APP_DB_PASSWORD" -f 02-least-privilege-app-role.sql
-- Never grant SUPERUSER or BYPASSRLS to tenderly_app.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tenderly_app') THEN
    CREATE ROLE tenderly_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE tenderly_app WITH PASSWORD :'app_password';

GRANT USAGE ON SCHEMA public TO tenderly_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tenderly_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tenderly_app;

-- Enforce append-only audit_events at the role privilege layer (in addition to trg_audit_events_immutable)
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_events FROM tenderly_app;

ALTER DEFAULT PRIVILEGES FOR ROLE tenderly_master IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tenderly_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tenderly_master IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO tenderly_app;
