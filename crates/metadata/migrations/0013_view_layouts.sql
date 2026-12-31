-- The column grant remains independent of presentation preferences.
ALTER TABLE metadata.saved_views
 ADD COLUMN layout jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(layout)='object'),
 ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK(version>0);
