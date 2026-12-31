-- Only symbolic references and delivery metadata belong in the database.
ALTER TABLE metadata.automations ADD COLUMN webhook jsonb;
ALTER TABLE metadata.automation_runs
 ADD COLUMN delivery text CHECK(delivery IN ('pending','sending','retry','delivered','failed','cancelled')),
 ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 ADD COLUMN due_at timestamptz,
 ADD COLUMN delivery_reason text,
 ADD COLUMN http_status integer,
 ADD COLUMN delivery_at timestamptz,
 ADD COLUMN destination text,
 ADD CONSTRAINT delivery_match CHECK(delivery IS NULL OR state='matched');
CREATE INDEX webhook_due ON metadata.automation_runs(due_at,id)
 WHERE delivery IN ('pending','retry','sending');
