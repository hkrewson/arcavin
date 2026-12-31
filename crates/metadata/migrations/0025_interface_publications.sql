-- Each release points to a saved version. The current audience is independent
-- of the release log so rolling back cannot reinstate a former audience.
ALTER TABLE metadata.interface_drafts ADD UNIQUE(workspace_id,id);
CREATE TABLE metadata.interface_releases (
 draft_id uuid NOT NULL REFERENCES metadata.interface_drafts(id) ON DELETE CASCADE,
 revision bigint NOT NULL CHECK(revision>0),
 version bigint,
 operation text NOT NULL CHECK(operation IN ('publish','audience','rollback','unpublish')),
 released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(draft_id,revision),
 FOREIGN KEY(draft_id,version) REFERENCES metadata.interface_versions(draft_id,version) ON DELETE CASCADE,
 CHECK ((operation='unpublish')=(version IS NULL))
);
CREATE TABLE metadata.interface_audience (
 workspace_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 principal_id uuid,
 group_id uuid,
 CHECK(num_nonnulls(principal_id,group_id)=1),
 UNIQUE NULLS NOT DISTINCT(draft_id,principal_id,group_id),
 FOREIGN KEY(workspace_id,draft_id) REFERENCES metadata.interface_drafts(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,group_id) REFERENCES metadata.access_groups(workspace_id,id) ON DELETE CASCADE
);
GRANT SELECT,INSERT ON metadata.interface_releases TO arcavin_app;
GRANT SELECT,INSERT,DELETE ON metadata.interface_audience TO arcavin_app;
