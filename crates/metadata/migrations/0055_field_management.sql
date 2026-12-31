ALTER TABLE metadata.catalog_fields
 ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description)<=280),
 ADD COLUMN option_colors text[] NOT NULL DEFAULT '{}';
GRANT UPDATE(description,option_colors) ON metadata.catalog_fields TO arcavin_app;

-- Drop only local stored columns. Dependencies with foreign keys also block removal.
CREATE FUNCTION metadata.remove_local_field(target uuid, parent uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE field record; relation_name text; in_use boolean;
BEGIN
 SELECT f.* INTO STRICT field FROM metadata.catalog_fields f JOIN metadata.catalog_tables t ON t.id=f.table_id
 WHERE f.id=target AND f.table_id=parent AND t.storage_kind='managed' FOR UPDATE OF f,t;
 IF field.source_column IS NOT NULL OR field.kind IN ('formula','lookup','rollup','linked_record','count')
 OR EXISTS(SELECT FROM metadata.access_rules WHERE field_id=target)
 OR EXISTS(SELECT FROM metadata.saved_views WHERE target=ANY(fields) OR display_field=target OR layout::text LIKE '%'||target::text||'%')
 THEN RAISE EXCEPTION 'Protected field' USING ERRCODE='23503'; END IF;
 FOREACH relation_name IN ARRAY ARRAY['saved_reports','automations','interface_drafts','interface_versions','publish_mappings','board_layouts'] LOOP
   EXECUTE format('SELECT EXISTS(SELECT FROM metadata.%I r WHERE to_jsonb(r)::text LIKE $1)',relation_name) INTO in_use USING '%'||target::text||'%';
   IF in_use THEN RAISE EXCEPTION 'Field in use' USING ERRCODE='23503'; END IF;
 END LOOP;
 EXECUTE format('ALTER TABLE workspace.%I DROP COLUMN %I','t_'||replace(parent::text,'-',''),'f_'||replace(target::text,'-',''));
 DELETE FROM metadata.catalog_fields WHERE id=target;
 UPDATE metadata.catalog_fields SET position=position+1000 WHERE table_id=parent;
 UPDATE metadata.catalog_fields f SET position=p.n FROM
   (SELECT id,(row_number() OVER (ORDER BY position)-1)::int n FROM metadata.catalog_fields WHERE table_id=parent) p WHERE f.id=p.id;
END $$;
REVOKE ALL ON FUNCTION metadata.remove_local_field(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.remove_local_field(uuid,uuid) TO arcavin_app;
