ALTER TABLE metadata.mirrors ADD COLUMN incremental boolean NOT NULL DEFAULT false;
ALTER TABLE metadata.mirror_records
 ADD COLUMN source_hash text,
 ADD COLUMN warehouse_hash bytea;
ALTER TABLE metadata.sync_staging ADD COLUMN source_hash text;
ALTER TABLE metadata.sync_runs
 ADD COLUMN incremental boolean NOT NULL DEFAULT false,
 ADD COLUMN conflict_record_id uuid,
 ADD COLUMN scheduled boolean NOT NULL DEFAULT false,
 ADD COLUMN unchanged_ids uuid[] NOT NULL DEFAULT '{}',
 ADD COLUMN inserted_count integer,
 ADD COLUMN updated_count integer,
 ADD COLUMN unchanged_count integer,
 ADD COLUMN absent_count integer;
CREATE INDEX sync_schedule_due ON metadata.mirrors(next_run_at,table_id)
 WHERE enabled AND next_run_at IS NOT NULL;

-- Protect existing source-owned fields before the first post-upgrade extraction.
-- Raw source representations cannot be recovered from normalized warehouse values.
DO $$
DECLARE mirror record;
BEGIN
 FOR mirror IN
   SELECT m.table_id,string_agg(format('w.%I','f_'||replace(f.id::text,'-','')),',' ORDER BY f.id) AS cols
   FROM metadata.mirrors m JOIN metadata.catalog_fields f ON m.table_id=f.table_id
   WHERE f.source_column IS NOT NULL GROUP BY m.table_id
 LOOP
   EXECUTE format('UPDATE metadata.mirror_records r
      SET warehouse_hash=sha256(convert_to(jsonb_build_array(%s)::text,''UTF8''))
      FROM workspace.%I w WHERE r.table_id=$1 AND w.id=r.record_id',
      mirror.cols,'t_'||replace(mirror.table_id::text,'-','')) USING mirror.table_id;
 END LOOP;
END $$;
