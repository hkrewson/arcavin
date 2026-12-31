-- Source relationships resolve from present mirror records. No local link rows.
ALTER TABLE metadata.relationships
 ADD COLUMN mirror_parent_field uuid,
 ADD COLUMN mirror_child_field uuid,
 ADD FOREIGN KEY (parent_table,mirror_parent_field) REFERENCES metadata.catalog_fields(table_id,id),
 ADD FOREIGN KEY (child_table,mirror_child_field) REFERENCES metadata.catalog_fields(table_id,id),
 ADD CHECK ((mirror_parent_field IS NULL AND mirror_child_field IS NULL) OR
            (kind='platform' AND mirror_parent_field IS NOT NULL AND mirror_child_field IS NOT NULL));
