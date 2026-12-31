-- Preserve the publication history, cadence and version of existing pairs.
ALTER TABLE metadata.mirror_pairs ADD COLUMN capture_mode text NOT NULL DEFAULT 'separate'
 CHECK (capture_mode IN ('separate','shared_snapshot'));
GRANT UPDATE(capture_mode) ON metadata.mirror_pairs TO arcavin_app;

-- A heartbeat from an older gateway cannot renew an earlier offer.
ALTER TABLE metadata.agents
 ADD COLUMN pair_snapshot_v1 text[] NOT NULL DEFAULT '{}'
 CHECK (pair_snapshot_v1 <@ ARRAY['postgresql','mysql','sqlite']::text[]),
 ADD COLUMN pair_offer_at timestamptz;
