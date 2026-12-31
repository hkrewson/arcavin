CREATE TABLE metadata.grid_layouts (
 workspace_id uuid NOT NULL,
 principal_id uuid NOT NULL,
 table_id uuid NOT NULL,
 view_id uuid,
 version bigint NOT NULL CHECK(version > 0),
 columns jsonb NOT NULL CHECK(jsonb_typeof(columns)='array'),
 UNIQUE NULLS NOT DISTINCT (workspace_id,principal_id,table_id,view_id),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(table_id,view_id) REFERENCES metadata.saved_views(table_id,id) ON DELETE CASCADE
);
GRANT SELECT,INSERT,UPDATE(columns,version) ON metadata.grid_layouts TO arcavin_app;
