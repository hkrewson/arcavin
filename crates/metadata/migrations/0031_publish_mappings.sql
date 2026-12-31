-- A single active owner per declared PostgreSQL relation in a workspace.
CREATE TABLE metadata.publish_mappings (
 destination_id uuid NOT NULL REFERENCES metadata.destinations(id),
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 version bigint NOT NULL CHECK(version>0),
 relation_digest text,
 definition jsonb,
 checked_rows bigint NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(destination_id,version),
 CHECK ((relation_digest IS NULL) = (definition IS NULL))
);
CREATE UNIQUE INDEX current_mapping ON metadata.publish_mappings(destination_id) WHERE active;
CREATE UNIQUE INDEX relation_owner ON metadata.publish_mappings(workspace_id,relation_digest) WHERE active;
GRANT SELECT,INSERT ON metadata.publish_mappings TO arcavin_app;
GRANT UPDATE(active) ON metadata.publish_mappings TO arcavin_app;
