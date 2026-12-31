-- Latest authenticated poll only. NULL also covers agents enrolled before this migration.
ALTER TABLE metadata.agents ADD COLUMN transfer_version integer
    CHECK (transfer_version BETWEEN 1 AND 65535);
