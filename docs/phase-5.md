# Phase 5 · Everyday work in Studio

The proposed sequence follows a common task. Find the right records, change several values confidently, and review or reverse a mistake. The first milestone works within the current page. The second milestone uses the server to search the entire authorized result set.

| Milestone | Scope | Acceptance criterion |
| --- | --- | --- |
| P5-01 | Find in grid | Locate visible cells in tables and saved views, move between matches and return to keyboard navigation. |
| P5-02 | Search across pages | Search an authorized table or filtered view without loading every page. Apply field access before computing results or counts. Open a match in context. |
| P5-03 | Range selection and copy | Select a rectangle with pointer or keyboard. Copy visible cells in display order and distinguish range selection from row actions. |
| P5-04 | Multi-row paste and fill | Preview typed changes, mark invalid cells and commit a bounded batch atomically. Reject stale revisions and protected columns. |
| P5-05 | Change history and undo | Identify the actor and changed fields. Reverse supported local edits only while revisions and permissions still allow it. |
| P5-06 | Field validation | Add required values, uniqueness and range rules. Show existing violations before activation and enforce rules across write paths. |
| P5-07 | Contextual defaults | Show which values come from filters, groups, linked parents or field defaults. Explain conflicts before saving. |
| P5-08 | Linked record editing | Search related records, link multiple items and create a related record in context when permitted. |
| P5-09 | Formula troubleshooting | Inspect intermediate values, variables and dependency errors for a chosen record within its access rules. |
| P5-10 | Personal grid layouts | Save column widths, order and pinned fields per user and view. Shared visibility and permissions remain authoritative. |
| P5-11 | Deployment acceptance | Exercise large tables, concurrent edits, permission changes, keyboard and touch workflows, backup recovery and release rollback. |

Warehouse source columns remain protected. Undo covers eligible local changes only. No grid action initiates an outbound publication.

## P5-01 · Find in grid

Open **Tables** or a saved grid under **Views**. Choose **Find** or focus a cell and press **⌘ F** or **Ctrl F**. Outside the grid and inside editing controls, the browser keeps its normal shortcut.

1. Type a literal phrase. Matching ignores case and counts each matching cell once. Choose a field to narrow the results.
2. Use **Enter** or **Shift + Enter** in the search box to move forward or backward. Navigation wraps at either end. The outlined cell is the current match.
3. Choose **Go to cell** to close Find and focus that cell. Press **Escape** in Find to return to the starting control.

Find uses the displayed values on the current page, including formatted numbers, collaborator names, attachment names and formula errors. It excludes hidden columns, collapsed groups and attachment contents. Expanding a group updates the matches. Local Find makes no search requests, saves no query and leaves filters, record selection and stored values alone. Changing pages starts a fresh grid.

[Desktop example](evidence/p5-01/find-1280.png) · [Narrow layout](evidence/p5-01/find-320.png)

Run `npm run check`, `npm run test:browser` and `npm run test:responsive -- --grep 'grid find|grid stays navigable'`. The browser fixtures include keyboard focus, wrapping, column scope, no results, accessibility, narrow layouts and saved view visibility.

## P5-02 · Search all pages

In **Tables** or **Views**, open **Find**, enter a phrase and optionally select a field. Choose **Search all pages** to search from the beginning of the current table or saved view. Studio requests only results for the selected scope. It skips empty batches automatically. Choose **Next results** to continue, **Start over** to return to the beginning or **This page only** to return to local Find. Editing the query or field returns to local Find.

Each result represents one record and shows an excerpt from its first matching visible field. Counts describe the current batch. Select a result to reload the grid at that record and focus the matching cell. Filters and sort order stay in effect. All-page search includes records inside collapsed groups. Group folding only affects local Find. Jumping reloads the page with groups expanded.

Search checks display text, including formula errors and attachment names. It does not search attachment contents, hidden columns or raw collaborator identifiers. Search does not change records, view definitions or selection rules. Use up to 120 characters. Empty queries are rejected.

[Saved view search example](evidence/p5-02/all-pages.png)

### API and access

Send a POST to `/api/v1/workspaces/{workspace}/search` with exactly one of `table_id` and `view_id`, its current `version`, and a literal `query`. Optional `field_id` limits the search to one visible column. The request body keeps the phrase out of the URL.

Each call checks current permissions and reads up to 100 records in normal grid order. The response contains `hits` with `record_id`, `field_id`, `excerpt` and the cursor immediately preceding that record. To open a result, use its `after` on the original table or view reader. To continue searching, use the response's `next_cursor` as the next request's `after`, including when no records matched. A null continuation ends the scan.

