ALTER TABLE metadata.automations
 ADD COLUMN script jsonb,
 ADD CONSTRAINT exclusive_action CHECK(script IS NULL OR (webhook IS NULL AND trigger_kind <> 'deleted'));
ALTER TABLE metadata.automation_runs
 ADD COLUMN script_message text CHECK(octet_length(script_message)<=512),
 ADD COLUMN script_updates integer CHECK(script_updates BETWEEN 0 AND 25),
 ADD COLUMN script_dry_run boolean;
