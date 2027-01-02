-- Offline operator action. Stop writers first. Require the incident owner's UUID.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE target uuid := current_setting('arcavin.incident_owner')::uuid;
        ws uuid;
        owner_id uuid;
BEGIN
 SELECT m.workspace_id,m.principal_id INTO STRICT ws,owner_id
 FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id
 WHERE m.role='owner' AND p.kind='human' AND NOT p.disabled FOR UPDATE;
 IF target IS DISTINCT FROM owner_id THEN RAISE EXCEPTION 'Owner mismatch'; END IF;

 UPDATE metadata.accounts SET password_hash=NULL,code_hash=NULL,code_until=NULL,
   otp_seed=NULL,otp_step=NULL,passkey=NULL,recovery_hashes='{}',challenge=NULL,challenge_until=NULL
 WHERE principal_id=target;
 UPDATE metadata.access_tokens SET revoked_at=now()
 WHERE principal_id=target AND revoked_at IS NULL;
 UPDATE metadata.automations SET enabled=false,next_run_at=NULL,version=version+1
 WHERE principal_id=target AND enabled;
 UPDATE metadata.automation_runs r SET state='cancelled',reason='owner_contained',finished_at=now()
 FROM metadata.automations a WHERE r.automation_id=a.id AND a.principal_id=target AND r.state='queued';
 UPDATE metadata.automation_runs r SET delivery='cancelled',delivery_reason='owner_contained',
   due_at=NULL,delivery_at=now()
 FROM metadata.automations a WHERE r.automation_id=a.id AND a.principal_id=target
 AND r.delivery IN ('pending','sending','retry');
 INSERT INTO metadata.audit_events(id,workspace_id,event_type,resource_id)
 VALUES(gen_random_uuid(),ws,'account.owner_contained',target);
END $$;
COMMIT;
