ALTER TABLE metadata.catalog_fields DROP CONSTRAINT catalog_fields_kind_check;
ALTER TABLE metadata.catalog_fields ADD CHECK(kind IN
 ('text','decimal','checkbox','single_select','uuid','formula','multi_select','currency','percent','date','rating','attachment','collaborator'));

CREATE FUNCTION metadata.storage_type(k text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN k IN ('decimal','percent','currency','rating') THEN 'numeric'
   WHEN k IN ('text','single_select') THEN 'text'
   WHEN k IN ('collaborator','uuid') THEN 'uuid'
   WHEN k IN ('attachment','multi_select') THEN 'jsonb'
   WHEN k='date' THEN 'date' WHEN k='checkbox' THEN 'boolean' END
$$;

CREATE FUNCTION metadata.field_checks(physical text, col text, k text, choices text[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF k IN ('decimal','percent','currency') THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I IS NULL OR (%I <> ''NaN''::numeric AND abs(%I)<1e20 AND scale(%I)<=18))',physical,col,col,col,col);
 ELSIF k='rating' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I IN (1,2,3,4,5) AND scale(%I)=0)',physical,col,col);
 ELSIF k='date' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I BETWEEN DATE ''0001-01-01'' AND DATE ''9999-12-31'')',physical,col);
 ELSIF k='text' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (length(%I)<=10000)',physical,col);
 ELSIF k='single_select' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I=ANY(%L::text[]))',physical,col,choices);
 ELSIF k='multi_select' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (jsonb_typeof(%I)=''array'' AND jsonb_array_length(%I)>0 AND %I <@ %L::jsonb)',physical,col,col,col,to_jsonb(choices));
 ELSIF k='attachment' THEN
   EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (jsonb_typeof(%I)=''object'' AND octet_length(%I->>''data'')<=87384)',physical,col,col);
 END IF;
END $$;
REVOKE ALL ON FUNCTION metadata.field_checks(text,text,text,text[]),metadata.storage_type(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION metadata.provision_managed_field(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f record; physical text; column_name text; sql_type text;
BEGIN
 SELECT cf.*,ct.storage_kind INTO STRICT f FROM metadata.catalog_fields cf JOIN metadata.catalog_tables ct ON ct.id=cf.table_id WHERE cf.id=target;
 IF f.storage_kind <> 'managed' THEN RAISE EXCEPTION 'Not a managed table'; END IF;
 physical := 't_' || replace(f.table_id::text,'-',''); column_name := 'f_' || replace(f.id::text,'-','');
 sql_type := metadata.storage_type(f.kind);
 IF sql_type IS NULL THEN RAISE EXCEPTION 'Unsupported field type'; END IF;
 EXECUTE format('ALTER TABLE workspace.%I ADD COLUMN %I %s',physical,column_name,sql_type);
 PERFORM metadata.field_checks(physical,column_name,f.kind,f.options);
END $$;

CREATE OR REPLACE FUNCTION metadata.convert_field(target uuid, new_kind text, choices text[]) RETURNS void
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
 dest := metadata.storage_type(new_kind);
 IF dest IS NULL OR choices IS NULL OR array_position(choices,NULL) IS NOT NULL OR
    (CASE WHEN new_kind='currency' THEN cardinality(choices)<>1 OR choices[1] !~ '^[A-Z]{3}$'
         WHEN new_kind IN ('single_select','multi_select') THEN cardinality(choices) NOT BETWEEN 1 AND 50
         ELSE cardinality(choices)<>0 END) THEN
   RAISE EXCEPTION 'Invalid type or choices' USING ERRCODE='22P02';
 END IF;
 physical := 't_' || replace(f.table_id::text,'-','');
 col := 'f_' || replace(target::text,'-','');
 EXECUTE format('LOCK TABLE workspace.%I IN ACCESS EXCLUSIVE MODE',physical);
 -- Structured values and person assignments require explicit writes.
 IF f.kind<>new_kind AND (new_kind IN ('multi_select','attachment','collaborator')
       OR f.kind IN ('multi_select','attachment','collaborator')) THEN
   EXECUTE format('SELECT EXISTS(SELECT FROM workspace.%I WHERE %I IS NOT NULL)',physical,col) INTO invalid;
   IF invalid THEN RAISE EXCEPTION 'Clear structured values first' USING ERRCODE='22P02'; END IF;
 END IF;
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
 PERFORM metadata.field_checks(physical,col,new_kind,choices);
 EXECUTE format('UPDATE workspace.%I SET revision=revision+1 WHERE %I IS NOT NULL',physical,col);
 UPDATE metadata.catalog_fields SET kind=new_kind,options=choices WHERE id=target;
EXCEPTION WHEN check_violation OR datetime_field_overflow OR invalid_datetime_format THEN
 RAISE EXCEPTION 'Value outside supported range' USING ERRCODE='22P02';
END $$;
