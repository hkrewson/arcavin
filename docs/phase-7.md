# Phase 7 · Reporting and dashboards

Start with a saved view of book volumes. Check which fields are populated, then build toward a report that groups volumes by series, totals their pages and opens the contributing records. Keep every result within the viewer's current access.

## Milestones

| Milestone | Scope | Acceptance criterion |
| --- | --- | --- |
| P7-01 | Saved-view bar charts | Compare filled and empty counts, checkbox states and active board categories across all filtered pages. |
| P7-02 | Grouped measures | Group by an authorized field without opening a board. Return bounded counts, sums, averages and ranges with exact numeric values. |
| P7-03 | Relationship reporting | Group child records by authorized parent, distinguish unmatched links and prevent duplicate totals. |
| P7-04 | Chart builder | Choose categories, measures, labels, order and chart style. Preview with real data and explain incompatible combinations. |
| P7-05 | Saved reports | Store named configurations by stable field ID with private and shared access, revision checks and repair after schema changes. |
| P7-06 | Time series | Bucket dates by calendar period, define time zones and distinguish missing periods from measured zeroes. |
| P7-07 | Drill-through | Open the authorized records behind a chart mark and return to the same report state. |
| P7-08 | Dashboard pages | Compose charts, key figures and record collections in the interface builder with responsive layouts. |
| P7-09 | Linked filters | Apply shared filters and chart selections to compatible panels. Explain exclusions and support reset. |
| P7-10 | Publishing and export | Recheck audience permissions on each query and export. Show source freshness and handle revoked access. |
| P7-11 | Deployment acceptance | Reconcile results with source data, test large groups, concurrent changes, access withdrawal, accessibility, restore and rollback. |

## P7-01 · Reading a chart

1. In **Views**, open a saved view and choose **Summaries → Chart**.
2. Choose **Filled by field** or **Empty by field**. For a wide catalog, select **Empty by field** and **Largest first** to find fields with the most missing values.
3. For a checkbox field, select **Records by** followed by the field name. Checked, unchecked and blank appear separately. To compare single-select categories, switch to **Board**, choose the lane field and select its measure in the chart.
4. Choose **Chart** again to return to the numeric totals. Refreshing or paging within the view retains the chart controls. Closing summaries or changing saved views resets them. These choices last only in the current screen.

Each bar uses the total number of matching records as its denominator. Field coverage bars can overlap because a record may have multiple filled fields. Percentages round to one decimal place. Counts remain visible independently of color. An empty result shows a message.

Studio uses the existing summary and board responses. Only visible stored fields with authorized summaries are offered. Formula and relationship fields are excluded. Category counts require the active board's matching field and complete counts. No new storage, agent configuration or database migration is required.

### Verification

Run `npm run check`, then `npm run test:responsive -- --grep 'saved view summaries|saved view board pages'`. Run `npm run test:phase-six:browser` with the isolated database and development API image for compiled Studio coverage. The shared suite checks 101 matching records on the last page, hidden fields, checkbox states and an empty view. The responsive tests exercise category counts across lane pages, sort order, keyboard access, phone width and permission changes.

## P7-02 · Grouped measures

Open **Views → Summaries → Grouped measures**. Select a field under **Group records by**. Leave **Numeric measure** on **Record count only** or select a numeric field. For example, in a saved view of book volumes, group by **Series ID** and choose **Pages**. The report shows how many volumes belong to each series and the total, average, shortest, longest and spread of their page counts. To display series names, use relationship reporting as described in P7-03.

- The report covers all matching records across the saved view. Grid paging, board lanes and calendar windows do not change its scope. Choices survive paging and refresh within the screen. Closing summaries or changing views resets them.
- Group by a visible stored text, single-select, checkbox, date, UUID or numeric field. Select decimal, currency, percent or rating for calculations. Formula and relationship results are excluded.
- **Records** counts all rows. **Filled** counts non-null measures, including zero. Null measures are skipped in calculations. A dash means no numeric values. Range equals maximum minus minimum. A single filled value has range zero.
- Blank group keys remain separate from empty text and unchecked boxes. Groups appear in descending record count, then ascending native key with null last for ties. At most 100 groups are shown. A warning indicates further groups. Narrow the filters before interpreting a truncated list as a complete breakdown.
- On a narrow screen scroll the results horizontally to reach the final columns. The group name stays visible.

### API and verification

