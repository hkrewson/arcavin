# Saved views · P2-03

## Studio controls · P2.5-06

Open a table and choose **All records** or the current view name. Search the list, choose a view, or use the pin beside its name to keep a horizontal shortcut. Pinned views are personal to this account, browser and table. Drag shortcuts or use **Move shortcut** in the menu for the current pinned view. When a pinned view is active, **Views** opens the list. People with access to only a shared view can use **Overview → Saved views** or **Go to…**.

Hover over the circled **i** or focus it to read a description. Click or tap it to edit when authorized. Use **Edit description** in the menu to add one. Saving an empty description removes the icon. Descriptions can contain up to 280 characters.

- Select a group heading to collapse or expand it. Counts apply to the current page. Folding a group leaves the records in the CSV export and drawer navigation.
- Use arrows or Tab to move between cells. Double-click, Enter or F2 opens record details at that field. Escape closes the drawer and returns focus. Studio prompts before discarding a changed draft. A record leaving the page or a change in access can close the drawer.
- **Grid density** uses the same personal appearance preference as the table grid. The grid and CSV use visible columns. Record details include all authorized view fields, including columns hidden for presentation.
- The drawer reads from the view page and submits changes through the view. It offers no relationship traversal or table actions. Use **All records → Table settings** with the necessary permissions for [formula editing](formulas.md#editing-and-preview--p25-06).

[View menu](evidence/p2.5-06/view-menu.png) · [Desktop](evidence/p2.5-06/views-1440.png) · [Phone](evidence/p2.5-06/views-390.png) · [Builder](evidence/p2.5-06/builder.png)

## Build a view

1. Open the view selector and choose **New view**. Choose Grid, Gallery, Board, Calendar or Timeline. Board needs a checkbox or single select field. Calendar and Timeline need a date field.
2. Name the view and choose its visibility. Anyone with direct table read access can create a personal view. Owners can also create shared views. **Create view** opens the result.
3. Use **Fields**, **Filter**, **Sort** and **Group** to preview up to 100 rows. On **All records**, choose **Save as view** to keep the layout. In personal views valid changes save automatically. In shared views choose **Save changes**. Use **Customize → Edit view** for the full layout editor.
4. Choose **Customize → Change view type** to save another presentation. The temporary display controls let you inspect the same records without changing the saved type.
5. Rename, duplicate or delete the current saved view from its menu. Deleting removes view-specific grants and layouts. Resolve linked interfaces and reports first. **All records** remains available with table access.
6. Use **Share** to copy a link. Recipients need access. Owners can change visibility or manage grants through **Settings → People**. Remove existing grants before making a shared view personal.

[View builder](evidence/p2-03/builder.png) · [Grouped results](evidence/p2-03/grouped.png)

## Create a matching record

**Add record** starts with the exact equality values for writable fields, even if the grid hides those columns. **Add to group** also fills the writable group field. For example, creating a row in the checked Active group of the planning queue starts with Stage set to Planning and Active checked.

Ranges, exclusions and contains conditions do not imply a unique value. Supply a matching value yourself. Creation validates the entire saved filter in one transaction. A mismatch keeps the draft open for correction. Editing an existing matching record can move it to another group or out of the view.

## Access and scope

- New views created here initially include the current table fields and have no sharing grants. In **Settings → People**, review the shared field selection before granting access. Later table columns require explicit inclusion.
- Hidden columns are still present in record details and API results. Filters organize the view. Use [access rules](access-control.md) for confidentiality. A view does not revoke independent table access.
- Shared layout changes affect everyone using the view. Owners with full scopes manage layouts. The existing **Read and edit** grant permits contextual creation and updates within permitted fields. Read-only users cannot write. Mirrored records cannot be created here.
- If a filter, sort or group references a field the reader cannot access, the server refuses the view. An invalid layout after a schema change can be rebuilt by the owner. Editing shared field selection can change which layouts are valid.

## Query behavior and API

Migration 0013 adds a version and layout to saved views. Existing views start unfiltered. Migration 0054 adds personal ownership, descriptions up to 280 characters, display type and display field. Existing views remain shared and default to grid. Back up before migrating.

The server combines up to 16 filters with AND. Text contains ignores case. Multiple select contains matches one configured option. Empty means null. Numeric and date comparisons use native database types. Formula fields are display-only for queries. Multiple selections and attachments cannot be grouped or sorted. Attachments support presence tests only.

One group field orders groups ascending before up to five sort fields. Nulls appear last. The record ID breaks ties. Filtering and ordering happen before pagination. Groups can continue across pages. Changing records while paging can move results. Use **First page** to restart.

Under `/api/v1/workspaces/{workspace}`, POST to `/views` with a unique `request_id`, `table_id`, `name`, `expected_version` of 0 and a `layout`. For edits include the existing view `id` and current version. The layout uses field UUIDs, so renaming a field preserves its references. A filter value is a string, including `"false"` for unchecked. Omit the value for presence tests.

GET `/views/{view}` returns the authorized fields, layout, version, page, creation defaults and availability. POST `/views/{view}/records` with a unique `request_id`, current `expected_version` and `values` keyed by field ID. Omitted equality values inherit defaults. An explicit null overrides the default and is rejected if it fails a condition. Retry uncertain requests with the original ID and payload.

Run `npm run test:acl` and `npm run test:formula:browser` using current development binaries for access, pagination, creation and Studio regression checks.

## Board display · P6-01 through P6-03

Open **Customize → Board** to group records by a visible single-select or checkbox field. From P6-02, each lane has a filtered total and independent page controls. See [Using a board](phase-6.md#p6-01--using-a-board) for moves, creation and page limits.

Use **My layout** to save the lane, card title, detail order, spacing and starting display for this view. Owners can set the default in **Shared layout**. See [Saved layouts and card settings](phase-6.md#p6-03--saved-layouts-and-card-settings).

## Calendar display · P6-04

Choose **Calendar** on a saved view with a visible Date field. Switch between month and week, select a day to open its agenda or choose **Unscheduled** for records with no date. See [Calendar views](phase-6.md#p6-04--calendar-views).

## Interactive scheduling · P6-05

For a writable date, choose **+ Add on this date**, drag a record onto a day or use **Schedule** and **Reschedule** in the agenda. Review the proposed change and confirm it. See [Interactive scheduling](phase-6.md#p6-05--interactive-scheduling) for clearing dates, filters and concurrent edits.

## Timeline display · P6-06

Choose **Timeline** on a saved view with a visible Date field. Use two dates for inclusive ranges or one for milestones. **Check dates** finds missing or reversed dates across the filtered view. See [Timeline views](phase-6.md#p6-06--timeline-views) for grouping, navigation and zoom.

## Timeline dependencies · P6-07

When a relationship links two occurrences of the current table, select **Dependency** and choose which role comes first. Use **Trace record** to follow links and review conflicts, circular links and unchecked dates. The analysis includes both ends of a link only when both match the saved filters. See [Relationship-based dependencies](phase-6.md#p6-07--relationship-based-dependencies) for permissions and limits.

## Gallery display · P6-08

Choose **Gallery** to browse the saved view as cards. Select a cover attachment, title and up to six details. Choose **Fit image** to see the entire picture, or **None** under **Cover** for a text layout. Open any card to inspect the record. Card settings last until you leave Gallery. See [Gallery views](phase-6.md#p6-08--gallery-views) for preview limits and navigation.

## Summaries · P6-09

Select **Summaries** to count all matching records across pages. Choose **Summary field** to inspect one field or compare all visible stored fields. Numeric totals and averages include zeros and skip missing values. See [Summaries](phase-6.md#p6-09--summaries) for the scope and supported calculations.

The save request also accepts `personal`, `description`, `display` and `display_field`. Set `personal` to true on personal writes. A personal view still requires the current table and field grants. POST a layout to `/tables/{table}/view-preview` for a read-only sample. POST `request_id`, `table_id`, `expected_version` and `personal` to `/views/{view}/delete` to remove a saved view.
