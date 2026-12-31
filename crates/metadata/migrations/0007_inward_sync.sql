ALTER TABLE metadata.catalog_fields ADD COLUMN source_column text;
CREATE TABLE metadata.mirrors (
 table_id uuid PRIMARY KEY REFERENCES metadata.catalog_tables(id), workspace_id uuid NOT NULL,
 source_id uuid NOT NULL, source_table jsonb NOT NULL, source_schema jsonb,
 enabled boolean NOT NULL DEFAULT true, interval_minutes integer CHECK(interval_minutes BETWEEN 1 AND 1440),
 next_run_at timestamptz, version bigint NOT NULL DEFAULT 1,
 principal_id uuid NOT NULL REFERENCES metadata.principals(id), token_id uuid NOT NULL REFERENCES metadata.access_tokens(id),
 published_run_id uuid, published_at timestamptz, captured_at timestamptz, last_error text,
 FOREIGN KEY(workspace_id,source_id) REFERENCES metadata.sources(workspace_id,id)
);
CREATE TABLE metadata.sync_runs (
 id uuid PRIMARY KEY, table_id uuid NOT NULL REFERENCES metadata.mirrors(table_id),
 definition_version bigint NOT NULL, source_version bigint NOT NULL, agent_version bigint NOT NULL,
 principal_id uuid NOT NULL REFERENCES metadata.principals(id), token_id uuid NOT NULL REFERENCES metadata.access_tokens(id),
 state text NOT NULL CHECK(state IN ('queued','extracting','staged','published','failed','cancelled')),
 agent_job_id uuid, snapshot_schema jsonb, source_snapshot text, captured_at timestamptz,
 record_count integer, error text, created_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE UNIQUE INDEX sync_one_active ON metadata.sync_runs(table_id) WHERE state IN ('queued','extracting','staged');
CREATE TABLE metadata.sync_staging (
 run_id uuid NOT NULL REFERENCES metadata.sync_runs(id), record_id uuid NOT NULL, values jsonb NOT NULL,
 PRIMARY KEY(run_id,record_id)
);
CREATE TABLE metadata.mirror_records (
 table_id uuid NOT NULL REFERENCES metadata.mirrors(table_id), record_id uuid NOT NULL,
 present boolean NOT NULL, last_seen_run_id uuid NOT NULL REFERENCES metadata.sync_runs(id), last_seen_at timestamptz NOT NULL,
 PRIMARY KEY(table_id,record_id)
);
GRANT SELECT,INSERT,UPDATE ON metadata.mirrors,metadata.sync_runs,metadata.mirror_records TO arcavin_app;
GRANT SELECT,INSERT,DELETE ON metadata.sync_staging TO arcavin_app;
GRANT UPDATE(source_column) ON metadata.catalog_fields TO arcavin_app;
