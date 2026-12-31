-- Synthetic interrupted import for the recovery rehearsal, with one prior publication.
DO $$
DECLARE
 t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
 j uuid:=gen_random_uuid(); old_run uuid:=gen_random_uuid(); pending uuid:=gen_random_uuid();
 who metadata.access_tokens%ROWTYPE;
BEGIN
 SELECT * INTO STRICT who FROM metadata.access_tokens;
 INSERT INTO metadata.agents(id,workspace_id,name,certificate_sha256,enrolled_at)
 VALUES(a,who.workspace_id,'Remote',repeat('a',64),now());
 INSERT INTO metadata.sources(id,workspace_id,agent_id,name,local_name)
 VALUES(s,who.workspace_id,a,'Inventory','inventory');
 INSERT INTO metadata.catalog_tables(id,workspace_id,name,storage_kind,dataset_id)
 VALUES(t,who.workspace_id,'Warehouse','managed',who.workspace_id);
 INSERT INTO metadata.calculation_jobs(table_id) VALUES(t) ON CONFLICT DO NOTHING;
 PERFORM metadata.provision_managed_table(t);
 WITH rule AS (
   INSERT INTO metadata.automations(id,workspace_id,principal_id,table_id,name,version,trigger_kind,conditions,enabled,interval_minutes,next_run_at,script)
   VALUES(gen_random_uuid(),who.workspace_id,who.principal_id,t,'Scheduled check',1,'interval','[]',true,60,now(),
     '{"source":"return String(ctx.records.length)","read_fields":[],"write_fields":[],"dry_run":false}')
   RETURNING id
 )
 INSERT INTO metadata.automation_runs(automation_id,version,origin) SELECT id,1,'manual' FROM rule;
 -- Include each nonterminal delivery state in the archive. This route has no receiver.
 WITH hook AS (
   INSERT INTO metadata.automations(id,workspace_id,principal_id,table_id,name,version,trigger_kind,conditions,enabled,webhook)
   VALUES(gen_random_uuid(),who.workspace_id,who.principal_id,t,'Notification check',1,'manual','[]',true,
     '{"destination":"fixture","secret_ref":"fixture-key","max_attempts":3}') RETURNING id
 )
 INSERT INTO metadata.automation_runs(automation_id,version,origin,state,finished_at,delivery,due_at,attempts)
 SELECT id,1,'manual','matched',now(),phase,now(),attempt FROM hook
 CROSS JOIN (VALUES ('pending',0),('sending',1),('retry',1)) AS fixture(phase,attempt);
 INSERT INTO metadata.mirrors(table_id,workspace_id,source_id,source_table,interval_minutes,next_run_at,principal_id,token_id,published_run_id,published_at)
 VALUES(t,who.workspace_id,s,'{"schema":"public","table":"inventory"}',15,now(),who.principal_id,who.id,old_run,now());
 INSERT INTO metadata.agent_jobs(id,workspace_id,source_id,request_id,actor_id,token_id,operation,status)
 VALUES(j,who.workspace_id,s,gen_random_uuid(),who.principal_id,who.id,'{"operation":"discover"}','running');
 INSERT INTO metadata.sync_runs(id,table_id,definition_version,source_version,agent_version,principal_id,token_id,state,record_count)
 VALUES(old_run,t,1,1,1,who.principal_id,who.id,'published',1),(pending,t,1,1,1,who.principal_id,who.id,'staged',1);
 EXECUTE format('INSERT INTO workspace.%I(id) VALUES ($1)','t_'||replace(t::text,'-','')) USING j;
 INSERT INTO metadata.mirror_records VALUES(t,j,false,old_run,now());
 INSERT INTO metadata.sync_staging VALUES(pending,gen_random_uuid(),'{}');
 UPDATE metadata.calculation_jobs SET generation=generation+1,lease_token=gen_random_uuid(),lease_until=now()+interval '1 day';
END $$;
