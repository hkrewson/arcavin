-- One clock per pair. Start existing shared intervals from the upgrade.
ALTER TABLE metadata.mirror_pairs
 ADD COLUMN next_run_at timestamptz,
 ADD COLUMN schedule_due_at timestamptz,
 ADD COLUMN missed_intervals bigint NOT NULL DEFAULT 0 CHECK (missed_intervals >= 0),
 ADD COLUMN schedule_blocked_reason text;
UPDATE metadata.mirror_pairs SET next_run_at=statement_timestamp()+make_interval(mins=>interval_minutes)
 WHERE interval_minutes IS NOT NULL;
ALTER TABLE metadata.mirror_pairs ADD CONSTRAINT pair_clock
 CHECK ((interval_minutes IS NULL) = (next_run_at IS NULL));
CREATE INDEX due_pairs ON metadata.mirror_pairs(next_run_at,id) WHERE next_run_at IS NOT NULL;
GRANT UPDATE(next_run_at,schedule_due_at,missed_intervals,schedule_blocked_reason)
 ON metadata.mirror_pairs TO arcavin_app;
ALTER TABLE metadata.pair_runs ADD COLUMN due_at timestamptz;
CREATE UNIQUE INDEX pair_slot ON metadata.pair_runs(pair_id,pair_version,due_at) WHERE due_at IS NOT NULL;
