-- Preserve the last authenticated PostgreSQL offer on upgrade.
ALTER TABLE metadata.agents RENAME COLUMN postgres_snapshots TO snapshot_connectors;
ALTER TABLE metadata.agents ALTER COLUMN snapshot_connectors DROP DEFAULT;
ALTER TABLE metadata.agents ALTER COLUMN snapshot_connectors TYPE text[]
    USING CASE WHEN snapshot_connectors THEN ARRAY['postgresql'] ELSE ARRAY[]::text[] END;
ALTER TABLE metadata.agents ALTER COLUMN snapshot_connectors SET DEFAULT '{}',
    ADD CHECK (snapshot_connectors <@ ARRAY['postgresql','mysql','sqlite']);
