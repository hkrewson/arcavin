# Phase 6 · Visual workflows in Studio

Start with a saved view of projects. Move a project through stages on a board, schedule its review on a calendar and see which other projects depend on it. Each display should use the same records, filters and access rules. Changing how a view looks should never alter a record.

## Proposed sequence

| Milestone | Scope | Acceptance criterion |
| --- | --- | --- |
| P6-01 | Interactive boards | Group the current page into lanes, open a card, create in context and confirm a move by pointer, keyboard or touch. |
| P6-02 | Whole-view boards | Count all authorized matches and page each lane independently. Verify moves across page boundaries without missing or duplicating cards. |
| P6-03 | Saved layouts | Let owners choose shared lanes, card titles and details. Persist personal display choices and handle renamed, removed or restricted fields. |
| P6-04 | Calendar | Browse by month or week, distinguish dates from local times and find unscheduled records. |
| P6-05 | Scheduling | Create on a date or preview and confirm a reschedule. Cover time zone changes, invalid ranges and stale edits. |
| P6-06 | Timeline | Display ranges and milestones by group, zoom the time window and surface missing dates. |
| P6-07 | Dependencies | Trace linked predecessors and successors within access rules. Flag cycles and schedule conflicts without moving other records automatically. |
| P6-08 | Gallery | Browse cards with authorized attachment previews, selected details and a fallback when no image is available. |
| P6-09 | Summaries | Calculate counts and numeric summaries over the full filtered view. Verify that access changes also update totals. |
| P6-10 | Interface integration | Embed visual views in interface pages and verify published audience permissions and allowed actions. |
| P6-11 | Deployment acceptance | Rehearse upgrades, restore and rollback. Test large datasets, concurrent edits, permission changes, accessibility and touch on the release build. |

## P6-01 · Using a board

1. In **Views**, open a saved view with a visible single-select or checkbox field. Choose **Board**. **Lanes by** initially uses a compatible grouping field when available.
2. Choose a field such as Stage. A blank value goes into **Unassigned**. An unchecked checkbox has its own lane. Scroll horizontally to reach more lanes on a phone.
3. Select a card title to open the record drawer. Cards use the first visible text field when available and show up to three additional details.
4. Drag a card to another lane or use **Move** and select a destination. Review the proposed change and choose **Confirm move**. Cancel leaves the record untouched. Each move sends just the lane field with record, table and view revision checks. If another edit intervenes, review the refreshed result before trying again.
5. Use **+** in an eligible lane to open the record editor. The lane supplies an initial value when the saved view has no default for that field. Review other defaults and required fields before saving.

The board respects view filters, field rules and write permissions. A read-only lane field still supports browsing. Returning to **Grid** preserves the shared layout. Through P6-02, board mode and lane choice are temporary. In P6-01, counts and cards cover **only the current grid page**. An empty lane may contain records on another page. A move can change where a record appears in the saved sort order.

[Desktop board](evidence/p6-01/board.png) · [Narrow read-only board](evidence/p6-01/phone.png)

## P6-02 · Whole-view boards

The number above the lanes covers the entire filtered view. Each heading counts every matching card in that lane. Use the arrows under a heading to page through that lane. Other lanes keep their page positions. If the last card on a page moves away, the lane returns to its last available page. Sorting still determines where a moved card appears. **Export visible cards CSV** exports the loaded pages only.

[Board with independent page controls](evidence/p6-02/lanes.png) · The browser fixture uses three cards per page to show both controls in a compact example.

Studio requests the saved view with `?board=<field UUID>`. An optional `pages` parameter supplies comma-separated, zero-based page numbers in option order, with blanks last. Checkbox order is false, true, blank. For example, `pages=1,0,0` displays the second page of unchecked cards and the first pages of checked and unassigned cards. Omit grid parameters `after` and `limit` in board mode.

The server validates the lane field against the authorized projection and saved visibility. It applies the saved filters, sort order and record ID tie-breaker. The response includes `board.field`, `board.counts`, effective `board.pages` and `board.size`. Each request reads one consistent snapshot and returns up to 20 cards per lane, reducing that limit for wide boards to stay within 200 cards overall. Paging refreshes all displayed slices together. Concurrent changes can shift page boundaries between requests. Exact counts require processing the filtered set on each refresh.

