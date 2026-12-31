-- One attempt per reviewed snapshot. Never reclaim an issued write.
CREATE TABLE metadata.publish_deliveries (
 preview_id uuid PRIMARY KEY,
 destination_id uuid NOT NULL REFERENCES metadata.destinations(id),
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 relation_digest text NOT NULL,
 principal_id uuid NOT NULL,
 token_id uuid NOT NULL,
 digest text NOT NULL,
 dispatch_token uuid NOT NULL UNIQUE,
 state text NOT NULL CHECK(state IN ('queued','issued','cancelled','failed','verified','conflict','unknown','unverified')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 deadline timestamptz NOT NULL,
 issued_at timestamptz,
 finished_at timestamptz
);
CREATE UNIQUE INDEX one_delivery ON metadata.publish_deliveries(workspace_id,relation_digest)
 WHERE state IN ('queued','issued','unknown','unverified');
CREATE INDEX delivery_history ON metadata.publish_deliveries(destination_id,created_at DESC);
GRANT SELECT,INSERT,UPDATE(state,issued_at,finished_at) ON metadata.publish_deliveries TO arcavin_app;
