-- Private drafts follow the lifecycle of their saved view. Only version metadata
-- and field references are stored, never the underlying records.
ALTER TABLE metadata.saved_views ADD UNIQUE(workspace_id,id);
CREATE TABLE metadata.interface_drafts (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 principal_id uuid NOT NULL,
 view_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 version bigint NOT NULL CHECK(version>0),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 FOREIGN KEY(workspace_id,view_id) REFERENCES metadata.saved_views(workspace_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX interface_names ON metadata.interface_drafts(workspace_id,principal_id,view_id,lower(name));
CREATE TABLE metadata.interface_versions (
 draft_id uuid NOT NULL REFERENCES metadata.interface_drafts(id) ON DELETE CASCADE,
 version bigint NOT NULL CHECK(version>0),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 layout jsonb NOT NULL CHECK(jsonb_typeof(layout)='object'),
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(draft_id,version)
);
GRANT SELECT,INSERT,UPDATE(name,version) ON metadata.interface_drafts TO arcavin_app;
GRANT SELECT,INSERT ON metadata.interface_versions TO arcavin_app;
