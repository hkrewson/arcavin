# Phase 8 · Reliable sync for larger tables

**Phase 8 deployed to the homelab on alpha78.** [Phase 9](phase-9.md) proposes scheduled refreshes for larger mirrors. Physical touch and screen-reader checks from P8-10 remain open. See the [capacity baseline](phase-8-baseline.md), [snapshot transfer contract](snapshot-transfer.md), [durable staging checks](snapshot-staging.md), [PostgreSQL full snapshots](postgres-snapshots.md), [snapshot recovery](snapshot-recovery.md), [MySQL and SQLite full snapshots](mysql-sqlite-snapshots.md), [incremental transfers](incremental-transfers.md), [Studio progress and recovery](studio-sync-progress.md) and [freshness across related reports](related-report-freshness.md). See [P8-10 resource limits and accessibility](sync-resources.md) for measurements and outstanding checks. The [P8-11 acceptance report](phase-8-acceptance.md) covers supported limits, mixed versions and rollback.

The starting point is [Phase 7 acceptance](phase-7-acceptance.md). The existing schedules retain standard limits. Owners can request larger manual transfers on all three connectors.

## What a user should be able to do

Import a 10,002-row source table, follow its progress, then open a dashboard that reconciles with the source. If the connection drops halfway through the next run, the dashboard keeps showing the last complete publication. The owner can see what happened, retry safely and verify the next result without losing local notes.