## P6-03 · Saved layouts and card settings

In **Views → Board**, select **My layout**. Workspace owners can also choose **Shared layout**. Each saved view has one shared default and one optional override per user. A personal layout is a complete copy. Later edits to the shared default apply once you choose **Use shared layout**.

- Choose the lane field and a card title. **Automatic** prefers a visible text field outside the details, then another available field. Cards without a usable title display a short record identifier.
- Add up to six fields under **Card details**. Use the up arrow to change the order or **Remove** to leave a field off the card. Removing a detail preserves the field and its data.
- Choose **Compact cards** for tighter spacing and **Hide empty details** to omit blank values. Zero and unchecked remain visible.
- Enable **Open this view as a board** to start in Board when reopening the saved view. Leave it unchecked to start in Grid. Switching displays or changing **Lanes by** during a session does not save a preference.
- **Reset shared layout** restores automatic cards and Grid on entry. Personal overrides remain intact.

[Personal layout editor](evidence/p6-03/settings.png)

### Persistence and access

Migration 40 adds a separate layout table. Existing saved views retain their current behavior. Deploy the migration and matching server before updating Studio. Shared layout writes require an owner with full scopes. Readers with access to the saved view can manage their own layouts without record write access.

The saved-view response includes shared and personal layout versions. Studio sends changes to `PUT /api/v1/workspaces/{workspace}/views/{view}/board-layout` with a request ID and expected layout version. Each scope has its own revision. Resets retain a revision to reject stale writes from other tabs. On conflict, reopen the layout after refreshing to review the latest settings.

Field identifiers survive renames. Every read checks current field visibility. A missing lane makes that layout unavailable, so the next applicable default takes effect when reopening. Removed or inaccessible details are omitted. If a required sort or filter field becomes inaccessible, access to the whole view can be denied.

## P6-04 · Calendar views

Open **Views**, choose a saved view with a visible Date field and select **Calendar**. Use **Date field** to switch between dates such as a deadline and a review date. The calendar uses the saved filters and the current user's field permissions. It starts on the browser's local day. Stored dates have no time component and remain on the same day across time zones.

- Choose **Month** or **Week**. Weeks begin on Monday. Use the arrows to move by one period, **Today** to return or **Go to date** to jump directly.
- Select a day to browse its agenda in saved sort order. On a keyboard, tab into the calendar, use the arrow keys to focus a day and press Enter or Space to select it.
- Each day counts all matching records. Wide screens show up to two titles per day. On narrow screens, the agenda appears below the daily counts.
- **Unscheduled** lists matching records with a blank value in the selected date field across the whole view. Select a date to return to its agenda.
- Select an agenda item to open the record drawer. Existing edit permissions apply. Browsing the calendar never changes dates.

[Month and agenda](evidence/p6-04/month.png) · [Week and unscheduled list on a phone](evidence/p6-04/week.png)

Calendar navigation is temporary. Returning to Grid restores the grid cursor. Board preferences remain unchanged. Use Grid for CSV page exports.

The saved-view GET endpoint accepts `calendar` (visible date field ID), `start` (ISO date), `days` (7, 28, 35 or 42), `day` (zero-based offset, or equal to days for unscheduled records) and optional `agenda` (zero-based page). Do not mix these with grid or board parameters. The response includes daily counts followed by the undated count and the effective page. One snapshot supplies up to 25 agenda records and two previews for each other bucket. This milestone requires updated Server and Studio builds and no new migration.

## P6-05 · Interactive scheduling

Open a saved calendar and select the Date field to schedule. Each action affects a single record and a single date. The date has no time component.

