GRANT UPDATE(position) ON metadata.catalog_fields TO arcavin_app;

-- Use stable field identities and the same physical constraints as initial provisioning.
CREATE FUNCTION metadata.convert_field(target uuid, new_kind text, choices text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f record; physical text; col text; dest text; invalid boolean; constraint_name text;
BEGIN
 SELECT cf.* INTO STRICT f FROM metadata.catalog_fields cf
 JOIN metadata.catalog_tables ct ON ct.id=cf.table_id
 WHERE cf.id=target AND ct.storage_kind='managed' FOR UPDATE OF cf,ct;
 IF f.kind='formula' OR f.source_column IS NOT NULL
    OR EXISTS(SELECT FROM metadata.relationships WHERE child_field=target)
    OR EXISTS(SELECT FROM metadata.formula_field_dependencies WHERE dependency_id=target) THEN
   RAISE EXCEPTION 'Protected field' USING ERRCODE='23503';
 END IF;
 dest := CASE new_kind WHEN 'text' THEN 'text' WHEN 'decimal' THEN 'numeric'
   WHEN 'checkbox' THEN 'boolean' WHEN 'single_select' THEN 'text' WHEN 'uuid' THEN 'uuid' END;
 IF dest IS NULL OR choices IS NULL OR array_position(choices,NULL) IS NOT NULL OR
    (CASE WHEN new_kind='single_select' THEN cardinality(choices) NOT BETWEEN 1 AND 50
         ELSE cardinality(choices)<>0 END) THEN
   RAISE EXCEPTION 'Invalid type or choices' USING ERRCODE='22P02';
 END IF;
 physical := 't_' || replace(f.table_id::text,'-','');
 col := 'f_' || replace(target::text,'-','');
 EXECUTE format('LOCK TABLE workspace.%I IN ACCESS EXCLUSIVE MODE',physical);
 -- Reject casts that change the original representation, including leading zeros.
 EXECUTE format('SELECT EXISTS(SELECT FROM workspace.%I WHERE %I IS NOT NULL AND
    (%I::text IS DISTINCT FROM (%I::text::%s)::text OR
     ($1 AND %I::text <> ALL($2))))',physical,col,col,col,dest,col)
    INTO invalid USING new_kind='single_select',choices;
 IF invalid THEN RAISE EXCEPTION 'Incompatible values' USING ERRCODE='22P02'; END IF;
 FOR constraint_name IN
   SELECT c.conname FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid
   WHERE c.conrelid=format('workspace.%I',physical)::regclass AND a.attname=col
     AND c.contype='c' AND c.conkey=ARRAY[a.attnum]
 LOOP
   EXECUTE format('ALTER TABLE workspace.%I DROP CONSTRAINT %I',physical,constraint_name);
 END LOOP;
 EXECUTE format('ALTER TABLE workspace.%I ALTER COLUMN %I TYPE %s USING %I::text::%s',physical,col,dest,col,dest);
 IF new_kind='decimal' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I IS NULL OR (%I <> ''NaN''::numeric AND abs(%I)<1e20 AND scale(%I)<=18))',physical,col,col,col,col);
 ELSIF new_kind='text' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (length(%I)<=10000)',physical,col);
 ELSIF new_kind='single_select' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I=ANY(%L::text[]))',physical,col,choices);
 END IF;
 EXECUTE format('UPDATE workspace.%I SET revision=revision+1 WHERE %I IS NOT NULL',physical,col);
 UPDATE metadata.catalog_fields SET kind=new_kind,options=choices WHERE id=target;
EXCEPTION WHEN check_violation THEN
 RAISE EXCEPTION 'Value outside supported range' USING ERRCODE='22P02';
END $$;
REVOKE ALL ON FUNCTION metadata.convert_field(uuid,text,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.convert_field(uuid,text,text[]) TO arcavin_app;