Phase 7 tested reporting with 10,001 matching records in a managed table. [Inward sync](inward-sync.md#limits-and-mapping) by default limits a snapshot to 1,000 rows and 512 KiB. The two catalog mirrors fit today. Their 35 series and 55 volumes provide a useful regression check, while disposable fixtures can exercise the larger limits.

## Proposed targets

- **Capacity.** Qualify PostgreSQL, MySQL and SQLite with the same 10,002-row fixture. Target up to 10,000,000 serialized row bytes per run, including a test above 512 KiB with fewer than 1,000 rows. Measure time, memory and temporary storage before setting operational defaults.
- **Consistency.** Each successful run reflects one source snapshot of one table. Readers see either the previous publication or the complete new one. Every record retains its stable identity, local fields and applicable links.
- **Recovery.** A lost acknowledgement can be retried without duplicate effects. A lost source snapshot requires a fresh extraction. An incomplete run never advances the checkpoint or marks missing rows absent.
- **Visibility.** Separate capture and publication times from in-progress work. Show which source tables contributed to a related report and when each was last published, subject to the viewer's permissions.

## Milestones

| Milestone | Deliverable | Acceptance check |
| --- | --- | --- |
| P8-01 | Capacity tests and baseline | Reproduce the row and byte limits independently. Establish expected counts, totals and resource use for each connector. Verify that a failed refresh preserves an existing publication. |
| P8-02 | Agent capabilities and transfer contract | Negotiate support before starting a larger run. Cover older agents, unsupported versions and bounded messages with contract tests. An unsupported request returns a clear reason. |
| P8-03 | Durable staging and completion checks | Store batches under a single run and extraction attempt. Retry an identical batch safely. Reject conflicting repeats, gaps at completion, duplicate keys, stale attempts and mismatched schemas. |
| P8-04 | PostgreSQL full snapshots | Deliver the first end-to-end larger import behind an opt-in setting. Test integer and UUID keys, edits during capture and a result that crosses the byte limit. Readers see one complete source state. |
| P8-05 | Recovery and atomic publication | Interrupt capture, staging, finalization and response delivery. Verify retry, single publication, timely cleanup, access withdrawal and preservation of local edits. |
| P8-06 | MySQL and SQLite full snapshots | Repeat the full-snapshot and recovery suite on each connector. Cover exact decimals, blank versus empty text, and replacement of a read-only reporting file during capture. |
| P8-07 | Incremental transfers | Bound checkpoint requests and unchanged-key responses as well as changed values. Compare no-change, insert, update, disappearance and return against an independent full snapshot. |
| P8-08 | Studio progress and recovery | Show transfer mode, rows received, elapsed time, last successful publication and a useful failure reason. Test cancellation, retry, a second browser and scheduled runs without overlapping attempts. |
| P8-09 | Freshness across related reports | Surface authorized publication times for each contributing mirror. Delay one parent refresh, verify the mixed timestamps in Studio and CSV, then revoke parent access and check that its details disappear. |
| P8-10 | Resource limits and accessibility | Measure simultaneous mirrors, source lock duration, worker memory, staging growth and cleanup. Check keyboard navigation, a physical phone and a screen reader. Record any checks still outstanding. |
| P8-11 | Deployment acceptance | Rehearse mixed versions, encrypted restore, rollback and a scheduled refresh. Reconcile the large fixture and existing catalog against their sources. Publish evidence and the supported limits for each connector. |

## P8-01 acceptance criteria

The [capacity checks](../scripts/sync-capacity.mjs) complement the [sync checks](../scripts/sync-checks.mjs) and reuse the connector fixtures. Use isolated databases and read-only source credentials. Record each case for full and incremental runs, including an initial successful publication before each failure test.

| Fixture | Expected evidence on the current release |
| --- | --- |
| 999, 1,000 and 1,001 narrow rows | Keep each result below 512 KiB. The first two publish. The third fails without replacing the previous values. |
| Wide rows below 1,000 records | Measure the encoded result, including protocol overhead. Exercise both sides of 524,288 bytes while keeping every cell within 4 KiB. |
| 10,002 rows with IDs and amounts 1 through 10,002 | Capture the current limit failure. For later milestones, the reference total is 50,025,003. A saved view excluding the final ID has 10,001 rows totaling 50,015,001. |
| Existing catalog | Compare the current source and reporting file with a restored warehouse. Group volumes by both foreign key and related series ID. Use the current source values as the reference. |

For every run record connector and agent versions, row count, encoded bytes, elapsed time, peak memory, staging size and outcome. On failure compare the published run ID, checkpoint, presence flags, local annotations and dashboard totals before and after. Keep credentials and row contents out of evidence. Close P8-01 with a baseline report and a decision on the proposed run budget.

## Implementation boundaries

1. **Bound both directions.** The [current protocol](../crates/agent-protocol/src/lib.rs) sends known row fingerprints with incremental requests. Keep each new message within 512 KiB, including metadata. Define total rows, bytes, lifetime, outstanding batches and storage limits per run. Preserve the current field, cell, key and type rules.
2. **Keep a consistent read.** The [preview cursor](agents.md) starts a separate read for each page. Use one connector snapshot across batches. Test source changes between batches. Limit transaction lifetime and release the read on cancellation or expiry. Choose the buffering strategy after measuring the fixtures.
3. **Publish once.** Extend [staging and publication](../crates/managed/src/sync/storage.rs) to verify final counts and completeness before applying changes. Recheck authorization, source and mapping versions, schedule ownership and warehouse conflicts before commit. Recover a completed transfer from durable staging. Discard incomplete attempts whose source snapshot has expired.
4. **Roll out gradually.** Keep existing mirrors on their current path until explicitly enabled. Start with a disposable mirror. Verify old agents can still refresh existing tables. Drain active runs before a downgrade and test how the previous release handles a mirror above its limits. Preserve the last complete publication if the old agent cannot refresh it.
5. **Preserve source ownership.** The [catalog exporter](../ops/homelab/catalog_snapshot.py) has its own 1,000-row guard. Test any change to that guard separately on a disposable copy. Keep the approved column list, file freshness checks and read-only mount intact.

## Outside this phase

Cross-table atomic publication, transaction-log capture, composite keys, automated deletion of retained records, new remote write paths and changes to the reporting group limit remain separate decisions. Related tables continue to publish independently. P8-09 makes the difference visible.
