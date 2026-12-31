-- Existing definitions retain their original format until they use a new operation.
ALTER TABLE metadata.formulas DROP CONSTRAINT formulas_language_version_check,
  ADD CHECK (language_version IN (1, 2));
GRANT UPDATE(language_version) ON metadata.formulas TO arcavin_app;
