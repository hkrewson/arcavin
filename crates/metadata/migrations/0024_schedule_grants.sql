-- Internal grants have no secret. The marker cannot match a hexadecimal token digest.
ALTER TABLE metadata.access_tokens ADD COLUMN schedule_table uuid REFERENCES metadata.catalog_tables(id),
 ADD CONSTRAINT internal_schedule CHECK (schedule_table IS NULL OR
 (session_seen IS NULL AND token_hash='schedule:'||rpad(id::text,55,'-')
 AND scopes=ARRAY['workspace_manage','table_schema','table_read']::text[] AND table_ids IS NULL));

CREATE FUNCTION metadata.bind_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE grant_id uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   UPDATE metadata.access_tokens SET revoked_at=clock_timestamp()
     WHERE id=OLD.token_id AND schedule_table=OLD.table_id AND revoked_at IS NULL;
 END IF;
 IF NEW.enabled AND NEW.interval_minutes IS NOT NULL AND EXISTS (
   SELECT 1 FROM metadata.access_tokens t
   JOIN metadata.memberships m USING(workspace_id,principal_id)
   JOIN metadata.principals p ON p.id=t.principal_id
   WHERE t.id=NEW.token_id AND t.workspace_id=NEW.workspace_id AND t.principal_id=NEW.principal_id
   AND t.session_seen>clock_timestamp()-interval '12 hours' AND t.revoked_at IS NULL
   AND t.expires_at>clock_timestamp() AND t.table_ids IS NULL AND NOT p.disabled AND m.role='owner'
   AND t.scopes @> ARRAY['workspace_manage','table_schema','table_read']::text[]
 ) THEN
   grant_id:=gen_random_uuid();
   INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,expires_at,schedule_table)
   VALUES(grant_id,NEW.workspace_id,NEW.principal_id,'Mirror schedule '||NEW.table_id,
     'schedule:'||rpad(grant_id::text,55,'-'),ARRAY['workspace_manage','table_schema','table_read'],
     '9999-12-31 UTC',NEW.table_id);
   NEW.token_id:=grant_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bind_schedule BEFORE INSERT OR UPDATE OF token_id ON metadata.mirrors
 FOR EACH ROW EXECUTE FUNCTION metadata.bind_schedule();

-- Only active owner sessions can delegate at upgrade. Never revive a lapsed session.
UPDATE metadata.mirrors m SET token_id=m.token_id FROM metadata.access_tokens t
 WHERE t.id=m.token_id AND t.session_seen IS NOT NULL AND m.enabled AND m.interval_minutes IS NOT NULL;

ALTER TABLE metadata.sources ADD COLUMN max_age_minutes integer CHECK(max_age_minutes BETWEEN 1 AND 10080),
 ADD COLUMN file_modified_at timestamptz;
