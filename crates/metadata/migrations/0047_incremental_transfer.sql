ALTER TABLE metadata.agents ADD COLUMN incremental_transfer boolean NOT NULL DEFAULT false;
ALTER TABLE metadata.sync_runs DROP CONSTRAINT full_transfer_only,
    ADD CHECK (transfer_plan IS NULL OR
        (agent_job_id IS NULL AND transfer_plan->'incremental'=to_jsonb(incremental)));
ALTER TABLE metadata.sync_attempts
    ADD COLUMN checkpoint_page integer NOT NULL DEFAULT -1 CHECK (checkpoint_page BETWEEN -1 AND 10),
    ADD COLUMN checkpoint_done boolean NOT NULL DEFAULT false;

-- Original compact row length cannot be reconstructed from normalized warehouse values.
-- Older rows travel in full once before becoming eligible for fingerprint comparison.
ALTER TABLE metadata.mirror_records ADD COLUMN source_bytes integer CHECK (source_bytes > 0);
ALTER TABLE metadata.sync_staging
    ADD COLUMN source_bytes integer CHECK (source_bytes > 0),
    ADD COLUMN unchanged boolean NOT NULL DEFAULT false,
    ADD CHECK (NOT unchanged OR (attempt_id IS NOT NULL AND source_bytes IS NOT NULL
        AND source_hash IS NOT NULL AND values='{}'::jsonb));
