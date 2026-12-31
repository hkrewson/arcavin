-- Credentials belong to people. Memberships and grants remain the policy boundary.
CREATE TABLE metadata.accounts (
 principal_id uuid PRIMARY KEY REFERENCES metadata.principals(id),
 username text UNIQUE CHECK(username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
 password_hash text,
 code_hash text UNIQUE,
 code_until timestamptz,
 CHECK ((code_hash IS NULL) = (code_until IS NULL)),
 CHECK (password_hash IS NULL OR username IS NOT NULL)
);
CREATE TABLE metadata.login_limits (
 bucket text PRIMARY KEY,
 attempts integer NOT NULL,
 until_at timestamptz NOT NULL
);
ALTER TABLE metadata.access_tokens ADD COLUMN session_seen timestamptz;
GRANT SELECT,INSERT,UPDATE ON metadata.accounts, metadata.login_limits TO arcavin_app;
GRANT UPDATE(session_seen) ON metadata.access_tokens TO arcavin_app;
GRANT UPDATE(display_name) ON metadata.principals TO arcavin_app;
