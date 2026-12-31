# Studio workflows — P1-09

Studio is the React interface served by the web container. Arcavin Server remains the authority for permissions, validation and commands; the worker and agents perform background processing and source access. No new database schema or separate graph service is needed for P1-09.

## Build and explore the relationship graph

Open **Relationships** to find connections by table, name or dataset. Switch between **List** and **Diagram**. Drag the background to pan, zoom or choose **Fit**. Drag a table or use the arrow keys on its heading to save a position with schema permissions. **Auto layout** temporarily arranges the visible tables. Select a connection to inspect its endpoints and related fields.

Choose **New relationship** or open **Relationships** on a table. Select the tables and choose whether each record in the first table links to one or multiple records in the other. Name the relationship and optionally add linked fields on either side. **Advanced reference** uses a local UUID field to reference record IDs. Check existing references before saving. To create or edit contextual table occurrences explicitly, open **Advanced** in the workspace.

Use **Edit relationship** to rename a connection or change its description. **Remove relationship** shows the affected fields and links before asking for the name. Records and stored UUID values remain. Source-managed connections show their key fields and stay read only.

Graph reads refresh every five seconds. Changes from another client appear without replacing an open name/position draft. Saving a stale occurrence version reports a conflict. Failed graph updates retain the last graph with an explicit stale notice and a reload action. Permission-filtered graph responses remove hidden endpoints and edges.

## Work with related records

Open a record in **Tables** and choose a relationship in its related-record panel. Parent and children paths are explicit, including when both occurrences use the same table. Select a related record to open its table and details. Related rows refresh every three seconds; paging is one hop at a time.

**Create related record** creates a child in the selected parent's context. Native parent references are supplied automatically and are omitted from the child form. Platform creation saves the record and association atomically. Source mirrors cannot receive manually created records.

**Link existing record** selects from a page of readable records. Search filters that candidate page; use the next-page control to search subsequent pages. Native linking changes the child's reference and may replace its previous parent. Platform linking uses a separate managed association. Removing an association requires confirmation and retains both records. Source-owned field values remain read only. Absent mirrored records retain existing associations but cannot receive new ones.

Both endpoint permissions are checked by the server. Read-only users can traverse authorized data; controls appear only for permitted writes. Revoked access clears related data and closes affected forms. Refreshing related rows preserves a contextual creation draft. Record navigation deliberately opens another record; save or close a draft before navigating away.

## Discover and synchronize sources

Owners with workspace-management scope can use **Sources** to discover tables through an already configured agent/source alias and create a mirror. Credentials stay on the agent. Register and rotate certificates in **Sources → Agents**. Register aliases in **Connections** and use **Test connection** for read-only discovery. See [agent setup](agents.md) for host configuration and credential placement.

Choose a discovered table with a supported primary key and name the mirror. Open its table and use **Sync now** to request an initial snapshot. **Sync settings and run history** exposes enablement, manual or scheduled intervals, and the ten most recent runs. Configuration changes use expected versions and cancel an active run while retaining the last complete publication. Freshness, pending/failed sync and absent-source labels are shared with the existing table workspace.

Current snapshot limits remain 1,000 rows and 512 KiB. See [inward synchronization](inward-sync.md) and [relationships](relationships.md) for the authoritative storage and permission boundaries.

## Verification and limits

`npm run test:studio` starts disposable API/database/agent fixtures and a real browser. It covers graph authoring, cross-client updates, draft preservation, related-record creation/navigation, platform linking/removal, permission revocation, source discovery and mirror settings. It also checks desktop/mobile layouts and accessibility. `npm run test:browser` covers existing grid, formula, variable and live-update regressions. Evidence is in `docs/evidence/p1-09/`.

This is a local development milestone. It does not add relationship deletion, junction authoring, lookups/rollups, saved filtered views, arbitrary scripts, outbound synchronization or a deployment/restore guarantee. See [homelab readiness](homelab-readiness.md) for the remaining deployment gates.

## Create and manage records

Use the blank row at the end of a writable grid or press **Alt+Enter**. In a grouped grid, start in the group whose value you want to use. Tab moves through the editable cells. Enter saves the row and leaves a new row ready. Escape cancels the draft. Clicking away saves a changed, valid row. An untouched row creates nothing.

Use **Expand draft** to finish a row in the record form, including attachments and multiple selections. **Add record** opens the form directly. Use **Save and add another** for repeated entry. On small screens the plus button opens the form.

In the table grid, hover or focus a row number to reveal selection, expand and action controls. Right-click the row to open its actions. A record link requires existing access. Record history filters the latest 50 visible table edits. Duplicating records copies writable values without attachments or relationships. Bulk actions apply to the selected records on the current page. The add menu supports CSV import and pasting up to 200 tab-separated rows without headers. Review column mappings before saving.

Use **Comments** on a saved record in an unrestricted table to post a note visible to others with unrestricted table access. Posting saves the comment separately from field edits. The newest 100 comments are shown. Deleting the record also deletes its comments. Saved views omit comments. Source mirrors retain control of record creation and deletion.
