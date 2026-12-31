CREATE TABLE metadata.access_groups (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
);
CREATE TABLE metadata.group_members (
 workspace_id uuid NOT NULL, group_id uuid NOT NULL, principal_id uuid NOT NULL,
 PRIMARY KEY(group_id,principal_id),
 FOREIGN KEY(workspace_id,group_id) REFERENCES metadata.access_groups(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships
);
CREATE INDEX members_by_principal ON metadata.group_members(workspace_id,principal_id);
CREATE TABLE metadata.saved_views (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, table_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 fields uuid[] NOT NULL CHECK(cardinality(fields) BETWEEN 1 AND 500),
 UNIQUE(workspace_id,name), UNIQUE(table_id,id),
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id)
);
ALTER TABLE metadata.catalog_fields ADD UNIQUE(table_id,id);
CREATE TABLE metadata.access_rules (
 workspace_id uuid NOT NULL, table_id uuid NOT NULL, field_id uuid, view_id uuid,
 principal_id uuid, group_id uuid,
 level integer NOT NULL CHECK(level BETWEEN 0 AND 2),
 CHECK(num_nonnulls(principal_id,group_id)=1),
 CHECK(num_nonnulls(field_id,view_id)<=1),
 CHECK(principal_id IS NULL OR field_id IS NOT NULL OR view_id IS NOT NULL),
 UNIQUE NULLS NOT DISTINCT(table_id,field_id,view_id,principal_id,group_id),
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id),
 FOREIGN KEY(table_id,field_id) REFERENCES metadata.catalog_fields(table_id,id) ON DELETE CASCADE,
 FOREIGN KEY(table_id,view_id) REFERENCES metadata.saved_views(table_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships,
 FOREIGN KEY(workspace_id,group_id) REFERENCES metadata.access_groups(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX rules_by_group ON metadata.access_rules(workspace_id,group_id);
CREATE INDEX rules_by_person ON metadata.access_rules(workspace_id,principal_id);
-- Direct table grants retain their original API and storage.
CREATE VIEW metadata.all_rules AS
 SELECT workspace_id,table_id,field_id,view_id,principal_id,group_id,level FROM metadata.access_rules
 UNION ALL
 SELECT workspace_id,table_id,NULL,NULL,principal_id,NULL,
 CASE WHEN NOT ('table_read'=ANY(actions)) THEN 0 WHEN 'table_write'=ANY(actions) THEN 2 ELSE 1 END
 FROM metadata.table_grants;
-- A direct rule replaces group defaults at the same resource. Group conflicts use the lower level.
CREATE FUNCTION metadata.acl_for(w uuid,p uuid)
 RETURNS TABLE(table_id uuid,field_id uuid,view_id uuid,level integer)
 LANGUAGE sql STABLE AS $$
 SELECT r.table_id,r.field_id,r.view_id,
 coalesce(min(r.level) FILTER(WHERE r.principal_id=p),min(r.level))
 FROM metadata.all_rules r WHERE r.workspace_id=w AND
 (r.principal_id=p OR r.group_id IN (SELECT g.group_id FROM metadata.group_members g WHERE g.workspace_id=w AND g.principal_id=p))
 GROUP BY r.table_id,r.field_id,r.view_id
$$;
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.access_groups,metadata.group_members,metadata.saved_views,metadata.access_rules TO arcavin_app;
GRANT SELECT ON metadata.all_rules TO arcavin_app;
GRANT DELETE ON metadata.table_grants TO arcavin_app;
REVOKE ALL ON FUNCTION metadata.acl_for(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.acl_for(uuid,uuid) TO arcavin_app;
ALTER TABLE metadata.workspaces ADD COLUMN access_version bigint NOT NULL DEFAULT 1;
GRANT UPDATE(access_version) ON metadata.workspaces TO arcavin_app;
