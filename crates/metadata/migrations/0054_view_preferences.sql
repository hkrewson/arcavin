ALTER TABLE metadata.saved_views
 ADD COLUMN personal_id uuid,
 ADD COLUMN description text NOT NULL DEFAULT '' CHECK(length(description)<=280),
 ADD COLUMN display text NOT NULL DEFAULT 'grid' CHECK(display IN ('grid','gallery','board','calendar','timeline')),
 ADD COLUMN display_field uuid,
 ADD FOREIGN KEY(workspace_id,personal_id) REFERENCES metadata.memberships(workspace_id,principal_id),
 DROP CONSTRAINT saved_views_workspace_id_name_key;
CREATE UNIQUE INDEX shared_view_names ON metadata.saved_views(workspace_id,name) WHERE personal_id IS NULL;
CREATE UNIQUE INDEX personal_view_names ON metadata.saved_views(workspace_id,personal_id,name) WHERE personal_id IS NOT NULL;
