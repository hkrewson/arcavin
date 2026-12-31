-- Synthetic source data only. This is not an agent or live source connection.
CREATE TABLE public.inventory (
  id uuid PRIMARY KEY,
  hostname text NOT NULL,
  engine text NOT NULL,
  observed_at timestamptz NOT NULL
);
INSERT INTO public.inventory VALUES
 ('00000000-0000-4000-8000-000000000001', 'fixture-host-a', 'postgresql', '2026-12-16T00:00:00Z'),
 ('00000000-0000-4000-8000-000000000002', 'fixture-host-b', 'postgresql', '2026-12-16T00:00:00Z');
CREATE ROLE arcavin_source_reader LOGIN PASSWORD 'local-reader-only' NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE source_fixture TO arcavin_source_reader;
GRANT USAGE ON SCHEMA public TO arcavin_source_reader;
GRANT SELECT ON public.inventory TO arcavin_source_reader;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
