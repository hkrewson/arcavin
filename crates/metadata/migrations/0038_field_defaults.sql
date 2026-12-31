-- Omission inherits a value on create. An explicit null remains null.
ALTER TABLE metadata.catalog_fields ADD COLUMN default_value jsonb;
GRANT UPDATE(default_value) ON metadata.catalog_fields TO arcavin_app;
