-- A password-only session cannot attest to a second factor.
UPDATE metadata.access_tokens SET revoked_at=now()
 WHERE session_seen IS NOT NULL AND revoked_at IS NULL;
ALTER TABLE metadata.access_tokens ADD COLUMN last_used_at timestamptz;
GRANT UPDATE(last_used_at) ON metadata.access_tokens TO arcavin_app;

ALTER TABLE metadata.accounts
 ADD COLUMN otp_seed bytea,
 ADD COLUMN otp_step bigint,
 ADD COLUMN passkey jsonb,
 ADD COLUMN recovery_hashes text[] NOT NULL DEFAULT '{}',
 ADD COLUMN challenge jsonb,
 ADD COLUMN challenge_until timestamptz,
 ADD CONSTRAINT one_factor CHECK (otp_seed IS NULL OR passkey IS NULL);
CREATE UNIQUE INDEX unique_passkey ON metadata.accounts ((passkey->'cred'->>'cred_id'))
 WHERE passkey IS NOT NULL;
