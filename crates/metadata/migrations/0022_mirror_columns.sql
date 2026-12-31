-- NULL retains full-table behavior for existing mirrors.
ALTER TABLE metadata.mirrors ADD COLUMN column_mapping jsonb
  CHECK (column_mapping IS NULL OR
         (jsonb_typeof(column_mapping) = 'array' AND jsonb_array_length(column_mapping) BETWEEN 1 AND 100));
