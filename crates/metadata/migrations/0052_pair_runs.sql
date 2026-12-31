-- Keep the admission decision with the history even after an owner unpairs.
CREATE TABLE metadata.pair_runs (
 id uuid PRIMARY KEY,
 pair_id uuid NOT NULL,
 pair_version bigint NOT NULL CHECK (pair_version > 0),
 binding bytea NOT NULL CHECK (octet_length(binding)=32)
);
GRANT SELECT,INSERT ON metadata.pair_runs TO arcavin_app;
ALTER TABLE metadata.sync_runs
 ADD COLUMN pair_run_id uuid REFERENCES metadata.pair_runs(id),
 ADD CONSTRAINT pair_standard_only CHECK (pair_run_id IS NULL OR transfer_plan IS NULL);
CREATE UNIQUE INDEX pair_run_member ON metadata.sync_runs(pair_run_id,table_id)
 WHERE pair_run_id IS NOT NULL;
