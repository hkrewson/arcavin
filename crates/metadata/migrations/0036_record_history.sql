CREATE TABLE metadata.record_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 table_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES metadata.principals(id),
 table_version bigint NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 field_ids uuid[] NOT NULL,
 record_ids uuid[] NOT NULL,
 revisions bigint[] NOT NULL,
 inverse jsonb,
 undone_at timestamptz,
 FOREIGN KEY (workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE,
 CHECK(cardinality(record_ids) BETWEEN 1 AND 200 AND cardinality(record_ids)=cardinality(revisions))
);
CREATE INDEX recent_record_history ON metadata.record_history(table_id, changed_at DESC, id DESC);
GRANT SELECT,INSERT,UPDATE(undone_at,inverse) ON metadata.record_history TO arcavin_app;
CREATE INDEX retained_record_inverses ON metadata.record_history(table_id, changed_at DESC, id DESC)
 WHERE inverse IS NOT NULL;
