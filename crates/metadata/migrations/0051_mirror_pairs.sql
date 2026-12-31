-- The reviewed relationship fixes the two endpoints. A member has one slot
-- regardless of its role in other relationships. Shared cadence is dormant.
CREATE TABLE metadata.mirror_pairs (
 id uuid PRIMARY KEY,
 relationship_id uuid NOT NULL UNIQUE REFERENCES metadata.relationships(id),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 interval_minutes integer CHECK (interval_minutes BETWEEN 1 AND 1440)
);
ALTER TABLE metadata.mirrors
 ADD COLUMN pair_id uuid REFERENCES metadata.mirror_pairs(id),
 ADD CONSTRAINT paired_mirror_paused CHECK (
   pair_id IS NULL OR (NOT enabled AND next_run_at IS NULL AND schedule_transfer='standard')
 );
CREATE INDEX paired_mirrors ON metadata.mirrors(pair_id) WHERE pair_id IS NOT NULL;
GRANT SELECT, INSERT, DELETE, UPDATE(version,interval_minutes) ON metadata.mirror_pairs TO arcavin_app;
