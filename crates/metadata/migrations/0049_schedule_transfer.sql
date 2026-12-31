-- Adding a default avoids rewriting token_id and firing the schedule grant trigger.
ALTER TABLE metadata.mirrors
 ADD COLUMN schedule_transfer text NOT NULL DEFAULT 'standard',
 ADD CONSTRAINT valid_schedule_transfer CHECK (
   schedule_transfer = 'standard' OR
   (schedule_transfer = 'large' AND interval_minutes IS NOT NULL)
 );
