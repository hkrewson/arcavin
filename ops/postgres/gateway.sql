-- Apply as the database operator after migration. The gateway never inherits
-- the application role or receives default privileges on new tables.
BEGIN;
GRANT USAGE ON SCHEMA metadata, workspace TO arcavin_gateway;
GRANT SELECT(id,access_version) ON metadata.workspaces TO arcavin_gateway;
GRANT SELECT ON metadata._sqlx_migrations, metadata.agents, metadata.sources,
 metadata.agent_jobs, metadata.mirrors, metadata.mirror_records, metadata.pair_runs,
 metadata.mirror_pairs, metadata.sync_runs, metadata.sync_attempts, metadata.sync_batches,
 metadata.destinations, metadata.publish_previews, metadata.publish_mappings,
 metadata.publish_reviews, metadata.publish_deliveries, metadata.publish_controls,
 metadata.catalog_tables, metadata.catalog_fields, metadata.calculation_jobs,
 metadata.all_rules, metadata.group_members TO arcavin_gateway;
GRANT SELECT(id,workspace_id,principal_id,scopes,table_ids,expires_at,revoked_at,schedule_table,session_seen)
 ON metadata.access_tokens TO arcavin_gateway;
GRANT SELECT(id,kind,disabled,display_name) ON metadata.principals TO arcavin_gateway;
GRANT SELECT(workspace_id,principal_id,role) ON metadata.memberships TO arcavin_gateway;
GRANT EXECUTE ON FUNCTION metadata.acl_for(uuid,uuid) TO arcavin_gateway;
GRANT UPDATE(enrolled_at,last_seen_at,enrollment_hash,version,transfer_version,snapshot_connectors,
 incremental_transfer,pair_snapshot_v1,pair_offer_at) ON metadata.agents TO arcavin_gateway;
GRANT INSERT, UPDATE(enabled,registration,version,max_age_minutes,file_modified_at)
 ON metadata.sources TO arcavin_gateway;
GRANT DELETE, UPDATE(status,lease_token,lease_until,attempts,result) ON metadata.agent_jobs TO arcavin_gateway;
GRANT INSERT,SELECT(id,workspace_id,event_type,resource_id,data) ON metadata.audit_events TO arcavin_gateway;
GRANT INSERT ON metadata.outbox,metadata.sync_batches,metadata.sync_staging TO arcavin_gateway;
GRANT UPDATE(last_error,next_run_at,schedule_due_at,schedule_blocked_reason,missed_intervals) ON metadata.mirrors TO arcavin_gateway;
GRANT DELETE ON metadata.sync_staging TO arcavin_gateway;
GRANT SELECT(run_id,attempt_id,record_id,source_bytes,source_hash,unchanged) ON metadata.sync_staging TO arcavin_gateway;
GRANT UPDATE, DELETE ON metadata.sync_attempts TO arcavin_gateway;
GRANT UPDATE(state,unchanged_ids,error,finished_at,snapshot_schema,captured_at,source_snapshot,record_count,transfer_finish_hash,transfer_plan)
 ON metadata.sync_runs TO arcavin_gateway;
GRANT INSERT(id,agent_id,workspace_id,alias,offer),UPDATE(advertised,offer,allow_insert,allow_update,version)
 ON metadata.destinations TO arcavin_gateway;
GRANT UPDATE(changed_at,revision), INSERT(workspace_id,relation_digest,paused,revision,changed_at) ON metadata.publish_controls TO arcavin_gateway;
GRANT UPDATE(result,compared_at,token,leased_until) ON metadata.publish_previews TO arcavin_gateway;
GRANT UPDATE(state,evidence,issued_at,finished_at,resolution,checked_at,check_token,check_until)
 ON metadata.publish_deliveries TO arcavin_gateway;

-- A failed sync records a table event and invalidates its calculation cache.
GRANT SELECT(id,workspace_id,scope,table_id,dataset_id) ON metadata.variables TO arcavin_gateway;
GRANT SELECT(target_table,table_id) ON metadata.related_fields TO arcavin_gateway;
GRANT INSERT(table_id),UPDATE(generation,cursor_id,lease_token,lease_until,attempts,available_at,last_error,updated_at)
 ON metadata.calculation_jobs TO arcavin_gateway;
GRANT SELECT(id),UPDATE(processed_at) ON metadata.outbox TO arcavin_gateway;

SET LOCAL ROLE arcavin_migrator;
-- PostgreSQL row locks require UPDATE on at least one column. Give the
-- gateway a null-only column rather than permission to edit identity data.
DO $$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['workspaces','access_tokens','memberships','principals','mirrors',
   'catalog_tables','calculation_jobs','publish_controls','publish_mappings'] LOOP
   EXECUTE format('ALTER TABLE metadata.%I ADD COLUMN IF NOT EXISTS gateway_lock boolean CHECK (gateway_lock IS NULL)',rel);
   EXECUTE format('GRANT UPDATE(gateway_lock) ON metadata.%I TO arcavin_gateway',rel);
 END LOOP;
END $$;

-- A queued publish must re-read the mapped projection to verify approval.
-- Refresh column grants when a mapping changes. Never allow arbitrary SQL,
-- unmapped table data, or any mutation of the managed records.
CREATE OR REPLACE FUNCTION metadata.gateway_projection(t uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rel text := 't_'||replace(t::text,'-',''); cols text;
BEGIN
 IF t IS NULL OR to_regclass(format('workspace.%I',rel)) IS NULL THEN RETURN; END IF;
 SELECT string_agg(quote_ident(attname),',') INTO cols FROM pg_attribute
 WHERE attrelid=to_regclass(format('workspace.%I',rel)) AND attnum>0 AND NOT attisdropped;
 EXECUTE format('REVOKE SELECT (%s) ON workspace.%I FROM arcavin_gateway',cols,rel);
 SELECT string_agg(DISTINCT quote_ident('f_'||replace((f->>'field_id')::uuid::text,'-','')),',')
 INTO cols FROM metadata.publish_mappings m CROSS JOIN LATERAL jsonb_array_elements(m.definition->'fields') f
 WHERE m.active AND (m.definition->>'table_id')::uuid=t AND f->>'field_id' IS NOT NULL;
 IF cols IS NOT NULL THEN
   EXECUTE format('GRANT SELECT (id,revision,%s) ON workspace.%I TO arcavin_gateway',cols,rel);
 END IF;
END $$;
REVOKE ALL ON FUNCTION metadata.gateway_projection(uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION metadata.refresh_gateway_projection() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN PERFORM metadata.gateway_projection((OLD.definition->>'table_id')::uuid); END IF;
 IF TG_OP <> 'DELETE' THEN PERFORM metadata.gateway_projection((NEW.definition->>'table_id')::uuid); END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION metadata.refresh_gateway_projection() FROM PUBLIC;
CREATE OR REPLACE TRIGGER gateway_projection AFTER INSERT OR UPDATE OR DELETE ON metadata.publish_mappings
 FOR EACH ROW EXECUTE FUNCTION metadata.refresh_gateway_projection();
SELECT metadata.gateway_projection(t) FROM (
 SELECT DISTINCT (definition->>'table_id')::uuid t FROM metadata.publish_mappings WHERE active
) mapped;
COMMIT;
