ALTER TABLE metadata.catalog_fields DROP CONSTRAINT catalog_fields_kind_check;
ALTER TABLE metadata.catalog_fields ADD CHECK(kind IN
 ('text','decimal','checkbox','single_select','uuid','formula','multi_select','currency','percent','date','rating','attachment','collaborator',
  'linked_record','lookup','rollup','count'));

-- Virtual fields share existing relationship identities. No duplicate links or data columns.
CREATE TABLE metadata.related_fields (
 field_id uuid PRIMARY KEY,
 table_id uuid NOT NULL,
 relationship_id uuid NOT NULL REFERENCES metadata.relationships,
 children boolean NOT NULL,
 target_table uuid NOT NULL REFERENCES metadata.catalog_tables,
 target_field uuid,
 operation text CHECK(operation IN ('sum','average','min','max')),
 FOREIGN KEY(table_id,field_id) REFERENCES metadata.catalog_fields(table_id,id),
 FOREIGN KEY(target_table,target_field) REFERENCES metadata.catalog_fields(table_id,id)
);
CREATE INDEX related_fields_target ON metadata.related_fields(target_table,table_id);
GRANT SELECT,INSERT ON metadata.related_fields TO arcavin_app;

CREATE FUNCTION metadata.protect_related_type() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.kind IS DISTINCT FROM NEW.kind AND EXISTS(
    SELECT FROM metadata.related_fields WHERE field_id=OLD.id OR target_field=OLD.id
 ) THEN RAISE EXCEPTION 'Referenced field' USING ERRCODE='23503'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION metadata.protect_related_type() FROM PUBLIC;
CREATE TRIGGER protect_related_type BEFORE UPDATE OF kind ON metadata.catalog_fields
 FOR EACH ROW EXECUTE FUNCTION metadata.protect_related_type();
