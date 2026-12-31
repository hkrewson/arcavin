-- A non-null plan is assigned by the server before leasing, never by a submitted frame.
ALTER TABLE metadata.sync_runs ADD COLUMN transfer_plan jsonb,
 ADD COLUMN transfer_finish_hash text,
 ADD CONSTRAINT full_transfer_only CHECK (transfer_plan IS NULL OR (NOT incremental AND agent_job_id IS NULL));

CREATE TABLE metadata.sync_attempts (
 run_id uuid PRIMARY KEY REFERENCES metadata.sync_runs(id),
 attempt_id uuid NOT NULL DEFAULT gen_random_uuid(),
 lease_token uuid NOT NULL DEFAULT gen_random_uuid(),
 next_sequence integer NOT NULL DEFAULT 0 CHECK (next_sequence BETWEEN 0 AND 10002),
 row_count integer NOT NULL DEFAULT 0 CHECK (row_count BETWEEN 0 AND 10002),
 row_bytes integer NOT NULL DEFAULT 0 CHECK (row_bytes BETWEEN 0 AND 9999999),
 staging_bytes integer NOT NULL DEFAULT 0 CHECK (staging_bytes BETWEEN 0 AND 16000000),
 begin_hash text, captured_at timestamptz, source_snapshot text,
 UNIQUE(run_id,attempt_id),
 CHECK ((begin_hash IS NULL) = (captured_at IS NULL) AND
        (begin_hash IS NULL) = (source_snapshot IS NULL))
);
CREATE TABLE metadata.sync_batches (
 run_id uuid NOT NULL, attempt_id uuid NOT NULL,
 sequence integer NOT NULL CHECK (sequence BETWEEN 0 AND 10001),
 digest text NOT NULL CHECK (length(digest)=64),
 row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 1000),
 -- Sum of row object bytes plus one separator per row.
 row_bytes integer NOT NULL CHECK (row_bytes > 0),
 staging_bytes integer NOT NULL CHECK (staging_bytes > 0),
 PRIMARY KEY(run_id,attempt_id,sequence),
 FOREIGN KEY(run_id,attempt_id) REFERENCES metadata.sync_attempts(run_id,attempt_id) ON DELETE CASCADE
);
ALTER TABLE metadata.sync_staging ADD COLUMN attempt_id uuid, ADD COLUMN sequence integer,
 ADD CONSTRAINT staging_batch_pair CHECK ((attempt_id IS NULL) = (sequence IS NULL)),
 ADD FOREIGN KEY(run_id,attempt_id,sequence)
 REFERENCES metadata.sync_batches(run_id,attempt_id,sequence) ON DELETE CASCADE;
CREATE INDEX staging_batch ON metadata.sync_staging(run_id,attempt_id,sequence) WHERE attempt_id IS NOT NULL;
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.sync_attempts TO arcavin_app;
GRANT SELECT,INSERT ON metadata.sync_batches TO arcavin_app;

-- Covers publication, worker failures, reconfiguration and offline restore.
CREATE FUNCTION metadata.clear_sync_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM metadata.sync_attempts WHERE run_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER clear_sync_attempt AFTER UPDATE OF state ON metadata.sync_runs
 FOR EACH ROW WHEN (OLD.transfer_plan IS NOT NULL AND NEW.state IN ('published','cancelled','failed'))
 EXECUTE FUNCTION metadata.clear_sync_attempt();