- **Create on a day.** Select a day and choose **+ Add on this date** in the agenda. The editor shows the calendar date among the starting values. Review the date, view defaults and required fields before choosing **Create record**. An existing equality filter takes precedence. Incompatible dates show the applicable restriction.
- **Change a date.** Drag a record title from a calendar day or the agenda to another day. Alternatively, choose **Reschedule** in the agenda and enter a date. This works across months and on touch screens.
- **Schedule a blank date.** Open **Unscheduled** and choose **Schedule**. The proposal starts on the last selected day. Adjust it before confirming.
- **Clear a date.** Drag a record to **Unscheduled** or check **Move to Unscheduled** in the confirmation dialog. This is available only when field rules and filters permit a blank date. The record remains in the table.
- **Review and confirm.** Compare the current and proposed dates and choose **Confirm change**. Cancel closes the proposal without writing. After a successful change, Studio opens the destination agenda. Saved sorting and pagination can place the record beyond its first page.

[Schedule confirmation](evidence/p6-05/reschedule.png)

Read-only and source-managed dates remain browseable. Studio checks required values, date limits and filters before submitting. The saved-view batch endpoint checks permission, view version, table version, record revision and validation rules again. If a concurrent update wins, review the refreshed record before submitting another proposal. P6-05 uses the existing P6-04 API and requires no migration.

## P6-06 · Timeline views

In **Views**, choose a saved view with at least one visible Date field and select **Timeline**. Studio initially uses the first two visible dates, in field order. Check the start and end selectors when those dates have another purpose. With one date, the timeline opens in **Milestones only** mode.

- **Set the interval.** A bar spans the start through the end, inclusive. For example, Monday through Wednesday is three days. A diamond marks a single-day interval or a milestone. Bars stop at the chart edges, while the label shows the original dates and full duration.
- **Find the right period.** The default window covers four weeks beginning on the Monday of the selected week. Use **Zoom** to show one, four or twelve weeks. The arrows advance by the current window. **Today** returns to the local date. **Go to date** jumps to the week containing a specific date. Calculations use whole calendar days across daylight saving changes.
- **Organize records.** Group by visible text, single-select or checkbox fields. Studio starts with a compatible visible saved grouping when available. The timeline preserves the saved sort within groups. A group can continue onto another page. The results include records starting before the window if their end overlaps it.
- **Check dates.** This list spans the full filtered view, regardless of the current period. It identifies missing start or end dates, blank records and end dates before the start. A missing end is valid in milestones-only mode because only the start field is used.
- **Open the record.** Select a row to inspect or edit it in the record drawer with your existing permissions. On narrow screens, scroll across the chart while the record labels stay in place.

Timeline controls are temporary. Switching dates, zoom or grouping leaves the shared view, board preferences and records unchanged. Use the record drawer to change dates.

[Grouped timeline](evidence/p6-06/timeline.png) · [Date checks on a phone](evidence/p6-06/issues.png)

The saved-view GET endpoint accepts `timeline` (start field ID), optional `finish` and `timeline_group` field IDs, `start` (ISO window start), `days` (7, 28 or 84), optional zero-based `timeline_page` and `issues=true` for date checks. These parameters are independent of grid, board and calendar paging. A single read snapshot supplies the match, missing and reversed counts and up to 50 records. The server applies current field permissions and saved-view filters before counting. P6-06 requires Studio and Server updates and no migration.

## P6-07 · Relationship-based dependencies

In **Views → Timeline**, choose a **Dependency** when a relationship connects two occurrences of the current table. For example, link each task to the task it follows. Choose the earlier occurrence under **Predecessor role**. Reversing the direction changes only the analysis. These controls are temporary and leave records, links and shared settings unchanged.

Choose **Trace record** and select a predecessor or successor to follow the chain. The highlighted row identifies the selected task when it appears on the current timeline page. The trace includes linked records outside the date window and on other pages. Both endpoints must match the saved filters. An excluded record can break a chain, so the results describe only the filtered view.

- **Conflicts** counts links where the successor starts on or before the predecessor’s last day. A milestone occupies one full day.
- **Circular links** counts each link that belongs to a cycle. A link can also have a date conflict.
- **Unchecked dates** counts links where either endpoint has missing or reversed dates. These links still participate in cycle detection.

Select a nonzero count to visit affected successors. Review the dates and open the record from its timeline row to make changes.

[Dependency trace and timeline](evidence/p6-07/dependencies.png)

