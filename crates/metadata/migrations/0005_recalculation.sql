-- One durable, coalescing generation per managed table. Claim tokens fence expired workers.
CREATE TABLE metadata.calculation_jobs (
 table_id uuid PRIMARY KEY REFERENCES metadata.catalog_tables(id),
 generation bigint NOT NULL DEFAULT 1 CHECK(generation>0),
 completed_generation bigint NOT NULL DEFAULT 0 CHECK(completed_generation>=0 AND completed_generation<=generation),
 cursor_id uuid,
 lease_token uuid,
 lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(),
 last_error text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
CREATE TABLE metadata.calculated_records (
 table_id uuid NOT NULL REFERENCES metadata.catalog_tables(id),
 record_id uuid NOT NULL,
 generation bigint NOT NULL,
 result jsonb NOT NULL,
 PRIMARY KEY(table_id,record_id)
);
CREATE INDEX calculation_jobs_pending ON metadata.calculation_jobs(available_at,updated_at)
 WHERE completed_generation<generation;
INSERT INTO metadata.calculation_jobs(table_id)
 SELECT id FROM metadata.catalog_tables WHERE storage_kind='managed';
GRANT SELECT,INSERT,UPDATE ON metadata.calculation_jobs TO arcavin_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.calculated_records TO arcavin_app;
GRANT UPDATE(processed_at) ON metadata.outbox TO arcavin_app;
