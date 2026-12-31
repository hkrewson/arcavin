-- A null principal identifies the shared layout. A null layout records a reset.
CREATE TABLE metadata.board_layouts (
 workspace_id uuid NOT NULL,
 principal_id uuid,
 table_id uuid NOT NULL,
 view_id uuid NOT NULL,
 version bigint NOT NULL CHECK(version > 0),
 layout jsonb CHECK(jsonb_typeof(layout)='object'),
 UNIQUE NULLS NOT DISTINCT (workspace_id,principal_id,view_id),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(table_id,view_id) REFERENCES metadata.saved_views(table_id,id) ON DELETE CASCADE
);
GRANT SELECT,INSERT,UPDATE(layout,version) ON metadata.board_layouts TO arcavin_app;