Add `group_by=<field UUID>` and optionally `measure=<numeric field UUID>` to the saved view GET request. The optional `grouped` response contains the requested IDs, a `truncated` flag and `groups`. Each group has a nullable text key, record count, and optional numeric field summary and range. Numeric results are decimal strings. Averages round to 18 fractional places and trailing zeroes are removed. The API applies the saved predicate and field access in the same database snapshot as the records. A measure without a group or an unsupported type returns 400. Hidden or unauthorized field IDs return 403.

Rebuild the local API image and run `npm run check`, `npm run test:acl`, `npm run test:phase-six`, `npm run test:phase-six:browser` and `npm run test:responsive -- --grep 'saved view grouped measures|saved view summaries|saved view board pages'`. The shared visual workflow suites include a 10,001-record filtered view, a 101-group overflow case, high-precision amounts, checkbox and null keys, empty results, keyboard navigation and access withdrawal. No database migration or agent change is needed.

## P7-03 · Relationship-based reporting

Start with a saved view of the child records. In **Views → Summaries → Grouped measures**, choose the parent occurrence and relationship under **Group source**. Pick a **Parent label** and an optional child **Numeric measure**. Return to **This view** to group by a local field.

For example, open a view of book volumes. Choose the series relationship, label each series by **Series name** and select **Pages**. Each row counts the matching volumes and summarizes their page counts. A series with no matching volumes has no row. The source database and links remain unchanged.

- Groups use stable parent record IDs. Changing the label does not combine different parents. Repeated labels show a short ID suffix. A matched parent with a null label shows *Blank*. An empty string shows *Empty text*.
- Each matching child contributes once. **Unmatched** includes records with no unique parent in scope. Imported foreign keys use currently present records on both sides. Self references require the parent to match the same view filter. Only one relationship is followed.
- Both tables require read access. A view grant alone does not grant relationship access. The join keys and selected parent label must be readable. The child measure and child key must be available in the view. Hidden fields on self references cannot supply labels. If access changes, refresh drops the rejected grouping and clears prior results.
- The same 100-group limit and decimal rules apply. An unmatched group also counts toward the limit. No changes to the saved view, agent or database schema are required.

### API and checks

Request `summaries=true` to discover eligible `report_parents` and their scalar label fields. For a parent breakdown pass `parent_relationship=<relationship UUID>`, `group_by=<parent label field UUID>` and optionally `measure=<child numeric field UUID>`. The response identifies the relationship under `grouped.parent_relationship`. A matched row has `parent_record` even when its label in `key` is null. An unmatched row has no parent ID. The report uses the same transaction and saved predicate as the view page.

Repeat the P7-02 checks and run `npm run test:connectors` with the disposable sources. The compiled browser suite exercises native and platform links, repeated and missing labels, hidden keys, access revocation, filtered self references and switching measures. The connector suite checks that a published foreign key change moves the child to its new parent.

## P7-04 · Visual chart builder

In **Views**, select a saved view and choose **Summaries → Build chart**. You can also open **Grouped measures** first, check the numbers, then choose **Build chart** to preview the same groups. **Chart** still shows the quick field coverage and category charts from P7-01.

1. Choose the category under **Group records by**. For a relationship report, choose the parent occurrence and relationship under **Group source**, then select a **Parent label**.
2. Start with record counts or select a **Numeric measure**. Selecting a numeric field starts with its sum. **Calculation** switches between records, filled values, sum, average, minimum, maximum and range.
3. Set **Chart style** and **Chart order**. Choose report order, largest first, smallest first or category name. A custom title is optional. **Show values** controls visible annotations. **Reset chart** restores the default display while keeping the category and numeric field.
4. Switch back to **Grouped measures** to inspect the exact values. Refresh and pagination keep the current chart settings. Closing summaries, changing saved views or reloading Studio clears the temporary configuration. Save a named report to keep the configuration.

For example, open a view of book volumes. Choose the series relationship, **Series name** as the parent label and **Pages** as the measure. Select **Sum** and **Horizontal bars**, then **Largest first**. The longest bar represents the series with the most pages in the filtered view. Change to **Average** to compare typical volume lengths instead.

### Reading the preview

