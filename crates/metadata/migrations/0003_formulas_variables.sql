CREATE TABLE metadata.datasets (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),UNIQUE(workspace_id,name),UNIQUE(workspace_id,id)
);
INSERT INTO metadata.datasets(id,workspace_id,name) SELECT id,id,'Default dataset' FROM metadata.workspaces;
ALTER TABLE metadata.catalog_tables ADD COLUMN dataset_id uuid;
UPDATE metadata.catalog_tables SET dataset_id=workspace_id;
ALTER TABLE metadata.catalog_tables ADD FOREIGN KEY(workspace_id,dataset_id) REFERENCES metadata.datasets(workspace_id,id);
ALTER TABLE metadata.catalog_fields DROP CONSTRAINT catalog_fields_kind_check;
ALTER TABLE metadata.catalog_fields ADD CHECK(kind IN ('text','decimal','checkbox','single_select','uuid','formula'));
CREATE TABLE metadata.variables (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES metadata.workspaces(id),
 scope text NOT NULL CHECK(scope IN ('table','dataset','global')),
 table_id uuid,dataset_id uuid,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('decimal','text','boolean')),value jsonb NOT NULL,
 version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 FOREIGN KEY(workspace_id,table_id) REFERENCES metadata.catalog_tables(workspace_id,id),
 FOREIGN KEY(workspace_id,dataset_id) REFERENCES metadata.datasets(workspace_id,id),
 CHECK((scope='table' AND table_id IS NOT NULL AND dataset_id IS NULL) OR (scope='dataset' AND dataset_id IS NOT NULL AND table_id IS NULL) OR (scope='global' AND table_id IS NULL AND dataset_id IS NULL)),
 UNIQUE NULLS NOT DISTINCT(workspace_id,scope,table_id,dataset_id,name)
);
CREATE TABLE metadata.formulas (
 field_id uuid PRIMARY KEY REFERENCES metadata.catalog_fields(id),
 language_version integer NOT NULL DEFAULT 1 CHECK(language_version=1),
 ast jsonb NOT NULL,version bigint NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE TABLE metadata.formula_field_dependencies (
 field_id uuid NOT NULL REFERENCES metadata.formulas(field_id),dependency_id uuid NOT NULL REFERENCES metadata.catalog_fields(id),PRIMARY KEY(field_id,dependency_id)
);
CREATE TABLE metadata.formula_variable_dependencies (
 field_id uuid NOT NULL REFERENCES metadata.formulas(field_id),variable_id uuid NOT NULL REFERENCES metadata.variables(id),PRIMARY KEY(field_id,variable_id)
);
GRANT SELECT,INSERT ON metadata.datasets,metadata.variables,metadata.formulas,metadata.formula_field_dependencies,metadata.formula_variable_dependencies TO arcavin_app;
GRANT UPDATE(name,value,version) ON metadata.variables TO arcavin_app;
GRANT UPDATE(ast,version) ON metadata.formulas TO arcavin_app;
GRANT DELETE ON metadata.formula_field_dependencies,metadata.formula_variable_dependencies TO arcavin_app;
