ALTER TABLE metadata.relationships ADD COLUMN description text NOT NULL DEFAULT '' CHECK(length(description)<=280);
GRANT UPDATE(name,description,version) ON metadata.relationships TO arcavin_app;
CREATE FUNCTION metadata.remove_related_field(target uuid, parent uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE field record; relation_name text; in_use boolean;
BEGIN
 SELECT f.* INTO STRICT field FROM metadata.catalog_fields f JOIN metadata.catalog_tables t ON t.id=f.table_id
 WHERE f.id=target AND f.table_id=parent AND t.storage_kind='managed' FOR UPDATE OF f,t;
 IF field.source_column IS NOT NULL OR field.kind NOT IN ('lookup','rollup','linked_record','count')
 OR EXISTS(SELECT FROM metadata.access_rules WHERE field_id=target)
 OR EXISTS(SELECT FROM metadata.saved_views WHERE target=ANY(fields) OR display_field=target OR layout::text LIKE '%'||target::text||'%')
 THEN RAISE EXCEPTION 'Protected field' USING ERRCODE='23503'; END IF;
 FOREACH relation_name IN ARRAY ARRAY['saved_reports','automations','interface_drafts','interface_versions','publish_mappings','board_layouts'] LOOP
   EXECUTE format('SELECT EXISTS(SELECT FROM metadata.%I r WHERE to_jsonb(r)::text LIKE $1)',relation_name) INTO in_use USING '%'||target::text||'%';
   IF in_use THEN RAISE EXCEPTION 'Field in use' USING ERRCODE='23503'; END IF;
 END LOOP;
 DELETE FROM metadata.related_fields WHERE field_id=target AND table_id=parent;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing related field' USING ERRCODE='23503'; END IF;
 DELETE FROM metadata.catalog_fields WHERE id=target;
 UPDATE metadata.catalog_fields SET position=position+1000 WHERE table_id=parent;
 UPDATE metadata.catalog_fields f SET position=p.n FROM
   (SELECT id,(row_number() OVER (ORDER BY position)-1)::int n FROM metadata.catalog_fields WHERE table_id=parent) p WHERE f.id=p.id;
END $$;
REVOKE ALL ON FUNCTION metadata.remove_related_field(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.remove_related_field(uuid,uuid) TO arcavin_app;

-- Only a local relationship can release its own constraint and supporting index.
CREATE FUNCTION metadata.disconnect_relationship(target uuid, ws uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r record; object_name text; r_in_use boolean;
BEGIN
 SELECT * INTO STRICT r FROM metadata.relationships WHERE id=target AND workspace_id=ws AND mirror_child_field IS NULL AND mirror_parent_field IS NULL FOR UPDATE;
 FOREACH object_name IN ARRAY ARRAY['saved_reports','automations','interface_drafts','interface_versions','publish_mappings','board_layouts','saved_views'] LOOP
   IF EXISTS (SELECT 1 FROM metadata.related_fields WHERE relationship_id=target) THEN RAISE EXCEPTION 'Related fields remain' USING ERRCODE='23503'; END IF;
   EXECUTE format('SELECT EXISTS(SELECT FROM metadata.%I x WHERE to_jsonb(x)::text LIKE $1)',object_name) INTO STRICT r_in_use USING '%'||target::text||'%';
   IF r_in_use THEN RAISE EXCEPTION 'Relationship in use' USING ERRCODE='23503'; END IF;
 END LOOP;
 IF r.kind='native' THEN
   EXECUTE format('ALTER TABLE workspace.%I DROP CONSTRAINT %I','t_'||replace(r.child_table::text,'-',''),'rel_'||replace(target::text,'-',''));
   EXECUTE format('DROP INDEX workspace.%I','rel_idx_'||replace(target::text,'-',''));
 END IF;
 DELETE FROM metadata.platform_links WHERE relationship_id=target;
 DELETE FROM metadata.relationships WHERE id=target;
END $$;
REVOKE ALL ON FUNCTION metadata.disconnect_relationship(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.disconnect_relationship(uuid,uuid) TO arcavin_app;
