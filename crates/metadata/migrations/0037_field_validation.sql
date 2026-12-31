ALTER TABLE metadata.catalog_fields ADD COLUMN validation jsonb;

-- Restrict DDL to UUID-derived identifiers and the existing managed storage types.
CREATE FUNCTION metadata.set_field_validation(target uuid, rules jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f record; physical text; col text; bound_type text;
BEGIN
 SELECT cf.*,ct.storage_kind INTO STRICT f FROM metadata.catalog_fields cf
 JOIN metadata.catalog_tables ct ON ct.id=cf.table_id WHERE cf.id=target FOR UPDATE OF cf;
 IF f.storage_kind <> 'managed' OR f.source_column IS NOT NULL OR
    f.kind NOT IN ('text','decimal','currency','percent','rating','date','uuid','checkbox','single_select','multi_select','collaborator','attachment') THEN
   RAISE EXCEPTION 'Unsupported validation target';
 END IF;
 physical := 't_' || replace(f.table_id::text,'-','');
 col := 'f_' || replace(target::text,'-','');
 bound_type := CASE WHEN f.kind='date' THEN 'date' WHEN f.kind IN ('decimal','currency','percent','rating') THEN 'numeric' END;
 EXECUTE format('ALTER TABLE workspace.%I DROP CONSTRAINT IF EXISTS %I, DROP CONSTRAINT IF EXISTS %I, DROP CONSTRAINT IF EXISTS %I, DROP CONSTRAINT IF EXISTS %I',
    physical,col||'_required',col||'_unique',col||'_min',col||'_max');
 IF (rules->>'required')::boolean THEN
   IF f.kind='text' THEN
     EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I CHECK (%I IS NOT NULL AND %I ~ ''[^[:space:]]'')',physical,col||'_required',col,col);
   ELSE
     EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I CHECK (%I IS NOT NULL)',physical,col||'_required',col);
   END IF;
 END IF;
 IF (rules->>'unique')::boolean THEN
   IF f.kind='text' THEN
     -- Equality rechecks allow long strings without a B-tree key size limit.
     EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I EXCLUDE USING hash (%I WITH =)',physical,col||'_unique',col);
   ELSE
     EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I UNIQUE (%I)',physical,col||'_unique',col);
   END IF;
 END IF;
 IF rules->>'minimum' IS NOT NULL THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I CHECK (%I >= %L::%s)',physical,col||'_min',col,rules->>'minimum',bound_type);
 END IF;
 IF rules->>'maximum' IS NOT NULL THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CONSTRAINT %I CHECK (%I <= %L::%s)',physical,col||'_max',col,rules->>'maximum',bound_type);
 END IF;
 UPDATE metadata.catalog_fields SET validation=rules,version=version+1 WHERE id=target;
END $$;
REVOKE ALL ON FUNCTION metadata.set_field_validation(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.set_field_validation(uuid,jsonb) TO arcavin_app;