- Bars and columns share a zero baseline, with negative numbers extending left or down. A dash indicates no numeric value. Zero remains a measured value. Values and numeric ordering use the server's decimal strings. Only the plotted coordinates are rounded.
- A donut compares parts of a positive total. Use record counts, filled counts or nonnegative sums of decimal or currency fields. Percentages, ratings and non-additive calculations are unsuitable as donut sums. A donut requires a complete result with at most ten groups. The preview explains incompatible selections without changing the source data.
- Charts respect the same saved filters, permission checks, unmatched records and 100-group limit as the grouped report. Sorting a truncated result only reorders those returned groups. Narrow the filters before using it to rank the full population.
- The preview uses the existing grouped response. Changing chart style, order, title or calculation requires no extra data request. There is no new database migration, server endpoint or agent configuration.

### Verification

Run `npm run check`, `npm run test:browser`, `npm run test:responsive -- --grep 'saved view chart builder|saved view grouped measures|saved view summaries|saved view board pages'` and `npm run test:phase-six:browser` with the isolated development services. The tests cover precision, signed values, incompatible donuts, relationship labels, refresh, keyboard access, narrow layouts and clearing revoked results.

## P7-05 · Saved reports and personal preferences

1. Open **Views → Summaries** and choose **Grouped measures** or **Build chart**. For example, group volumes by their parent series and sum the page counts. The quick **Chart** comparisons remain temporary.
2. Enter a **Report name** and choose **Save report**. Reports are private by default. Workspace owners can select **Share with view readers**. Choose a name and title suitable for that audience.
3. Select a saved report and choose **Use as my default**. Studio applies this selection each time you open Summaries for this view. **Clear my default** returns to the field summary on the next opening. Neither action changes another person's settings.
4. **Update report** replaces the selected configuration. **Save a copy** creates a separate report. When another editor updates a report, keep your changes as a copy or choose **Reload report** to load the latest revision. Deleting a shared report also removes it from readers' defaults.

### Access and repair

Reports store stable field and relationship IDs, an optional numeric measure and optional chart settings. Studio queries the current view when you open a report. Filters, values and permissions can change between visits. Field renames preserve the reference. Custom titles remain as written.

If a required field or relationship becomes unavailable, Studio omits the configuration and skips the default. Other readers lose sight of affected shared reports. The private author or a workspace owner managing a shared report can select the entry marked **Needs repair**, choose a valid grouping and measure, then select **Repair report**. Restoring access can also make the original configuration usable again.

### Storage and checks

Migration 41 adds reports and per-user defaults. Each view supports 100 shared reports and 100 private reports per user. Names are case-insensitively unique within each collection. Summary requests include the authorized library. The view's `PUT /reports` endpoint accepts save, delete and prefer operations with request IDs and expected revisions. No record values are stored with a report.

Run `npm run test:phase-six:browser` for the compiled chart workflow, replay, conflicts, private isolation, access withdrawal and repair. Run `npm run test:phase-six` for persistence across an API restart. The chart builder browser test also checks that refreshing a stale report preserves unsaved edits and blocks updates until reload.

## P7-06 · Time-series reporting

Open a saved view with a visible Date field and choose **Summaries → Time series**. The first chart counts matching records across 12 months ending with the latest matching date. Choose another date field under **Group records by**, then select a calendar period. **Exact dates** returns to ordinary grouping.

- Choose 1–100 days, Monday-start weeks, calendar months, quarters or years. A quarter begins in January, April, July or October. Weeks use the Monday date even across a year boundary.
- **Latest matching date** follows the data, including future dates. **Current period** follows the calendar in the selected time zone. Both include the entire final period. A monthly report ending this month includes scheduled records later this month.
- The time zone determines today's date. Date fields retain their calendar day across time zones and daylight saving changes. Records with blank dates are excluded. An empty view has no latest date. Choose **Current period** to display its empty calendar.
- Select a numeric measure for sums, averages, ranges or other calculations. Switch between **Build chart** and **Grouped measures** for chronological bars, columns or exact figures. The window counts only records in the displayed periods. The view summary above it covers the full filter.
- Save the report to keep the date, period, window length, time zone and chart settings. The window advances when the latest matching date or the current period changes. Use **Use as my default** to reopen it automatically in Summaries.

| Example | Record count | Sum |
| --- | --- | --- |
| No records dated in January | No records | — |
| A February record with a blank amount | 1 | — |
| Two March records with amounts of 4 and −4 | 2 | 0 |

### Query and verification

