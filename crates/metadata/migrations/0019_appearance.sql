-- Each catalog is either private to a member or shared by a workspace.
CREATE SEQUENCE metadata.appearance_version;
CREATE TABLE metadata.themes (
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 principal_id uuid,
 theme_id text NOT NULL,
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object' AND definition->>'id'=theme_id),
 version bigint NOT NULL DEFAULT nextval('metadata.appearance_version'),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 UNIQUE NULLS NOT DISTINCT(workspace_id,principal_id,theme_id),
 CHECK ((principal_id IS NULL) = (theme_id LIKE 'shared-%'))
);
CREATE TABLE metadata.theme_history (
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 principal_id uuid,
 theme_id text NOT NULL,
 version bigint PRIMARY KEY,
 definition jsonb NOT NULL,
 archived_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX theme_history_lookup ON metadata.theme_history(workspace_id,principal_id,theme_id,version DESC);
CREATE TABLE metadata.appearance (
 workspace_id uuid REFERENCES metadata.workspaces(id),
 principal_id uuid,
 theme_id text,
 mode text CHECK(mode IN ('light','dark','system')),
 density text CHECK(density IN ('compact','standard','comfortable')),
 version bigint NOT NULL DEFAULT nextval('metadata.appearance_version'),
 CHECK(principal_id IS NULL OR workspace_id IS NOT NULL),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 UNIQUE NULLS NOT DISTINCT(workspace_id,principal_id)
);
GRANT USAGE ON SEQUENCE metadata.appearance_version TO arcavin_app;
GRANT SELECT,INSERT ON metadata.theme_history TO arcavin_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.themes TO arcavin_app;
GRANT SELECT,INSERT,UPDATE ON metadata.appearance TO arcavin_app;
