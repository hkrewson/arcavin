-- Temporary comparison data. One outstanding preview per destination.
CREATE TABLE metadata.publish_previews (
 destination_id uuid PRIMARY KEY,
 mapping_version bigint NOT NULL,
 destination_version bigint NOT NULL,
 id uuid NOT NULL UNIQUE,
 token uuid NOT NULL UNIQUE,
 fingerprint text NOT NULL,
 request jsonb NOT NULL,
 result jsonb,
 leased_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 compared_at timestamptz,
 FOREIGN KEY(destination_id,mapping_version) REFERENCES metadata.publish_mappings(destination_id,version)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON metadata.publish_previews TO arcavin_app;