The server uses bounded reads without a separate search index. A sparse match on a large table can require many requests. Each batch reads its own database snapshot. Concurrent edits can move records between batches. Restart the search after changes. Revoked access, changed versions and interrupted requests clear the displayed results when detected.

Run `npm run api:check`, rebuild the local API image and run `npm run test:acl` for the database checks. The fixtures cover field restrictions, formula dependencies, view-only grants, revocation, hidden fields, filter and sort order, Unicode, literal punctuation, a match on record 205 and 204 matches across sorted pages. Run `npm run test:responsive -- --grep 'grid find'` for browser navigation and interrupted requests.

Deploy the matching API and Studio builds together. No migration or agent update is required.

## P5-03 · Select and copy a range

In **Tables** or **Views**, select a rectangle on the current page. The footer reports rows × columns and the number of selected cells. Checkboxes still select whole records for row actions.

| Input | Action |
| --- | --- |
| Mouse | Drag between opposite corners, or click the first cell and Shift-click the last. |
| Keyboard | Focus a cell. Hold Shift and press arrows to grow or shrink the range. Shift with Home, End, Page Up or Page Down extends it farther. |
| Touch | Choose **Select cells**, tap a starting cell and tap the opposite corner. Tap another cell to change the end point. |
| Copy | Press **⌘ C** or **Ctrl C** with a cell focused, or choose **Copy range**. |
| Finish | Press **Escape** in the grid or choose **Clear range** to resume normal editing. |

[Table selection](evidence/p5-03/table.png) · [Grouped view selection](evidence/p5-03/view.png)

Ranges follow visible row and field order even when selected backwards. Copy excludes hidden columns, collapsed records, group headings and row controls. A change in the visible row or column order clears the range. Values are read from the current grid at copy time. A range does not cross page boundaries. The copy button needs browser clipboard access. The keyboard shortcut works through the normal copy event.

Range copy writes plain text with tabs between fields and line breaks between records. Tabs, quotes and line breaks within a value use quoted fields with doubled quotes. Empty and null cells both copy as blank. Exact decimal strings, including negative numbers, retain their digits. Ranges use collaborator names, attachment names and relationship labels. Multiple selections copy as JSON arrays of choices. Attachment contents stay out of the clipboard. Text that could be interpreted as a spreadsheet expression receives a leading apostrophe. Receiving software may apply its own type conversions.

Clear the range before editing one cell. Delete and direct typing are blocked while a range is active.

Run `npm run test:responsive -- --grep 'grid range|grid find|grid stays navigable'`, `npm run test:csv`, `npm run test:browser` and `npm run check`. Tests exercise both copy paths with simulated clipboard data, keyboard and pointer extension, touch selection, grouped views, clearing on collapse, and the return to normal editing.

## P5-04 · Paste and fill

In **Tables** or **Views**, focus a cell and press **Ctrl V** or **⌘ V** to preview tab-separated text. The rectangle starts at the focused cell. For an existing selection, paste one value to repeat it throughout the rectangle or paste a block of exactly the same dimensions. An open text editor still accepts ordinary text paste.

Select a range and choose **Fill down** to repeat its top row into the rows below, or **Fill right** to repeat its leftmost column across each row. Both use the displayed order on this page, skipping collapsed groups and hidden fields. Only existing records participate. A block that exceeds the page or visible columns is rejected.

Review the row numbers, field names and before and after values. Invalid cells appear first. Cancel and correct the source if needed. **Apply changes** requires a valid preview with at least one change. The server checks permissions, schema, view filters and record revisions again. If a conflict occurs, refresh and preview again. If delivery is uncertain, retry from the same preview to reuse its request ID.

[Paste preview](evidence/p5-04/paste.png) · [Invalid budget](evidence/p5-04/invalid.png)

