CREATE TABLE metadata.record_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 table_id uuid NOT NULL,
 record_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES metadata.principals(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
 FOREIGN KEY (workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX recent_record_comments ON metadata.record_comments(table_id,record_id,created_at DESC,id DESC);
GRANT SELECT,INSERT,DELETE ON metadata.record_comments TO arcavin_app;
