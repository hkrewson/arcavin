CREATE TABLE metadata.agents (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 name text NOT NULL, certificate_sha256 text NOT NULL UNIQUE CHECK(length(certificate_sha256)=64),
 enrollment_hash text UNIQUE, enrollment_expires_at timestamptz,
 enrolled_at timestamptz, revoked_at timestamptz, last_seen_at timestamptz,
 version bigint NOT NULL DEFAULT 1,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
);
CREATE TABLE metadata.sources (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, agent_id uuid NOT NULL,
 name text NOT NULL, local_name text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1,
 FOREIGN KEY(workspace_id,agent_id) REFERENCES metadata.agents(workspace_id,id),
 UNIQUE(workspace_id,id), UNIQUE(agent_id,local_name), UNIQUE(workspace_id,name)
);
CREATE TABLE metadata.agent_jobs (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, source_id uuid NOT NULL,
 request_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES metadata.principals(id),
 token_id uuid NOT NULL REFERENCES metadata.access_tokens(id),
 operation jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','complete','expired','cancelled')),
 lease_token uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '2 minutes',
 FOREIGN KEY(workspace_id,source_id) REFERENCES metadata.sources(workspace_id,id),
 UNIQUE(workspace_id,actor_id,request_id)
);
CREATE INDEX agent_jobs_pending ON metadata.agent_jobs(source_id,created_at) WHERE status IN ('pending','running');
GRANT SELECT,INSERT,UPDATE ON metadata.agents,metadata.sources,metadata.agent_jobs TO arcavin_app;
GRANT DELETE ON metadata.agent_jobs TO arcavin_app;