- Bare blanks clear values. Quoted empty text (`""`) preserves an empty string. Quote text containing tabs or newlines and double embedded quotes. A trailing line break terminates the last row.
- Use exact decimal strings, dates in YYYY-MM-DD format, true or false for checkboxes, existing choices, JSON arrays for multiple selections and member IDs for collaborators. Copied display names and spreadsheet safety prefixes remain literal text.
- Fill sources and targets must be editable. Attachments, relationships, calculated values and source-owned columns are excluded. Clipboard text and the [batch request](csv-and-bulk.md#limits-and-api) must each fit 256 KiB.

Run `npm run test:responsive -- --grep 'grid range'` for the browser workflows and `npm run test:managed`, `npm run test:acl` and `npm run test:csv` for transaction, access and parsing checks.

## P5-05 · Change history and undo

Open a table and choose **Change history** to review up to 50 recent visible edits across all pages. Each entry shows the editor's current display name, time, current field names and affected record count. Expand the count for record IDs. Use **Refresh history** for changes made while the dialog is open.

[History panel](evidence/p5-05/history.png)

Choose **Undo**, review all affected records and fields, then choose **Confirm undo**. The original editor needs current table and field write access. The server checks the schema version and the revision of every changed record. A later edit to any field on an affected row prevents the whole undo. Successful undo restores only the changed values, advances revisions, marks the entry undone and emits an audited batch update. It can trigger automations. It cannot recall external actions. There is no redo or sequential rewind through stale revisions.

- Tracking begins with migration 36. It covers direct managed record updates, including edits through saved views, bulk edits, paste and fill. Unchanged values and fill source rows are excluded. A batch has one history entry.
- Review and undo require direct table access. History omits an entry if any changed field is inaccessible. A view-only grant cannot be used to inspect table history.
- Creation, deletion, link operations, schema changes, synchronization and automation scripts are outside this edit history. Attachment changes and edits exceeding the 1 MiB prior-value budget have summary entries only.
- Prior values stay in the database and its backups. Undo clears its saved values. Each new tracked edit clears prior values outside the latest 50 entries for the table. Summary metadata remains. This is a count limit and has no time-based expiry.

### History API

Use `GET /api/v1/workspaces/{workspace}/tables/{table}/records/history` for summaries. The response excludes prior values. Send `POST` to the same endpoint with `change_id` and a unique `request_id` to undo. Retry an uncertain request with both IDs unchanged. Refresh after a conflict.

Run `npm run test:managed`, `npm run test:acl`, `npm run test:responsive -- --grep 'grid history'` and `npm run check`.

## P5-06 · Field validation

In **Tables**, click a field name and choose **Edit field → Field validation**. Select rules, then choose **Check records**. Studio checks the whole table, including records outside the current page or filter. The report counts affected records once overall, lists counts by reason and provides up to ten example record IDs. Duplicate counts include every record sharing a value. A record may fail several rules.

[Validation preview](evidence/p5-06/rules.png)

Correct existing data or adjust the rules and check again. **Apply rules** becomes available after a clean scan. Saving repeats the scan under a schema lock and installs the constraints in the same transaction. A conflicting write, timeout or schema change stops activation. No existing values are rewritten.

| Rule | Behavior |
| --- | --- |
| Required | Rejects missing values, nulls and whitespace-only text. Zero and false are valid. |
| Unique values | Compares non-null values across the table. Text is case-sensitive, with whitespace preserved. Empty strings participate. Numeric equivalents such as 1 and 1.00 compare equal. |
| Minimum and maximum | Each bound is optional and inclusive. Use exact decimal strings for decimal, currency and percentage fields, 1 through 5 for ratings and YYYY-MM-DD for dates. |

Unique values are available on text, numbers, dates, single selections, collaborators and UUIDs. Checkboxes, multiple selections and attachments support required values only. Source columns, formulas and relationship fields are excluded. Local mirror fields stay nullable so that incoming records can be created. Optional uniqueness and range rules also cover retained mirror rows.

Use **Clear rules**, **Check records** and **Apply rules** before changing a constrained field's type or options. Renaming and moving fields preserve their rules. Rules apply to every write, including imports, paste, fill, forms, automation scripts and undo. An undo can fail if another record now holds the earlier unique value. The server checks uniqueness across all records even when a client preview only sees a selection. A rejected batch leaves every record unchanged. Unique constraints are immediate, so swapping two unique values directly can fail.

Review forms, saved views and field permissions before making a field required. People who cannot supply a required value may lose the ability to create records. Large tables may need a maintenance window for the scan and index creation.

Run `npm run test:managed`, `npm run test:acl`, `npm run test:csv` and `npm run test:responsive -- --grep 'field validation'`.

## P5-07 · Contextual defaults

In **Tables**, click a field name, choose **Edit field → Field default**, enter the starting value and choose **Save default**. Use **Clear default** to remove it. An empty text string is a real default. Neither action edits existing records.

In new-record forms, **Starting values** shows which inputs have defaults, which source supplied each one and whether you changed it. Use **Restore** beside an edited value to return to its starting point. A linked child form shows the parent separately and reserves the reference for the relationship.

[Filter conflict and starting values](evidence/p5-07/defaults.png)

| Source | How it affects creation |
| --- | --- |
| Field default | Supplies an omitted editable field. False, zero and empty text are preserved. |
| Saved view | Equality supplies the typed filter value. An empty filter supplies null. Other filters constrain the submitted value without guessing an input. |
| Selected group | **Add to group** supplies its group value, including a blank group. A fixed filter on the same field takes priority. |
| Linked parent | A native relationship supplies the selected parent's record ID. A platform relationship creates the link alongside the child. A conflicting reference is rejected. |
| Explicit input | Overrides suggestions, including an explicit null. All field rules and saved-view filters must still pass. |

Studio checks visible form inputs before submission. The server enforces view membership, parent references, permissions and field rules in the creation transaction. Group selection is a starting suggestion. Changing the group value can place the record in another group. Defaults never refill blanks on edits. Unmapped CSV fields inherit eligible defaults, while mapped blanks explicitly clear a value.

Defaults are fixed typed values on writable managed fields. Mirrors, computed and relationship fields, attachments and unique fields are excluded. Clear a default before changing its field type or options. A collaborator must still be eligible when the default is used. A default does not grant access to a field.

Run `npm run test:managed`, `npm run test:acl`, `npm run test:relationships` and `npm run test:responsive -- --grep 'contextual defaults|interface builder creates in context'`.

## P5-08 · Linked record editing

Open a record, choose **Related records**, then select a relationship path. **Link existing record** searches available records by visible value or record ID. Select up to 100 children across searches and pages, review the selection and confirm once. From the child side, select one parent. To change parents, first remove the existing association. Both records remain. A required reference can prevent removal.

Use **Create related record** to add a managed child with the current parent and applicable defaults. Imported source relationships remain read-only. See [relationship permissions and requests](relationships.md) and the [selection preview](evidence/p5-08/links.png).

Run `npm run test:relationships` and `npm run test:responsive -- --grep 'linked record picker'`.

## P5-09 · Formula troubleshooting

Open an existing record and choose a **Saved formula**, or choose a saved definition and preview record in **Formulas & variables**. Select **Inspect saved formula** to see the evaluated steps. Check the input values and variable revisions, then expand any upstream formulas. **Refresh calculation** requests a fresh snapshot.

The inspector uses saved values. Draft edits stay in the editor. A record revision mismatch prompts a reload. See the [troubleshooting guide](formulas.md#troubleshooting-a-saved-formula) and [example trace](evidence/p5-09/trace.png).

Run `npm run test:formula`, `npm run test:acl` and `npm run test:responsive -- --grep 'formula troubleshooting'`.

## P5-10 · Personal grid layouts

In a table or saved view, open **My layout**. Enter widths from 110 to 580 pixels, move columns with the arrows and pin up to three columns at the start. Choose **Save layout** to apply your changes across devices. **Cancel** discards the draft. **Reset layout** immediately returns this grid to shared order, standard widths and the default first-column pin. Pins pause when the grid is narrower than 640 pixels or would leave less than 240 pixels for scrolling.

Table header drags and divider adjustments save directly to your personal layout. Dragging across the pin boundary changes which columns occupy the pinned positions. The field menu's **Shared field order** section still changes the schema for everyone with access. Columns added after a personal layout was saved appear at the end. Existing browser-only widths had no account identifier and are ignored.

The server scopes each preference to the authenticated principal, workspace and table or saved view. It checks the current readable fields and shared view visibility on every request. Personal order applies to grid navigation, selection and paste. It leaves shared filters, grouping, sorting and field permissions unchanged. If a newer layout was saved elsewhere, use **Retry layout** to load it before making another change.

Migration 39 adds the preference store. GET and PUT use `/api/v1/workspaces/{workspace}/grid-layouts/{kind}/{target}`, where kind is `table` or `view`. PUT accepts a request ID, expected version and ordered columns with field IDs, widths and pin flags. An empty list resets the preference while advancing its version.

[Layout controls](evidence/p5-10/layout.png) · Run `npm run test:acl`, `npm run test:migrations` and `npm run test:responsive -- --grep 'personal grid layout'`.

## P5-11 · Deployment acceptance

The [Phase 5 acceptance report](phase-5-acceptance.md) covers large-table search, overlapping writes, keyboard and touch selection, permission changes, recovery and migration 39 rollback. The acceptance fixtures use isolated databases.
