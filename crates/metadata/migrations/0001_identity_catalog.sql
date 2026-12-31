-- Run as arcavin_migrator. No bootstrap/default user or reusable token is seeded.
CREATE TABLE metadata.workspaces (
 id uuid PRIMARY KEY, name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE metadata.principals (
 id uuid PRIMARY KEY, display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('human','service')), disabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE metadata.memberships (
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id), principal_id uuid NOT NULL REFERENCES metadata.principals(id),
 role text NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(workspace_id,principal_id)
);
CREATE TABLE metadata.catalog_tables (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
);
CREATE TABLE metadata.table_grants (
 workspace_id uuid NOT NULL, table_id uuid NOT NULL, principal_id uuid NOT NULL,
 actions text[] NOT NULL CHECK(actions <@ ARRAY['table_read','table_write','table_schema']::text[]),
 PRIMARY KEY(table_id,principal_id),
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id)
);
CREATE TABLE metadata.access_tokens (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, principal_id uuid NOT NULL,
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 120),
 token_hash text NOT NULL UNIQUE CHECK(length(token_hash)=64),
 scopes text[] NOT NULL CHECK(scopes <@ ARRAY['workspace_read','workspace_manage','table_read','table_write','table_schema']::text[]),
 table_ids uuid[], expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,principal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 CHECK(expires_at > created_at)
);
CREATE INDEX access_tokens_principal ON metadata.access_tokens(workspace_id,principal_id);
CREATE TABLE metadata.audit_events (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 actor_id uuid REFERENCES metadata.principals(id), token_id uuid REFERENCES metadata.access_tokens(id),
 event_type text NOT NULL, resource_id uuid NOT NULL, data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE metadata.outbox (
 id uuid PRIMARY KEY REFERENCES metadata.audit_events(id), workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 event_type text NOT NULL, resource_id uuid NOT NULL, data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
-- Runtime can perform only supported metadata operations; schema changes stay with migrator.
GRANT SELECT ON ALL TABLES IN SCHEMA metadata TO arcavin_app;
GRANT INSERT ON metadata.principals, metadata.memberships, metadata.access_tokens, metadata.table_grants,
 metadata.audit_events, metadata.outbox TO arcavin_app;
GRANT UPDATE(name,version) ON metadata.workspaces TO arcavin_app;
GRANT UPDATE(revoked_at) ON metadata.access_tokens TO arcavin_app;
GRANT UPDATE(actions) ON metadata.table_grants TO arcavin_app;
-- Row share locks require an UPDATE privilege. These columns are not changed by runtime SQL.
GRANT UPDATE(disabled) ON metadata.principals TO arcavin_app;
GRANT UPDATE(role) ON metadata.memberships TO arcavin_app;
