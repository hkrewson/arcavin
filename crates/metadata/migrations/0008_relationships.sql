CREATE TABLE metadata.occurrences (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 table_id uuid NOT NULL REFERENCES metadata.catalog_tables(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 x integer NOT NULL DEFAULT 0 CHECK(abs(x::bigint)<=100000), y integer NOT NULL DEFAULT 0 CHECK(abs(y::bigint)<=100000),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(workspace_id,name)
);
CREATE TABLE metadata.relationships (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 parent_occurrence uuid NOT NULL REFERENCES metadata.occurrences(id), child_occurrence uuid NOT NULL REFERENCES metadata.occurrences(id),
 parent_table uuid NOT NULL REFERENCES metadata.catalog_tables(id), child_table uuid NOT NULL REFERENCES metadata.catalog_tables(id),
 kind text NOT NULL CHECK(kind IN('native','platform')), child_field uuid REFERENCES metadata.catalog_fields(id),
 version bigint NOT NULL DEFAULT 1,
 CHECK(parent_occurrence<>child_occurrence), CHECK((kind='native')=(child_field IS NOT NULL)), UNIQUE(workspace_id,name)
);
CREATE UNIQUE INDEX native_field_relationship ON metadata.relationships(child_field) WHERE kind='native';
CREATE TABLE metadata.platform_links (
 relationship_id uuid NOT NULL REFERENCES metadata.relationships(id), parent_record uuid NOT NULL, child_record uuid NOT NULL,
 PRIMARY KEY(relationship_id,child_record)
);
CREATE INDEX platform_link_parent ON metadata.platform_links(relationship_id,parent_record,child_record);
GRANT SELECT,INSERT ON metadata.occurrences,metadata.relationships,metadata.platform_links TO arcavin_app;
GRANT UPDATE(name,x,y,version) ON metadata.occurrences TO arcavin_app;
GRANT DELETE ON metadata.platform_links TO arcavin_app;

-- Narrow DDL capability: catalog UUIDs only, managed local tables, UUID child -> intrinsic unique parent ID.
CREATE FUNCTION metadata.provision_relationship(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r record;
BEGIN
 SELECT rel.* INTO STRICT r FROM metadata.relationships rel
 JOIN metadata.catalog_tables p ON p.id=rel.parent_table AND p.workspace_id=rel.workspace_id AND p.storage_kind='managed'
 JOIN metadata.catalog_tables c ON c.id=rel.child_table AND c.workspace_id=rel.workspace_id AND c.storage_kind='managed'
 JOIN metadata.catalog_fields f ON f.id=rel.child_field AND f.table_id=c.id AND f.kind='uuid' AND f.source_column IS NULL
 WHERE rel.id=target AND rel.kind='native'
 AND NOT EXISTS(SELECT 1 FROM metadata.mirrors m WHERE m.table_id IN(p.id,c.id));
 EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES workspace.%I(id) ON DELETE RESTRICT ON UPDATE RESTRICT',
 't_'||replace(r.child_table::text,'-',''),'rel_'||replace(r.id::text,'-',''),
 'f_'||replace(r.child_field::text,'-',''),'t_'||replace(r.parent_table::text,'-',''));
 EXECUTE format('CREATE INDEX %I ON workspace.%I (%I)', 'rel_idx_'||replace(r.id::text,'-',''),
 't_'||replace(r.child_table::text,'-',''),'f_'||replace(r.child_field::text,'-',''));
END $$;
REVOKE ALL ON FUNCTION metadata.provision_relationship(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.provision_relationship(uuid) TO arcavin_app;
