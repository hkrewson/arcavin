# Managed tables, fields and records — P1-03

See [workspace organization](organization.md) for dataset management, table moves and favorites. See [related fields](related-fields.md) for linked records, lookups, rollups and counts.

Implemented locally on 2026-12-17. This milestone adds real managed PostgreSQL tables and a first usable table/record interface. See the P2-01 grid instructions below, [relationships](relationships.md) and [saved views](access-control.md). [P1-04](formulas.md) adds virtual formula fields.

## Use the application

Start the stack with `docker compose up --build -d --wait`. Existing volumes are migrated in place. Sign in with an owner account, then expand a folder under **Datasets**. Use [Find in grid](phase-5.md#p5-01--find-in-grid) to locate a value on the current page.

1. Select **+** beside the dataset, choose **Blank table** and enter a table name. The new grid starts with a **Name** field.
2. Choose **New field** above the grid or **+** at the end of the header. Click a field name to edit it or insert a field to its left or right. Use **Rename table** in the table’s sidebar menu to change the table name.
3. Choose **Add record**. For scalar fields, clear **No value** to enable entry. Empty text, zero and an unchecked checkbox are different values from null.
4. Open a row to edit it in **Record details**. Saving checks its revision. If another writer changed the row, the draft remains and the server rejects the stale save; **Reload latest record** discards the draft and loads the current version.
5. **Delete record** opens an explicit confirmation. Deletion cannot be undone through this UI.

Editors can write tables granted to them. Viewers can inspect granted tables without mutation controls. Schema operations require owner privileges and appropriate token scopes. See [Studio accounts](studio-accounts.md) for browser sessions.

## Field types and wire values

## Create and manage fields

Choose **New field** in **All records**. Name the field, search for its type and choose the corresponding settings. For select fields, add options individually or use **Paste list** for one option per line. Click a color to cycle through the palette. Formula fields open the formula editor. Use [related fields](related-fields.md) to configure a relationship.

New fields start with blank values on existing records. A default applies to new records. **Required** checks all existing rows, so populate an empty column before requiring it on a populated table. New local fields on mirrors allow blanks and have no default. Source fields keep their source type and values. Schema managers can change the local name or description.

- Open **Fields** to search, show or hide columns, pin up to three and change their order. Drag a row or choose its position using the control at the left. These table preferences are personal. Hiding a column leaves the field available in record details and exports. Use permissions to restrict access.
- Choose **Manage fields** from **Fields** or **Table settings** to filter by type or origin. Select a row to edit the definition across the table. Hover over or focus **ⓘ** to read a description. With schema access, click it on the table to edit up to 280 characters.
- Click a header to insert a field, duplicate a definition, fit the column, or start a filtered, sorted or grouped view. Preview and save the view to keep those record settings. Saved views have their own field visibility and personal layout. Their field projection is fixed at creation.
- **Check conversion** tests a proposed type or option change in a transaction and rolls it back. **Save field** checks again before committing. Clear incompatible defaults and rules first. Existing select values must still match an option.
- Owners with write and schema access can copy stored values into a new local field of the same type with matching options. Attachments, related fields and formulas do not support copying values. Check access first because a new field inherits table access.
- **Delete field** permanently removes a local stored field and its values. Dependencies such as a saved view projection, report, formula, access rule or relationship can block deletion. Use **Hide field** to remove a column from your layout while preserving data.

[Fields](evidence/p2-01/fields.png) · [Create a field](evidence/p2-01/field-create.png) · [Manage fields](evidence/p2-01/manager.png) · [Phone](evidence/p2-01/fields-mobile.png)

Migration 0055 adds descriptions and select colors. Create and update accept optional `description`, `option_colors` and `settings` containing `rules` and `default_value`. Creation can include `copy_values_from`. Update supports `preview: true` for a rolled-back check. POST to the field’s `/delete` route with `request_id` and the table’s `expected_version` to remove a field.

Migration 37 adds optional validation metadata. Existing fields have no additional constraints until configured. Schema managers can send `POST` to `/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/validation` with `expected_version` (the table version) and a `rules` object containing booleans `required`, `unique` and optional string bounds `minimum`, `maximum`. The response reports `total`, `invalid`, `missing`, `duplicates`, `outside` and `examples`. Use `PUT` at the same path with a new `request_id` and the same settings to activate. Set both flags to false and omit both bounds to clear. Activation advances field and table versions. Invalid current records or stale versions return 409. Writes violating active rules return 400 with `field_validation` or `duplicate_value` without revealing the conflicting value or record.

| Type | API JSON value | PostgreSQL storage | Initial limits |
|---|---|---|---|
| Text | String or null | `text` | 10,000 characters; no NUL |
| Decimal | **String** or null | Unconstrained `numeric` | Up to 20 integer and 18 fractional digits; no rounding, exponent syntax, NaN or infinity |
| Checkbox | Boolean or null | `boolean` | `false` differs from null |
| Single select | One configured string or null | `text` with a check constraint | 1–50 distinct nonempty options; up to 120 characters each |
| UUID | UUID string or null | `uuid` | Normalized UUID; not a relationship/link field |
| Multiple select | Array of distinct configured strings or null | `jsonb` | 1–50 choices configured as for single select. Clear all selections to store null |
| Currency | Decimal string or null | `numeric` | One uppercase three-letter code in `options`. Same precision as Decimal |
| Percentage | Decimal string or null | `numeric` | Percentage points. Use `"12.5"` for 12.5% |
| Rating | String from `"1"` to `"5"` or null | `numeric` | Whole stars |
| Date | `"YYYY-MM-DD"` or null | `date` | Calendar date, years 0001–9999 |
| Collaborator | Active human workspace member UUID or null | `uuid` | One person per cell |
| Attachment | `{"name":"note.txt","data":"SGk="}` or null | `jsonb` | One file up to 65,536 bytes, standard base64, plain file name up to 255 UTF-8 bytes |

Decimal validation uses strings throughout. For example, `"9007199254740993.123456789012345678"` survives API, database and UI round trips exactly. Leading integer zeroes and trailing fractional zeroes are normalized; `"-000.00"` becomes `"0"`. JSON numbers are rejected for decimal fields so binary floating-point loss cannot silently enter through the API. No fixed display scale is stored yet.

Table and field names are trimmed, nonempty, at most 120 characters, and cannot contain control characters. Names are unique within their parent, with case-sensitive PostgreSQL equality. Immutable UUIDs identify tables, fields and records. API value maps use field UUID keys, not display names. Renaming a table or field changes metadata only; physical identifiers and stored values are preserved.

Limits: 1,000 catalog tables per workspace, 100 fields per managed table, 256 KiB JSON body for record writes including related creation and view edits, 16 KiB for other Studio mutations, and 1–200 records per page (default 100). The UI requests 100. These are bounded alpha defaults, not benchmarked production capacity guarantees.

## HTTP contracts

See generated `contracts/openapi.json` for authoritative request/response schemas. All routes require the existing bearer authentication and workspace/table policy.

| Method | Path under `/api/v1/workspaces/{workspace}/tables` | Operation |
|---|---|---|
| GET / POST | `/` | List visible tables / create managed table |
| GET / PATCH | `/{table}` | Read schema / rename table |
| POST | `/{table}/fields` | Add typed nullable field |
| PATCH | `/{table}/fields/{field}` | Rename, convert, edit choices or reposition a field |
| GET / POST | `/{table}/records` | Page through / create records |
| GET / PATCH / DELETE | `/{table}/records/{record}` | Read / update / delete a record |

The collection path has no trailing slash in actual requests. Every managed mutation requires a non-nil UUID `request_id`. Table creation needs `name`. Field creation needs `name`, `kind`, optional `options`, and `expected_version`. All schema edits—including field rename—compare `expected_version` to the **table** revision. Record creation needs a `values` map. Record update needs `expected_revision` and a nonempty `values` map; omitted keys retain their current values, explicit null clears a field. Delete takes a JSON body containing `request_id` and `expected_revision`.

An omitted key on record creation starts as null. Record reads return all current field IDs, including null values. Records have server-generated IDs and revisions beginning at one. Updates increment the revision once. A missing/stale record on update or delete yields 409; reading a missing record yields 404.

Pagination uses `?limit=100&after=<record UUID>`. Results are ordered by immutable UUID and return `next_cursor` when another page exists. This is keyset pagination, not a consistent multi-request snapshot: concurrent inserts/deletes may affect later pages. UUID order is not creation order. Snapshot extraction for sync is P1-07.

Schema and record mutations also require table read permission because their responses include schema/values. Creating a table requires workspace administration plus `table_schema` and `table_read`, with no table ceiling. A token's scopes and table restrictions apply even to owners. Hidden tables yield 404; denied operations on visible tables yield 403. Arbitrary SQL is never accepted.

## Retry and concurrency guarantees

Retry the **same request ID and same payload** after a network timeout or uncertain response. A command receipt is scoped to workspace and principal, survives restart, and returns the original result without repeating the write or event. A different payload/route with the same ID yields 409. Renewing a token for the same principal can safely retry; another principal cannot access its receipts. Current authentication and authorization are always checked before replay, including after grant/token revocation.

Concurrent copies of the same command serialize under a transaction-level advisory lock. Table/field provisioning, value mutation, the receipt, audit and outbox commit together. Failure anywhere rolls back all of them, including PostgreSQL DDL. Row updates/deletes compare the expected revision in SQL. Concurrent different commands using the same revision produce one success and one conflict.

A replay returns the original response, which may describe an older revision or a subsequently deleted record; it does not recreate deleted data. Fetch current state when needed. Receipts are retained indefinitely in this milestone and may contain the original response's record data. No receipt pruning, permanent-erasure policy or retention administration is implemented yet. Audit/outbox payloads contain identifiers/revisions, not record field contents.

The UI keeps pending command IDs in component memory for retrying an unchanged action after an uncertain result. A full reload or leaving/remounting Tables loses that client retry context. After such an interruption, inspect existing records before submitting a new create. Durable client command recovery is deferred; server idempotency is available to API clients that retain IDs.

## Module and database ownership

`crates/managed` owns schema and record commands behind one module interface. Its internal catalog, record, value-validation and transaction modules keep HTTP handlers thin. Future MCP and scripting adapters must call these same commands.

`0002_managed_tables.sql` adds field registrations, command receipts and two narrowly scoped provisioning functions. Runtime retains no general schema-creation privilege. The functions run as the migration owner, fix `search_path` to `pg_catalog, pg_temp`, revoke PUBLIC execution, take UUIDs only, and derive identifiers from registered metadata. They expose only supported create-table/add-field operations. All dynamic record SQL uses UUID-derived identifiers and a fixed type vocabulary; user values use bind parameters. Display names never become SQL identifiers.

Physical tables live at `workspace.t_<uuid-without-dashes>`; columns at `f_<field-uuid-without-dashes>`. This leaves native typed columns available for later relationship constraints, SQL analysis and formula work. Runtime DML grants are installed when a table is provisioned. The trusted runtime/database credential is still more privileged than an individual user; permission decisions remain in Rust rather than PostgreSQL RLS.

Schema changes lock the table registration exclusively; record commands hold a shared lock while validating and executing against its fields. Grant rows and identity/token membership are locked during protected commands, so grants/revocation cannot silently race an authorized mutation. Managed mutations use five-second statement and two-second lock timeouts; an uncertain commit can be resolved using the same request ID.

## Verification and remaining scope

`npm run test:managed` extends the isolated identity integration suite. It exercises all field types, exact decimals, null/empty/false distinctions, unknown keys, safe renames, same-ID concurrent retries, stale/concurrent revisions, paging, permissions, schema/record rollback, receipt replay after failure, restart persistence, migration drift and the full 100-field width. It never resets the development workspace.

`npm run test:managed:browser` additionally launches an isolated Vite server on port 5176 and drives real browser CRUD against the temporary Rust/PostgreSQL deployment. It creates a table, adds five field types, creates/edits/deletes records and verifies viewer access. Browser and temporary database/container cleanup run afterward. Desktop/mobile screenshots and a live result record are saved under `docs/evidence/p1-03`. Unit/browser tests cover denial, decimal validation, draft retention, retry ID reuse, revoked sessions, keyboard access and accessibility checks.

## Grid controls · P2.5-04

[Desktop grid](evidence/p2.5-04/grid.png) · [Field menu](evidence/p2.5-04/menu.png) · [Phone menu](evidence/p2.5-04/phone.png)

Open **Table settings** (••• beside the table name) and choose **Compact**, **Standard** or **Comfortable**. The change previews your personal [appearance](appearance.md) across Studio. **Save changes** keeps all pending personal appearance changes. **Revert** discards them. Finish any shared defaults preview before changing personal density. The theme determines base row height. Narrow screens use a 42 px minimum.

Click a field name or press **Alt + ↓** in its column. The menu includes the actions your current access permits. **Fit to visible values** measures the heading and formatted values on the loaded page, within the 110–580 px width range. **Reset column width** restores 184 px. Both affect this browser only. Changing field order affects the shared table.

Choose **Table settings → Shortcuts** for a keyboard guide. Double-click or tap an editable cell to start an edit. Multi-select and attachment edits open record details. An invalid value or revision conflict leaves the editor open. Escape cancels the draft. Reload the table before retrying a stale revision.

| Keys | Action |
|---|---|
| Arrows, Home, End | Move one cell or jump to the first or last field of the row |
| Ctrl or Command with an arrow, Home or End | Jump to an edge or corner of the current page |
| Page Up or Page Down | Move by a screen of rows within the loaded page |
| Enter or F2 | Begin editing a focused cell |
| Enter or Shift + Enter during editing | Save and move down or up |
| Tab or Shift + Tab | Move forward or backward across fields, saving an active edit |
| Space or Shift + Space | Toggle an editable checkbox or select the row for bulk actions |
| Left or right on a heading | Focus the adjacent heading |
| Down on a heading | Open field options |
| Up, Down, Home, End in the menu | Navigate available actions |
| Escape | Dismiss the menu or cancel an edit |

With no rows selected, choose **CSV** for [transfers](csv-and-bulk.md). Selecting rows reveals the available bulk actions. Saved views continue to use their dedicated access rules and editor.

Run `npm run test:browser` for simulated conflicts, read-only actions and touch input. With a disposable database, run `npm run test:formula:browser` for the complete grid walkthrough and `npm run test:accounts:browser` for density persistence.

## Studio grid · P2-01

[Field menu screenshot](evidence/p2-01/field-menu.png)

Click a column heading to open its options. Drag a header to change your own column order. Use **Edit field → Shared field order → Table position** to move a field for the table. Drag a header divider or focus it and press the left or right arrow to resize. Double-click a divider or use **Reset column width** to restore the default. **My layout** saves personal widths, order and pins separately for each table and saved view. See [personal grid layouts](phase-5.md#p5-10--personal-grid-layouts).

- Select a cell and use the arrow keys to navigate. Double-click, press Enter or F2, or start typing in a text, decimal or UUID cell. Enter saves and advances down. Tab moves across. Escape cancels. Leaving the input also attempts to save.
- Space toggles an editable checkbox. Delete or Backspace clears a focused cell to null. Use record details when you need to distinguish null from empty text explicitly.
- [Select and copy a rectangular range](phase-5.md#p5-03--select-and-copy-a-range) or [preview a paste or fill](phase-5.md#p5-04--paste-and-fill) across visible cells. Studio checks revisions and applies the entire change in one transaction.
- Open [Change history](phase-5.md#p5-05--change-history-and-undo) in Tables to inspect recent edits and undo eligible changes.
- Close record details to resume inline editing and field changes. Saved views keep their own record editor. Source columns allow local display name changes. Formula headers open the formula editor. Edits to stored fields cannot replace a formula or change its inputs' types while they are referenced.
- New fields inherit table access. Review [access rules](access-control.md) before adding sensitive data to shared tables.

Migration 0011 enables zero-based `position` for field creation, field updates and formula saves. Omit it to append new fields or preserve existing positions. Field PATCH takes the name and table version alongside the request ID and optional `position`, `kind` and `options`. A conversion locks the table, checks that every stored value round-trips exactly through its new type, replaces type constraints and advances affected record revisions. Source fields, formulas and native relationship keys cannot be converted. An unavailable choice, duplicate name, incompatible value or stale table version rolls back the transaction. Plan conversions on large tables when other writers can wait.

Run `npm run test:formula:browser` against current development images for the grid, field changes and formula regression checks.

## Expanded fields · P2-02

[See the grid with expanded fields](evidence/p2-02/fields.png). Back up before migrating to version 12. Existing fields keep their types and values.

Choose a type from the field header or **+**. Edit scalar values in the grid. Double-click multiple select or attachment cells to open record details. Check several options, choose a file or remove it, then save. The clipboard uses a JSON array for multiple selections and the file name for attachment copies. Add files through the file picker.

- Currency starts at USD in Studio. The code labels the amount. Changing it performs no exchange calculation. Percentages use percentage points. For a percentage of a fee, use `{Fee} * {Progress} / 100`. Ratings, percentages and currency are numeric formula inputs.
- A visible collaborator field exposes the active workspace members’ display names and IDs. Assignments confer no permissions. Disabled members cannot be assigned. Old assignments keep their IDs. Review access before sharing.
- Attachments travel with records, retry receipts and database backups. They increase page and backup size. Removing one from a cell leaves historical copies in receipts and backups. Files are downloaded as binary data without preview or malware scanning. Only open files you trust. The combined request limit includes base64 overhead and other fields.
- Clear existing values before converting to or from a different attachment, collaborator or multiple select type. Removing a selection option in use fails. Existing formula and relationship protections apply.

Run `npm run test:formula:browser` for the database and Studio checks.

## Record drawers · P2.5-05

On **All records**, use the row number to open a record beside the grid. At widths of 1100 pixels or less, the drawer keeps keyboard focus inside and the grid becomes inactive. At 800 pixels or less, the drawer fills the screen. **Add record** opens a blank drawer. Short edits still work directly in the grid.

- **Previous record** and **Next record** step through the current page. A linked record outside that page opens by ID without a page position.
- **Fields** and **Related records** move focus within the drawer. Choose a relationship path and select a record to follow it. The destination table opens with that record in its drawer. Link, unlink and create actions depend on the relationship and your permissions.
- **Back** revisits the previous record, reloads its table and related page, and restores scroll position and focus to the original link when available. Studio keeps up to 20 steps in memory. It retrieves fresh data under current permissions on each visit.
- **Escape** or **Close drawer** returns focus to the opener when available. If you change a field, Studio asks before discarding your draft when you close the drawer or navigate to another record. Save before refreshing the browser. Drafts are temporary and access changes can close an editor.

[Saved views](saved-views.md) use the same drawer with authorized view endpoints and no relationship traversal. This change requires no database migration.

The browser suite checks stepping, draft protection and focus. Run `npm run test:formula:browser` for managed editing and `npm run test:studio` for relationship traversal with disposable data.

[Desktop drawer](evidence/p2.5-05/drawer.png) · [Relationship exploration](evidence/p2.5-05/relationship.png) · [Phone drawer](evidence/p2.5-05/phone.png)

## Creation defaults

Migration 38 stores optional typed field defaults. Schema managers use `PUT /api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/default` with `request_id`, the current table `expected_version` and a typed `value`. Use JSON null to clear. Decimal, percentage, currency and rating values use strings. A successful change advances table and field versions. Reuse the same request ID and payload for an uncertain retry.

Field metadata includes `default_value` when set. Omit the field from a create request to inherit its default. Explicit null bypasses inheritance. The same behavior applies to each row of a batch. View responses provide filter-derived suggestions separately in `defaults`. See [contextual defaults](phase-5.md#p5-07--contextual-defaults) for precedence.
