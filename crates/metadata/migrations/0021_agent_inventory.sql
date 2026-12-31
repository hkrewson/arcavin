-- Existing connections stay under owner control. Never repoint a mirror on alias reuse.
ALTER TABLE metadata.sources
 ADD COLUMN target_digest text,
 ADD COLUMN registration text NOT NULL DEFAULT 'manual',
 ADD CONSTRAINT source_registration CHECK (
   (registration='manual' AND target_digest IS NULL) OR
   (registration IN ('advertised','missing','changed') AND target_digest IS NOT NULL
    AND target_digest ~ '^[0-9a-f]{64}$' AND (registration='advertised' OR NOT enabled))
 );
