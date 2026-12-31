CREATE TABLE metadata.saved_reports (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 principal_id uuid,
 table_id uuid NOT NULL,
 view_id uuid NOT NULL,
 name text NOT NULL,
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
 version bigint NOT NULL CHECK(version > 0),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(table_id,view_id) REFERENCES metadata.saved_views(table_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX report_names ON metadata.saved_reports(workspace_id,view_id,principal_id,lower(name)) NULLS NOT DISTINCT;
CREATE TABLE metadata.report_preferences (
 workspace_id uuid NOT NULL,
 principal_id uuid NOT NULL,
 table_id uuid NOT NULL,
 view_id uuid NOT NULL,
 report_id uuid REFERENCES metadata.saved_reports(id) ON DELETE SET NULL,
 version bigint NOT NULL CHECK(version > 0),
 PRIMARY KEY(workspace_id,principal_id,view_id),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(table_id,view_id) REFERENCES metadata.saved_views(table_id,id) ON DELETE CASCADE
);
GRANT SELECT,INSERT,UPDATE(name,config,version),DELETE ON metadata.saved_reports TO arcavin_app;
GRANT SELECT,INSERT,UPDATE(report_id,version) ON metadata.report_preferences TO arcavin_app;
