-- Synthetic history for the isolated restore rehearsal. No external endpoint exists.
DO $$
DECLARE
 who metadata.access_tokens%ROWTYPE;
 agent uuid;
 phase text;
 dest uuid;
 preview uuid;
 relation text;
BEGIN
 SELECT * INTO STRICT who FROM metadata.access_tokens;
 SELECT id INTO STRICT agent FROM metadata.agents WHERE name='Remote';
 FOREACH phase IN ARRAY ARRAY['queued','issued','unknown','verified'] LOOP
   dest := gen_random_uuid();
   preview := gen_random_uuid();
   relation := replace(dest::text,'-','') || replace(preview::text,'-','');
   INSERT INTO metadata.destinations(id,workspace_id,agent_id,alias,offer,allow_insert,allow_update)
   VALUES(dest,who.workspace_id,agent,phase,jsonb_build_object(
     'alias',phase,'pilot',true,'verified',true,'insert',true,'update',true,
     'table',jsonb_build_object('schema','reporting','table',phase),
     'relation_digest',relation,'target_digest',relation) ||
     CASE phase
       WHEN 'issued' THEN jsonb_build_object('connector','mysql','schema_digest',relation)
       WHEN 'unknown' THEN jsonb_build_object('connector','sqlite','schema_digest',relation,
         'table',jsonb_build_object('schema','main','table',phase))
       ELSE '{}'::jsonb
     END,true,true);
   INSERT INTO metadata.publish_controls(workspace_id,relation_digest,paused,revision)
   VALUES(who.workspace_id,relation,false,1);
   INSERT INTO metadata.publish_mappings(destination_id,workspace_id,version,relation_digest,definition,checked_rows)
   VALUES(dest,who.workspace_id,1,relation,'{}',1);
   INSERT INTO metadata.publish_previews(destination_id,mapping_version,destination_version,id,token,fingerprint,request)
   VALUES(dest,1,1,preview,gen_random_uuid(),relation,'{}');
   INSERT INTO metadata.publish_reviews(destination_id,mapping_version,preview_id,digest,decision,principal_id,token_id,actor_name,expires_at,counts)
   VALUES(dest,1,preview,relation,'approved',who.principal_id,who.id,'Reviewer',now()+interval '10 minutes','{}');
   INSERT INTO metadata.publish_deliveries(preview_id,destination_id,workspace_id,relation_digest,principal_id,token_id,digest,dispatch_token,state,deadline,issued_at,finished_at,evidence)
   VALUES(preview,dest,who.workspace_id,relation,who.principal_id,who.id,relation,gen_random_uuid(),phase,
     now()+interval '1 minute',CASE WHEN phase <> 'queued' THEN now() END,
     CASE WHEN phase IN ('unknown','verified') THEN now() END,
     CASE WHEN phase IN ('unknown','issued') THEN '{"keys":["A"]}'::jsonb END);
 END LOOP;
 UPDATE metadata.publish_deliveries SET resolution='checking',check_token=gen_random_uuid(),
   check_until=now()+interval '1 minute' WHERE state='unknown';
END $$;