The saved-view timeline response offers eligible relationships under `timeline.dependencies.choices`. Pass the selected relationship UUID as `dependency` to request links in the same read snapshot. This requires table read access in addition to view access. Native and mirror key fields must be readable, included in the view and visible. Platform links use record IDs. Above 2,000 matching links the API returns `over_limit` with an empty list. Narrow the saved filters to analyze the graph. P6-07 requires Server and Studio updates without a database migration.

## P6-08 · Gallery views

Choose **Views → Gallery** on a saved view. Each card opens the record drawer. Use Enter or Space to open a focused card and Escape to return. The gallery follows the saved filters, sort order and page cursor. Visible grouping fields add headings on each page. **First page** and **Next page** work like Grid.

- **Cover** uses the first visible attachment field by default. Pick another attachment or choose **None** for text cards. Without any visible attachment fields the gallery shows text cards automatically.
- **Card title** defaults to a visible text field when available. A blank title falls back to the short record ID.
- **Card details** lets you choose up to six additional fields. Cards start with up to three non-attachment details.
- **Card size** changes the width. **Fit image** shows the entire picture within the frame. **Reset cards** restores the defaults.

These settings follow you across pages of the current view and reset when you leave Gallery. They do not change the saved layout or write to records.

Studio uses the existing authorized saved-view response. Only visible fields can supply covers, titles, group headings and details. Previews use the attachment bytes already in that response. No additional file requests or changes to the site's content security policy are needed. Studio decodes pictures near the viewport and releases canvases as cards move away. This saves rendering work while the original attachment data remains in the current page response.

The existing 64 KiB file limit applies. Previews support PNG and baseline or progressive JPEG, up to 4,096 pixels on either side and eight million pixels overall. Missing attachments show **No image**. Unsupported, oversized or unreadable images show **Preview unavailable**. You can still open the card to inspect the record. This release changes Studio only.

[Gallery on desktop](evidence/p6-08/gallery.png) · [Gallery on a phone](evidence/p6-08/phone.png)

## P6-09 · Summaries

Open a saved view and choose **Summaries**. The count includes every record matching the saved filters. Changing the grid page, gallery page, board lane page, calendar window or timeline window leaves the scope unchanged. A find query or a selection in the grid does not narrow the summary. To change the scope, change the saved filters.

Use **Summary field** to focus on one visible stored field. Choose **All stored fields** to compare several. The panel refreshes with the view and closes when switching saved views. It does not edit records or shared settings.

| Value | How Studio calculates it |
| --- | --- |
| Filled and empty | Counts non-null and null values. Zero and unchecked both count as filled. |
| Checked and unchecked | Counts true and false separately. A missing checkbox belongs to neither count. |
| Sum, average, minimum and maximum | Uses non-null decimal, currency, percentage and rating values. A dash means no numeric values matched. Percentages use the stored scale and the average gives each record equal weight. |

Formula and relationship fields are excluded. Their values are resolved separately from stored columns. Field access and the saved projection apply before aggregation. Hidden fields can restrict records through saved filters but do not appear in the results. If access to a required filter is lost, the view fails closed.

The saved-view GET endpoint accepts `summaries=true` alongside ordinary paging and visual display options. The server uses the same database snapshot and filter predicate for the page and the aggregate query. The optional `summaries` object contains `records` and a `fields` list keyed by field ID. Numeric aggregates use decimal strings, with averages rounded to at most 18 fractional places. Omit the parameter to skip this query. P6-09 requires Server and Studio updates and no migration.

[Desktop overview](evidence/p6-09/summaries.png) · [One field on a phone](evidence/p6-09/phone.png)

## P6-10 · Visual collections in interfaces

In **Interfaces**, select a source view and choose **Customize**. The record collection can use Cards, List or one of the four visual displays below. Each page has one primary collection. It uses the saved view’s filters and access rules.

| Collection | Author chooses | Readers can |
| --- | --- | --- |
| Board | A visible single-select or checkbox field for lanes | Page each lane independently and open a card |
| Calendar | A visible date field | Navigate months and weeks, select days and inspect the unscheduled agenda |
| Timeline | A start date and an optional distinct end date | Zoom, page through ranges and review missing or reversed dates |
| Gallery | An optional attachment field for covers | Browse the current page and open a card, even without an image |

