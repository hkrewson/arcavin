CREATE TABLE metadata.destinations (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 agent_id uuid NOT NULL,
 alias text NOT NULL,
 offer jsonb NOT NULL,
 advertised boolean NOT NULL DEFAULT true,
 allow_insert boolean NOT NULL DEFAULT false,
 allow_update boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 1,
 FOREIGN KEY(workspace_id,agent_id) REFERENCES metadata.agents(workspace_id,id),
 UNIQUE(agent_id,alias),
 CHECK (NOT (allow_insert OR allow_update) OR
   (advertised AND (offer->>'verified')::boolean
    AND (NOT allow_insert OR (offer->>'insert')::boolean)
    AND (NOT allow_update OR (offer->>'update')::boolean)))
);
GRANT SELECT,INSERT,UPDATE ON metadata.destinations TO arcavin_app;