The saved-view query accepts a visible Date field as `group_by`, a `period` of `day`, `week`, `month`, `quarter` or `year`, and a `periods` count. Include `time_zone` such as `America/Chicago` for a current-period window. Omit it for a data-relative window. A saved report stores these options under `config.series`. Parent labels remain separate from time-series grouping.

The server aggregates the entire authorized filter in the view snapshot and fills gaps before returning chronological period-start keys. A missing period has zero records and no measure object. A populated period with no numeric observations has a filled count of zero and null numeric results. This change uses the existing saved-report storage. Deploy the server and Studio together before saving time series.

Run `npm run test:phase-six` for window boundaries, access checks, large views, blank values, leap days and restart persistence. Run `npm run test:phase-six:browser` for the compiled workflow and `npm run test:responsive -- --grep 'saved view summaries'` for narrow screens and keyboard interaction.

## P7-07 · Drill-through reporting

Open **Views → Summaries**. Select an underlined result to inspect its contributing records in a read-only dialog. Use **Next records** and **Previous records** for pages of 25, then **Back to report** or Escape to return to the same chart, grouping, measure and reporting window. Keyboard users can focus a result and press Enter. The report remains open while you inspect records.

| Selection | Records shown |
| --- | --- |
| Group label or record-count chart | All matching records in that group |
| Filled count in the grouped table | Group members with a nonblank numeric measure |
| Numeric chart bar, column or donut legend entry | Records used in the calculation, including measured zeroes |
| Parent label | Children of that specific parent, even when names repeat |
| Unmatched | Children with no unique parent in scope |
| Calendar period | Matching dates in that period. Empty periods have no link. |
| Quick chart bar | The selected field's filled, empty, checkbox or board category records |

For example, a group of 101 records might contain only two amounts. Select the group name to inspect all 101 or its filled count to inspect the two values used for the average. For minimum, maximum and range the dialog shows all measured inputs.

### Access and consistency

Each request rechecks the saved view, current permissions and any parent relationship. It applies the view filters and ordering before paging. The dialog refreshes while open. Hidden fields and creation defaults are omitted from the detail projection. The report stays live, so a change to individual records that leaves the aggregate unchanged may change the rows you see.

For a grouped result, pass the returned `drill` identifier with the original grouping, relationship, measure and calendar parameters. Include `measured=true` to restrict results to numeric inputs. The server resolves the identifier against the current groups in the same snapshot as the page. If the aggregate has changed or disappeared, a conflict prompts a fresh selection. The identifier grants no access. Quick charts instead use `drill_field` with a bounded selection such as `filled`, `empty`, `checked`, `unchecked` or a versioned option index. They always reflect current membership.

### Verification

Run `npm run test:phase-six` and `npm run test:phase-six:browser` for sorted paging, large filtered views, numeric inputs, duplicate parent labels, unmatched children, calendar gaps, access withdrawal and keyboard return. Run `npm run test:responsive -- --grep 'saved view summaries'` for phone-width navigation, stale selections and focus restoration.

## P7-08 · Dashboard pages

The [desktop example](evidence/p7-08/dashboard-page.png) shows a record count, two charts and a record collection. At a [360-pixel viewport](evidence/p7-08/dashboard-phone.png), the charts stack in the same reading order. Both examples use test data.

Open **Interfaces**, select a saved view and choose **Customize**. A dashboard uses the same saved filter as its record collection. For example, choose a volumes view, add a count and total pages as summary blocks, then add a chart of pages by series. Use the collection below to inspect individual volumes.

1. Under **Dashboard → Chart source**, choose a stored field for a record count or select a saved report. Use **Views → Summaries** to prepare a report with a numeric measure, a parent relationship or a calendar window.
2. Choose **Add chart**. Adjust the title or style, move panels up or down and select **Full width** for a wide chart. A page supports up to six charts. Half-width charts stack on narrow screens. Check **Phone**, **Tablet** and **Fit** in the preview.
3. Use **Add summary** to place key figures above the charts. Choose a record layout, such as a list, board or calendar, for the collection below. Select an underlined chart result to inspect its contributing records and return to the dashboard.
4. Choose **Done** to leave the designer. Personal layouts stay in this browser. Save a named draft version to keep it on the server. Publish that version to the intended audience using the existing interface controls.

### What is saved

Adding a report copies its chart settings and title into the interface. Review those settings before publishing, particularly when copying a private report. Its original name, ownership and personal default stay separate. Later edits to the original report do not change the copy. To use an updated configuration, remove the panel and add it again. Restoring an older interface version restores the previous settings. Data remains live.

