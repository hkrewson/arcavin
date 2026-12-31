-- Rules are workspace-owned and run under the owner who last saved them.
CREATE TABLE metadata.automations (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 principal_id uuid NOT NULL,
 credential_id uuid REFERENCES metadata.access_tokens(id),
 table_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 version bigint NOT NULL CHECK(version>0),
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('created','updated','deleted','interval','manual')),
 conditions jsonb NOT NULL CHECK(jsonb_typeof(conditions)='array' AND jsonb_array_length(conditions)<=16),
 enabled boolean NOT NULL,
 interval_minutes integer CHECK(interval_minutes BETWEEN 1 AND 43200),
 next_run_at timestamptz,
 CHECK((trigger_kind='interval')=(interval_minutes IS NOT NULL)),
 CHECK((trigger_kind='interval' AND enabled)=(next_run_at IS NOT NULL)),
 CHECK(trigger_kind<>'deleted' OR conditions='[]'),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id)
);
CREATE UNIQUE INDEX automation_names ON metadata.automations(workspace_id,lower(name));
CREATE INDEX automation_due ON metadata.automations(next_run_at,id) WHERE next_run_at IS NOT NULL;
CREATE INDEX automation_triggers ON metadata.automations(table_id,trigger_kind) WHERE enabled;

CREATE TABLE metadata.automation_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 automation_id uuid NOT NULL REFERENCES metadata.automations,
 version bigint NOT NULL,
 origin text NOT NULL CHECK(origin IN ('created','updated','deleted','interval','manual')),
 event_id uuid REFERENCES metadata.outbox(id),
 record_id uuid,
 record_revision bigint,
 scheduled_at timestamptz,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','matched','skipped','failed','cancelled')),
 reason text,
 matches bigint CHECK(matches>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 CHECK((state='queued')=(finished_at IS NULL)),
 CHECK((origin='interval')=(scheduled_at IS NOT NULL)),
 CHECK((origin IN ('created','updated','deleted'))=(event_id IS NOT NULL AND record_id IS NOT NULL)),
 UNIQUE(automation_id,event_id,record_id),
 UNIQUE(automation_id,scheduled_at)
);
CREATE INDEX automation_queue ON metadata.automation_runs(created_at,id) WHERE state='queued';
CREATE INDEX automation_history ON metadata.automation_runs(automation_id,created_at DESC,id DESC);
GRANT SELECT,INSERT,UPDATE ON metadata.automations,metadata.automation_runs TO arcavin_app;

-- Fan out only record events in the writer's transaction. Automation events
-- are never eligible. A replay of the same event cannot enqueue a second run.
CREATE FUNCTION metadata.capture_automation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text; target uuid; rule record;
BEGIN
 IF NEW.data ? 'automation_run_id' THEN RETURN NEW; END IF;
 kind:=CASE WHEN NEW.event_type='record.batch' THEN
     CASE NEW.data->>'operation' WHEN 'create' THEN 'created' WHEN 'update' THEN 'updated' WHEN 'delete' THEN 'deleted' END
   ELSE split_part(NEW.event_type,'.',2) END;
 target:=(NEW.data->>'table_id')::uuid;
 FOR rule IN SELECT id,version FROM metadata.automations
   WHERE workspace_id=NEW.workspace_id AND table_id=target AND enabled AND trigger_kind=kind ORDER BY id FOR SHARE
 LOOP
   IF NEW.event_type='record.batch' THEN
     INSERT INTO metadata.automation_runs(automation_id,version,origin,event_id,record_id,record_revision)
       SELECT rule.id,rule.version,kind,NEW.id,item::uuid,(NEW.data->'revisions'->>((idx-1)::integer))::bigint
       FROM jsonb_array_elements_text(NEW.data->'record_ids') WITH ORDINALITY AS ids(item,idx)
       ON CONFLICT(automation_id,event_id,record_id) DO NOTHING;
   ELSE
     INSERT INTO metadata.automation_runs(automation_id,version,origin,event_id,record_id,record_revision)
       VALUES(rule.id,rule.version,kind,NEW.id,NEW.resource_id,(NEW.data->>'revision')::bigint)
       ON CONFLICT(automation_id,event_id,record_id) DO NOTHING;
   END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER automation_events AFTER INSERT ON metadata.outbox FOR EACH ROW
 WHEN (NEW.event_type IN ('record.created','record.updated','record.deleted','record.batch'))
 EXECUTE FUNCTION metadata.capture_automation();
