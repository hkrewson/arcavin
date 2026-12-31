# P7-11 · Reporting and dashboard acceptance

## Release scope

Accepted on December 30, 2026 with alpha77. The initial alpha76 deployment added publishing and export. Acceptance exposed a numeric tie-break error, corrected in alpha77. Both releases use migration 41. Deploy the API and Studio together. Existing agents continue to use their enrolled identities. Check published access separately from saved-view permissions. Removing someone from an audience leaves their independent view grants intact.

## Findings

| Exercise | Evidence |
| --- | --- |
| Source reconciliation | The read-only catalog and reporting file agreed on 35 series, 55 volumes and 48,143 pages. In a quarantined restore, dashboard exports grouped by the volume foreign key and by the related series ID matched every source group. Filtering one six-volume series returned 4,485 pages. Both grouping methods returned the expected numeric order in alpha77. The temporary view existed only on the restored site. |
| Group limit | An isolated workspace contained 10,002 records. The saved view excluded one. With 10,001 distinct numeric categories the chart reported truncation at 100 groups, while the count stayed at 10,001 and the sum remained 50,015,001. |
| Concurrent changes | Two edits targeted one record revision while two dashboard exports ran. One edit succeeded and one returned HTTP 409. Each export's chart and summary matched a complete before or after state. The winning date and revision survived API restart. |
| Access withdrawal | An author outside the audience could not export a published layout. Mismatched panels, summaries and version references returned 409. Field withdrawal and unpublishing blocked further published reads and exports. Independent saved-view access continued after unpublishing. |
| Download | A compiled browser session downloaded filtered aggregates and excluded individual record details. Browser fixtures verified quoted and formula-like text, source timestamps, paused sync and removal of withdrawn results. |
| Browser coverage | 99 Chromium tests and 42 targeted checks across Chromium, Firefox and WebKit passed. These include keyboard navigation, narrow layouts, chart labels, linked filters and automated accessibility scans. Physical devices and assistive technology were not tested. |
| Recovery | Both deployments passed encrypted restore and rollback rehearsals. The previous and candidate APIs each became ready on the same isolated database. Three mirrors passed quality checks. The acceptance restore had paused mirrors, no enrolled agents and no outbound deliveries. |
| Cutover | After stopping writers, each deployment verified a fresh archive and compared data fingerprints before resuming service. All 27 Studio assets matched over HTTPS. The export endpoint required authentication and the remote agent resumed polling. Both scheduled catalog mirrors published on alpha76. On alpha77 both schedules remained enabled at handoff. |
| Build and checks | The Rust workspace passed 45 tests, formatting and lint. Generated API contracts matched, TypeScript checks passed and Studio built successfully. The browser fixtures used locally installed browser binaries. |

## Numeric ordering correction

The first large-group export placed 10 ahead of 2 for equal record counts. The database treated the unaliased text projection as the sort key. The [grouping query](../crates/managed/src/summaries.rs) now gives the display text its own alias so the tie-break uses the native key. The [regression test](../scripts/phase-six-checks.mjs) checks all 100 returned keys, the truncation flag and the full-view totals. It also verifies exports after restart and permission withdrawal.

## Repeat the checks

Use a development stack and disposable test databases. The two phase-six commands exercise reporting through the shared saved-view and interface harnesses. The CI service checks include both commands.

```sh
docker compose build api
docker compose up -d --wait database
npm run check
npm run test:phase-six
npm run test:phase-six:browser
npm run test:acl
npm run test:browser
npm run test:responsive -- --grep 'interface builder|saved view (summaries|chart builder|grouped measures)'
bash scripts/cargo.sh fmt --all -- --check
bash scripts/cargo.sh clippy --workspace --all-targets --locked -- -D warnings
bash scripts/cargo.sh test --workspace --locked
```

For the [catalog](source-acceptance.md), read the following query in a single transaction on each source copy. Compare the group counts and totals with the series table. If either copy changes during reconciliation, repeat against matching snapshots.

```sql
SELECT SeriesId, count(*), sum(Pages)
FROM Volume
GROUP BY SeriesId
ORDER BY SeriesId;
```

Restore the encrypted archive on an isolated site. Confirm that mirror schedules are paused, agents cannot connect and outbound delivery is quarantined. Create a temporary volume view there. Export counts and page totals grouped both by SeriesId and by the related series Id. Compare the sorted tuples to the source, then check the original export order by descending count and ascending numeric ID. Verify a linked filter and discard the isolated site.

For rollback, start the previous API on the restored database and verify readiness, then repeat with the candidate. Before a live switch, wait for idle sync, stop writers, verify the final encrypted archive and compare data fingerprints across migration. Keep previous images and archives. Reconcile any subsequent writes before restoring older data.
