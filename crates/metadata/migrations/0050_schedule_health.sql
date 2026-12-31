-- Keep the most recent scheduling decision independent of run history.
-- Existing mirrors have no observed decision until the worker checks them.
ALTER TABLE metadata.mirrors
 ADD COLUMN schedule_due_at timestamptz,
 ADD COLUMN schedule_blocked_reason text,
 ADD COLUMN missed_intervals bigint NOT NULL DEFAULT 0 CHECK (missed_intervals >= 0);
