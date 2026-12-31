-- Protocol negotiation alone does not establish connector support.
ALTER TABLE metadata.agents ADD COLUMN postgres_snapshots boolean NOT NULL DEFAULT false;
ALTER TABLE metadata.sync_attempts ADD COLUMN dispatched_at timestamptz;
CREATE INDEX pending_snapshot_attempts ON metadata.sync_attempts(run_id) WHERE dispatched_at IS NULL;
