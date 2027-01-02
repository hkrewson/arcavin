BEGIN;
-- An earlier archive may predate browser credentials.
DO $$ BEGIN
 IF to_regclass('metadata.pair_snapshot_leases') IS NOT NULL THEN
   DELETE FROM metadata.pair_snapshot_leases;
 END IF;
 -- Quarantine runs before migration. Earlier pair schemas have no due time yet.
 IF to_regclass('metadata.mirror_pairs') IS NOT NULL THEN
   IF EXISTS(SELECT FROM information_schema.columns WHERE table_schema='metadata' AND table_name='mirror_pairs' AND column_name='next_run_at') THEN
     UPDATE metadata.mirror_pairs SET interval_minutes=NULL,next_run_at=NULL,
       schedule_due_at=NULL,schedule_blocked_reason=NULL,missed_intervals=0,version=version+1;
   ELSE
     UPDATE metadata.mirror_pairs SET interval_minutes=NULL,version=version+1;
   END IF;
 END IF;
 IF EXISTS(SELECT FROM information_schema.columns WHERE table_schema='metadata' AND table_name='sync_runs' AND column_name='unchanged_ids') THEN
   UPDATE metadata.sync_runs SET unchanged_ids='{}' WHERE state IN ('queued','extracting','staged');
 END IF;
 IF to_regclass('metadata.destinations') IS NOT NULL THEN
   UPDATE metadata.destinations SET advertised=false,allow_insert=false,allow_update=false,version=version+1;
 END IF;
 IF to_regclass('metadata.automations') IS NOT NULL THEN
   UPDATE metadata.automations SET enabled=false,next_run_at=NULL,version=version+1;
   UPDATE metadata.automation_runs SET state='cancelled',reason='restore_cancelled',finished_at=now() WHERE state='queued';
 END IF;
 IF to_regclass('metadata.publish_controls') IS NOT NULL THEN
   UPDATE metadata.publish_controls SET paused=true,revision=revision+1,changed_at=clock_timestamp();
   UPDATE metadata.publish_deliveries SET resolution='unavailable',check_token=NULL,check_until=NULL WHERE resolution='checking';
 END IF;
 IF to_regclass('metadata.publish_deliveries') IS NOT NULL THEN
   UPDATE metadata.publish_deliveries SET state=CASE WHEN state='issued' THEN 'unknown' ELSE 'cancelled' END,finished_at=now() WHERE state IN ('queued','issued');
 END IF;
 IF to_regclass('metadata.publish_previews') IS NOT NULL THEN
   DELETE FROM metadata.publish_previews;
 END IF;
 IF to_regclass('metadata.preparation_previews') IS NOT NULL THEN
   DELETE FROM metadata.preparation_previews;
 END IF;
 IF EXISTS(SELECT FROM information_schema.columns WHERE table_schema='metadata' AND table_name='automation_runs' AND column_name='delivery') THEN
   UPDATE metadata.automation_runs SET delivery='cancelled',delivery_reason='restore_cancelled',due_at=NULL,delivery_at=now() WHERE delivery IN ('pending','sending','retry');
 END IF;
 IF to_regclass('metadata.accounts') IS NOT NULL THEN
   UPDATE metadata.accounts SET code_hash=NULL,code_until=NULL,password_hash=NULL;
   IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='metadata' AND table_name='accounts' AND column_name='challenge') THEN
     UPDATE metadata.accounts SET otp_seed=NULL,otp_step=NULL,passkey=NULL,recovery_hashes='{}',challenge=NULL,challenge_until=NULL;
   END IF;
   DELETE FROM metadata.login_limits;
 END IF;
END $$;
UPDATE metadata.mirrors SET enabled=false,next_run_at=NULL,version=version+1;
UPDATE metadata.sync_runs SET state='cancelled',error='restore_cancelled',finished_at=now()
 WHERE state IN ('queued','extracting','staged');
DELETE FROM metadata.sync_staging;
UPDATE metadata.agent_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL
 WHERE status IN ('pending','running');
UPDATE metadata.agents SET enrolled_at=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,version=version+1;
UPDATE metadata.calculation_jobs SET lease_token=NULL,lease_until=NULL,available_at=now()
 WHERE completed_generation<generation;
UPDATE metadata.access_tokens SET revoked_at=now() WHERE revoked_at IS NULL;
-- Only the single active human owner of this single-workspace deployment can recover access.
CREATE TEMP TABLE recovery_owner ON COMMIT DROP AS
 SELECT m.workspace_id,m.principal_id FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id
 WHERE role='owner' AND NOT disabled AND kind='human';
DO $$ BEGIN
 IF (SELECT count(*) FROM recovery_owner) <> 1 OR (SELECT count(*) FROM metadata.workspaces) <> 1 THEN
 RAISE EXCEPTION 'Expected a single workspace and one active human owner';
 END IF;
END $$;
WITH issued AS (
 INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,expires_at)
 SELECT gen_random_uuid(),workspace_id,principal_id,'Recovery owner',:'digest',
 ARRAY['workspace_read','workspace_manage','table_read','table_write','table_schema'],now()+interval '7 days'
 FROM recovery_owner RETURNING *
)
INSERT INTO metadata.audit_events(id,workspace_id,actor_id,token_id,event_type,resource_id)
 SELECT gen_random_uuid(),workspace_id,principal_id,id,'workspace.restored',workspace_id FROM issued;
ALTER ROLE arcavin_migrator LOGIN;
ALTER ROLE arcavin_app LOGIN;
COMMIT;