Choose **Record title** for the label and **Detail fields** for cards. Use **Add record details** to place sections and related collections alongside or below the selection. Select a card, agenda entry or timeline row to update that panel. **Back to records** returns focus to the selected item. Existing interface summary blocks can accompany any collection.

Navigation stays local to the reader. Changing the display in a private draft does not change the published version. Save and publish a version to share it. A reader needs both audience membership and source access, including permission to read the configured lane, date or cover. Revoking a required field hides the publication on refresh. A publication grants no extra write access. Use the authorized record forms for changes. Direct board moves, scheduling gestures and timeline dependency controls remain in Views.

[Published board and selected project](evidence/p6-10/published-board.png) · [Layout contract](api-contracts.md#interface-page-layout)

Update Server and Studio together. No migration is needed. Older servers cannot read versions saved with the new visual configuration. Rolling a publication back changes the current release but keeps its version history.

## Verification

Run `npm run check` and `npm run test:browser`. With the three browser engines installed, run `npm run test:responsive -- --grep 'saved view board'` for keyboard, touch, visibility, stale revisions and filtered lanes. After rebuilding the local API with `docker compose build api` and starting the development database, run `npm run test:phase-six:browser` to exercise the compiled client against the isolated server and database. It checks drag confirmation, a scoped update, creation with a hidden filter, forbidden and invalid fields, true/false/blank counts, independent paging across 104 matches and moving the only remaining card on a page. Neither milestone requires a schema migration. P6-02 requires the updated server and Studio.

For P6-03, run `npm run test:migrations` and `npm run test:acl` as well. The compiled browser test covers saving, reopening, reset, user isolation, stale and replayed writes, restricted fields and renames. The responsive suite checks detail ordering, title changes, empty fields and narrow screens.

For P6-04, run `npm run test:responsive -- --grep "saved view calendar"` and `npm run test:phase-six:browser`. These exercise leap day, crossing into another month, filtered counts, field restrictions, pagination, keyboard navigation, the record drawer and narrow layouts.

For P6-05, use the same calendar commands. The responsive suite covers a daylight saving transition, keyboard and touch interaction, invalid dates, required values, conflicts and read-only access. The compiled suite verifies drag and cancel, contextual creation, clearing a date, scheduling a blank date and preserving an intervening edit.

For P6-06, run `npm run test:responsive -- --grep "saved view timeline"` and `npm run test:phase-six:browser`. The checks cover overlap boundaries, leap-day milestones, empty windows, pagination, permission changes, issue totals, keyboard navigation, narrow layouts and returning to Grid.

For P6-07, repeat the timeline checks. Browser coverage includes changing direction, following a chain, same-day conflicts, cycle membership, unchecked dates, accessibility and narrow layouts. The compiled suite exercises native and platform links, filtered endpoints, dates outside the window, pagination, view-only access and field revocation.

For P6-08, run `npm run test:responsive -- --grep "saved view gallery"` and `npm run test:phase-six:browser`. Check PNG and JPEG rendering, fallback text, field choices, grouped cards, keyboard focus, phone layout and access changes. The compiled suite verifies field revocation and paging over 101 matching records with another record excluded by the saved filter.

For P6-09, run `npm run test:responsive -- --grep "saved view summaries"` and `npm run test:phase-six:browser`. Verify totals across pages, board and period queries, restricted and hidden fields, revocation, empty sets, negative and high-precision amounts, zero, nulls, keyboard navigation and narrow screens.

For P6-10, run `npm run test:responsive -- --grep "interface builder"`, `npm run test:phase-six:browser` and `npm run test:acl`. The disposable workspace covers all four visual configurations, invalid and hidden field references, publication and rollback, revoked access and record selection. Browser checks include keyboard focus, restricted actions, narrow screens and audience withdrawal.

For P6-11, see the [deployment acceptance results and repeatable checks](phase-6-acceptance.md).