### Data and access

The dashboard endpoint accepts the view version and one to six panel definitions. It computes all charts in one database snapshot across the filtered view, independent of the current record page. Summary blocks and records refresh separately, so a concurrent edit can briefly appear in one before the others. Charts retain the report limits for group counts, periods and numeric precision.

Draft saves, history reads, publication, rollback and published reads check chart field and relationship access. Losing a required chart field makes that version unavailable to the affected viewer. The chart request also rechecks permissions and the saved view revision. A failed request clears displayed chart results until a successful refresh. A dashboard does not grant additional access to records.

### Verification

Run `npm run test:phase-six` for persistence and whole-view totals, `npm run test:phase-six:browser` for compiled dashboard editing, relationship access and publication, and `npm run test:responsive -- --grep 'interface builder composes'` for responsive layout, accessibility and clearing denied results. The new layout property is optional and uses existing interface storage. Deploy the server and Studio together before saving dashboard versions.

## P7-09 · Linked filters

Open a dashboard in **Interfaces**. Choose **Filter by chart**, then select a category label. In the [desktop example](evidence/p7-09/linked.png), choosing Planning narrows the record count, both charts and the collection to the same 41 projects. The [phone layout](evidence/p7-09/linked-phone.png) stacks the results. Both examples use test data.

- Choose a field to enter an exact value. **Match blank** finds missing values. **Match empty text** finds stored empty strings.
- Combine up to six fields. Records must match every filter and the original saved view. Choosing another value for a field replaces its previous value. Use **Remove** for one filter or **Reset filters** for all.
- Selecting a category normally opens its contributing records. After a chart selection, labels return to this behavior and drill-through keeps the active filters. Time periods and parent groups follow the filters but only offer drill-through because periods span dates and parent labels can repeat.
- Filters stay in the current session for that source view. They reset when you switch source views or leave Interfaces. Saving or publishing a layout leaves out temporary selections. They do not change creation defaults or filter separate related collections.

### Queries and verification

Filtered record and drill-through requests use POST on the saved view URL with an array of field IDs and values in the body. Dashboard and summary requests take the same array in the optional `filters` property. The server checks visible scalar fields and binds values alongside the saved predicate before grouping and pagination. Changing filters returns the collection to its first page. Records, summaries and charts refresh independently.

Run `npm run test:phase-six` for large views, exact decimals, pagination and saved restrictions. Run `npm run test:phase-six:browser` for combined selections, hidden fields, drill-through and reset. Run `npm run test:responsive -- --grep 'interface builder composes'` for the desktop and narrow layouts.

## P7-10 · Publishing and export

In **Interfaces**, save a dashboard as a named version. Open **Manage publication**, choose people or groups, then publish the version. A viewer selects it under **Published interface**. The [published dashboard example](evidence/p7-10/published-dashboard.png) uses test data and shows a paused mirror.

**Export dashboard CSV** downloads the chart groups and summary values for the current filters. You can also export your personal dashboard. The export recalculates results from one database snapshot, so recent edits may appear before the next on-screen refresh. Each row includes the check time in UTC. Mirrored sources also show capture and publication times when available. Value rows describe the view's base table. Related charts also include [separate mirror rows](related-report-freshness.md) with the capture and publication times for each contributing mirror.

- The file includes active filters, the view version and, for published layouts, the publication ID and version. It excludes the individual record collection and drill-through rows.
- The Notes column distinguishes blank values, empty text, unmatched parents, formula errors and truncated groups. Charts retain the 100-group limit. Summary bars include the remaining count as Other groups.
- CSV text uses quoting and protects formula-like text. Import exact decimals as text when a spreadsheet would round them.
- Each published page, chart, summary, drill-through and export request checks the current release and audience. Withdrawing a publication hides its contents on the next access check. Previously downloaded files remain with recipients. Saved-view grants are managed separately.

### Verification

Run `npm run test:phase-six:browser` for live API checks of filtered totals, changed versions, mismatched panels, field revocation and withdrawal. Run `npm run test:responsive -- --grep 'interface builder verifies published dashboard'` for the download, CSV quoting, freshness display, accessibility and revoked state. Deploy Studio and the API together.

## P7-11 · Deployment acceptance

See the [acceptance results and repeatable checks](phase-7-acceptance.md) for source reconciliation, numeric ordering, concurrent exports, published access, accessibility and recovery.
