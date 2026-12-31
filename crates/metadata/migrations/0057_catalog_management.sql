ALTER TABLE metadata.datasets
 ADD COLUMN archived boolean NOT NULL DEFAULT false,
 ADD COLUMN description text NOT NULL DEFAULT '' CHECK(length(description)<=280),
 ADD CHECK (NOT archived OR id<>workspace_id);
ALTER TABLE metadata.catalog_tables
 ADD COLUMN archived boolean NOT NULL DEFAULT false,
 ADD COLUMN description text NOT NULL DEFAULT '' CHECK(length(description)<=280);
GRANT UPDATE(archived,description) ON metadata.datasets,metadata.catalog_tables TO arcavin_app;

-- Only archived managed tables can be dropped. Foreign keys and dependent objects
-- abort the entire transaction. Identifiers are derived from locked catalog IDs.
CREATE FUNCTION metadata.purge_archived(ws uuid,target uuid,is_folder boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF is_folder THEN
  IF EXISTS(SELECT FROM metadata.catalog_tables WHERE dataset_id=target)
   OR EXISTS(SELECT FROM metadata.variables WHERE dataset_id=target)
  THEN RAISE EXCEPTION 'Dataset not empty' USING ERRCODE='23503'; END IF;
  DELETE FROM metadata.datasets WHERE id=target AND workspace_id=ws AND archived AND id<>ws;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dataset unavailable' USING ERRCODE='23503'; END IF;
  RETURN;
 END IF;
 PERFORM 1 FROM metadata.catalog_tables WHERE workspace_id=ws AND id=target AND archived AND storage_kind='managed' FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM metadata.mirrors WHERE table_id=target)
 OR EXISTS(SELECT FROM metadata.saved_views WHERE table_id=target)
 OR EXISTS(SELECT FROM metadata.catalog_fields WHERE table_id=target AND kind IN ('formula','lookup','linked_record','count','rollup'))
 OR EXISTS(SELECT FROM metadata.automations WHERE to_jsonb(automations)::text LIKE '%'||target::text||'%')
 OR EXISTS(SELECT FROM metadata.interface_versions WHERE to_jsonb(interface_versions)::text LIKE '%'||target::text||'%')
 OR EXISTS(SELECT FROM metadata.interface_drafts WHERE to_jsonb(interface_drafts)::text LIKE '%'||target::text||'%')
 THEN RAISE EXCEPTION 'Table protected' USING ERRCODE='23503'; END IF;
 DELETE FROM metadata.calculated_records WHERE table_id=target;
 DELETE FROM metadata.calculation_jobs WHERE table_id=target;
 DELETE FROM metadata.catalog_fields WHERE table_id=target;
 DELETE FROM metadata.catalog_tables WHERE id=target AND workspace_id=ws;
 EXECUTE format('DROP TABLE workspace.%I','t_'||replace(target::text,'-',''));
END $$;
REVOKE ALL ON FUNCTION metadata.purge_archived(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.purge_archived(uuid,uuid,boolean) TO arcavin_app;
