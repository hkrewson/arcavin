-- One current attempt per pair. Keep credentials, projections and results out of the lease.
CREATE TABLE metadata.pair_snapshot_leases (
 pair_id uuid PRIMARY KEY REFERENCES metadata.mirror_pairs(id) ON DELETE CASCADE,
 attempt uuid NOT NULL UNIQUE,
 binding bytea NOT NULL CHECK (octet_length(binding)=32),
 expires_at timestamptz NOT NULL
);
GRANT SELECT, INSERT, DELETE ON metadata.pair_snapshot_leases TO arcavin_app;
