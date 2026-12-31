-- Disposable development credentials; never use this initialization in production.
CREATE ROLE arcavin_migrator LOGIN PASSWORD 'local-migrator-only' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE arcavin_app LOGIN PASSWORD 'local-app-only' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA metadata AUTHORIZATION arcavin_migrator;
CREATE SCHEMA workspace AUTHORIZATION arcavin_migrator;
GRANT CONNECT ON DATABASE arcavin TO arcavin_app;
GRANT USAGE ON SCHEMA metadata, workspace TO arcavin_app;
-- Actual catalog tables and their explicit runtime grants arrive in P1-02.
