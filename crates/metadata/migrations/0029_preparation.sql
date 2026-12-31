-- A bounded, temporary comparison per workflow. Run history keeps only counts.
CREATE TABLE metadata.preparation_previews (
 automation_id uuid PRIMARY KEY REFERENCES metadata.automations(id) ON DELETE CASCADE,
 run_id uuid UNIQUE NOT NULL REFERENCES metadata.automation_runs(id) ON DELETE CASCADE,
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array' AND octet_length(changes::text)<=262144),
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '15 minutes')
);
CREATE INDEX preparation_expiry ON metadata.preparation_previews(expires_at);
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.preparation_previews TO arcavin_app;
