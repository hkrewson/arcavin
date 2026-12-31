-- Controls follow the physical relation across aliases.
CREATE TABLE metadata.publish_controls (
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 relation_digest text NOT NULL,
 paused boolean NOT NULL,
 revision bigint NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,relation_digest)
);
GRANT SELECT,INSERT,UPDATE ON metadata.publish_controls TO arcavin_app;
ALTER TABLE metadata.publish_deliveries
 ADD COLUMN evidence jsonb,
 ADD COLUMN check_token uuid,
 ADD COLUMN check_until timestamptz,
 ADD COLUMN check_version bigint,
 ADD COLUMN check_actor uuid,
 ADD COLUMN check_credential uuid,
 ADD COLUMN resolution text CHECK(resolution IN ('checking','different','unavailable','matched','unchanged')),
 ADD COLUMN checked_at timestamptz;
CREATE UNIQUE INDEX recovery_token ON metadata.publish_deliveries(check_token) WHERE check_token IS NOT NULL;
GRANT UPDATE(evidence,check_token,check_until,check_version,check_actor,check_credential,resolution,checked_at)
 ON metadata.publish_deliveries TO arcavin_app;
-- Retain the original outcome even after successful reconciliation.
DROP INDEX metadata.one_delivery;
CREATE UNIQUE INDEX one_delivery ON metadata.publish_deliveries(workspace_id,relation_digest)
 WHERE state IN ('queued','issued','unknown','unverified') AND coalesce(resolution,'') NOT IN ('matched','unchanged');
