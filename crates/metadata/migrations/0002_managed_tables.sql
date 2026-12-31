-- Physical identifiers derive only from UUIDs; display names never become SQL identifiers.
ALTER TABLE metadata.catalog_tables ADD COLUMN storage_kind text NOT NULL DEFAULT 'catalog'
 CHECK(storage_kind IN ('catalog','managed'));
CREATE TABLE metadata.catalog_fields (
 id uuid PRIMARY KEY, table_id uuid NOT NULL REFERENCES metadata.catalog_tables(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('text','decimal','checkbox','single_select','uuid')),
 options text[] NOT NULL DEFAULT '{}', position integer NOT NULL CHECK(position>=0),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 UNIQUE(table_id,name), UNIQUE(table_id,position)
);
CREATE TABLE metadata.command_receipts (
 workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id), principal_id uuid NOT NULL REFERENCES metadata.principals(id),
 request_id uuid NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(workspace_id,principal_id,request_id)
);
GRANT SELECT,INSERT ON metadata.catalog_fields,metadata.command_receipts TO arcavin_app;
GRANT INSERT ON metadata.catalog_tables TO arcavin_app;
GRANT UPDATE(name,version) ON metadata.catalog_tables,metadata.catalog_fields TO arcavin_app;

-- Deliberately small privileged interface. No arbitrary SQL, names, types, or roles accepted.
CREATE FUNCTION metadata.provision_managed_table(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE physical text := 't_' || replace(target::text,'-','');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM metadata.catalog_tables WHERE id=target AND storage_kind='managed') THEN
  RAISE EXCEPTION 'Not a managed table';
 END IF;
 EXECUTE format('CREATE TABLE workspace.%I (id uuid PRIMARY KEY, revision bigint NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 9007199254740991))',physical);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON workspace.%I TO arcavin_app',physical);
END $$;
CREATE FUNCTION metadata.provision_managed_field(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f record; physical text; column_name text; sql_type text;
BEGIN
 SELECT cf.*,ct.storage_kind INTO STRICT f FROM metadata.catalog_fields cf JOIN metadata.catalog_tables ct ON ct.id=cf.table_id WHERE cf.id=target;
 IF f.storage_kind <> 'managed' THEN RAISE EXCEPTION 'Not a managed table'; END IF;
 physical := 't_' || replace(f.table_id::text,'-',''); column_name := 'f_' || replace(f.id::text,'-','');
 sql_type := CASE f.kind WHEN 'text' THEN 'text' WHEN 'decimal' THEN 'numeric' WHEN 'checkbox' THEN 'boolean' WHEN 'single_select' THEN 'text' WHEN 'uuid' THEN 'uuid' END;
 IF sql_type IS NULL THEN RAISE EXCEPTION 'Unsupported field type'; END IF;
 EXECUTE format('ALTER TABLE workspace.%I ADD COLUMN %I %s',physical,column_name,sql_type);
 -- Preserve value constraints even for the runtime database account.
 IF f.kind='decimal' THEN
  EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I IS NULL OR (%I <> ''NaN''::numeric AND abs(%I) < 1e20 AND scale(%I) <= 18))',physical,column_name,column_name,column_name,column_name);
 ELSIF f.kind='text' THEN
  EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (length(%I) <= 10000)',physical,column_name);
 ELSIF f.kind='single_select' THEN
  EXECUTE format('ALTER TABLE workspace.%I ADD CHECK (%I = ANY(%L::text[]))',physical,column_name,f.options);
 END IF;
END $$;
REVOKE ALL ON FUNCTION metadata.provision_managed_table(uuid),metadata.provision_managed_field(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION metadata.provision_managed_table(uuid),metadata.provision_managed_field(uuid) TO arcavin_app;
