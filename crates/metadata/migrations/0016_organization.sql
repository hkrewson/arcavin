ALTER TABLE metadata.datasets ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK(version > 0);
GRANT UPDATE(name,version) ON metadata.datasets TO arcavin_app;
GRANT UPDATE(dataset_id) ON metadata.catalog_tables TO arcavin_app;

CREATE TABLE metadata.table_favorites (
 workspace_id uuid NOT NULL,
 principal_id uuid NOT NULL,
 table_id uuid NOT NULL,
 PRIMARY KEY(workspace_id,principal_id,table_id),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE
);
GRANT SELECT,INSERT,DELETE ON metadata.table_favorites TO arcavin_app;
