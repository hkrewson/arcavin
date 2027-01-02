-- Local disposable Compose credentials only.
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='arcavin_gateway') THEN
   CREATE ROLE arcavin_gateway LOGIN PASSWORD 'local-gateway-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
 END IF;
END $$;
