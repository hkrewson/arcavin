-- Retain the final attempt's counters when its private staging is removed.
ALTER TABLE metadata.sync_runs
    ADD COLUMN received_rows integer,
    ADD COLUMN transfer_attempt integer;

CREATE FUNCTION metadata.remember_sync_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 SELECT row_count,attempt_number INTO NEW.received_rows,NEW.transfer_attempt
 FROM metadata.sync_attempts WHERE run_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER remember_sync_progress BEFORE UPDATE OF state ON metadata.sync_runs
 FOR EACH ROW WHEN (OLD.transfer_plan IS NOT NULL AND NEW.state IN ('published','cancelled','failed'))
 EXECUTE FUNCTION metadata.remember_sync_progress();

CREATE VIEW metadata.sync_progress AS
 SELECT r.id, r.transfer_plan IS NOT NULL AS large_transfer,
        r.incremental AS run_incremental, r.scheduled AS run_scheduled,
        COALESCE(a.row_count,r.received_rows,r.record_count,0) AS rows_received,
        COALESCE(a.attempt_number,r.transfer_attempt) AS attempt,
        greatest(0,floor(extract(epoch FROM (coalesce(r.finished_at,now())-r.created_at))))::bigint AS elapsed_seconds
 FROM metadata.sync_runs r LEFT JOIN metadata.sync_attempts a ON a.run_id=r.id;
GRANT SELECT ON metadata.sync_progress TO arcavin_app;
