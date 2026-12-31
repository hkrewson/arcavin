# P8-09 · Freshness across related reports

A report using independently refreshed mirrors can combine a new publication of one mirror with an older publication of another. For example, a new volume can contribute to a series total while the series name still comes from the last published catalog. Check both publication times before interpreting a change in totals or labels.

## Reading the timestamps

In **Views → Summaries → Grouped measures**, choose a relationship under **Group source** and select a parent label. In **Interfaces**, open a dashboard with a related chart. Each related chart identifies its contributing mirrors.

- **Base** is the mirror whose records the saved view groups.
- **Parent** is the mirror supplying the related labels and matches.
- **Captured** is the source capture time of the published copy. **Published** is when the warehouse made that copy available. Studio displays local time. Hover over a time for the original timestamp.

A managed table without a mirror has no sync timestamp. A self-reference lists the mirror once. Unused relationships do not add entries. A queued, extracting or staged refresh does not replace the published times. For independent mirrors, compare both publication times. For [paired mirrors](mirror-pairs.md#p10-09--reports-and-exports), **Awaiting first paired publication** means the previous copies are still in use. **Published together** means the displayed copies came from one committed pair run. The agent can capture the two tables at different times.

[Related dashboard](evidence/p8-09/publications.png) · [Grouped report on a phone-sized viewport](evidence/p8-09/grouped-mobile.png)

## Dashboard CSV and API

Studio loads all chart groups and summaries in one request. **Export dashboard CSV** recalculates the authorized report in a fresh database snapshot. For each related chart, look for **Base mirror** and **Parent mirror** in the Metric column. The Panel and Title columns identify the chart. Field gives the mirror name. **Source captured UTC** and **Mirror published UTC** belong to that mirror. The existing chart value and summary rows retain the base view timestamps. **Checked UTC** gives the export check time. A publication between viewing and downloading can change the exported results.

The [grouping query](../crates/managed/src/summaries.rs) returns an optional `grouped.mirrors` array with `name`, `parent`, `captured_at` and `published_at`. The same structure accompanies a grouped saved view, each dashboard chart and each exported chart. It is omitted when neither table is mirrored. The selected relationship, join fields and parent label must pass the [report access checks](../crates/managed/src/report_parents.rs). A saved-view grant alone does not authorize a parent report.

If parent access is withdrawn, the next permission check clears the affected results and blocks another related export. An authorized base-only report remains available. Previously downloaded CSV files remain with their recipients.

## Local verification

Use Node.js 24, the development Compose project and Playwright. Set `ARCAVIN_CHROMIUM_PATH` if using an installed Chromium executable.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:freshness
npm run test:phase-six
```

The [integration test](../scripts/related-freshness.mjs) imports two related PostgreSQL mirrors and publishes a second volume while holding a changed series title in staging. It compares Studio and CSV with both published mirror records, checks the two-volume total and original title, and withdraws parent access with both screens open. The owner then publishes the staged parent and verifies the new title and timestamp.
