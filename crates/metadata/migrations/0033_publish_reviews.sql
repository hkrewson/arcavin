-- Decisions survive preview expiry. No keys, cell values or credential material.
CREATE TABLE metadata.publish_reviews (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    destination_id uuid NOT NULL,
    mapping_version bigint NOT NULL,
    preview_id uuid NOT NULL,
    digest text NOT NULL CHECK(length(digest)=64),
    decision text NOT NULL CHECK(decision IN ('approved','rejected','revoked')),
    principal_id uuid NOT NULL REFERENCES metadata.principals(id),
    token_id uuid NOT NULL,
    actor_name text NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    counts jsonb NOT NULL,
    FOREIGN KEY(destination_id,mapping_version) REFERENCES metadata.publish_mappings(destination_id,version),
    CHECK(decided_at < expires_at)
);
CREATE UNIQUE INDEX publish_review_once ON metadata.publish_reviews(preview_id,(decision='revoked'));
CREATE INDEX publish_review_history ON metadata.publish_reviews(destination_id,sequence DESC);
GRANT SELECT,INSERT ON metadata.publish_reviews TO arcavin_app;
