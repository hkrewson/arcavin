# P8-03 · Durable snapshot staging

A full snapshot can arrive in multiple authenticated messages. Readers keep seeing the previous publication while the new rows are private. The worker can publish only after the gateway verifies the complete transfer. Standard imports still use their existing path. Full snapshots for [PostgreSQL](postgres-snapshots.md) and [MySQL or SQLite](mysql-sqlite-snapshots.md) use this path when explicitly enabled.

## From a queued run to publication

1. The [worker](../crates/managed/src/sync/worker.rs) checks the initiating user's access or schedule grant and locks the source, mirror and run. A queued run with a server-assigned transfer plan requires a matching recent agent offer. The plan must agree with the connector, source table, configured projection and any published schema. A run cannot combine this path with an ordinary agent job. [Incremental transfers](incremental-transfers.md) use the same staging path with checkpoint paging.
2. The worker creates one active attempt with a random identifier and lease token. [Snapshot recovery](snapshot-recovery.md) can replace an idle attempt twice. The deadline is at most 120 seconds from run creation. The [gateway](../crates/api/src/agent_routes.rs) accepts [version 1 frames](snapshot-transfer.md) at `POST /agent/v1/transfer` over the agent's authenticated TLS connection. Each request checks the certificate binding, current authority, source and agent versions, mirror configuration and run. A different attempt or lease cannot contribute rows.
3. A matching `begin` fixes the snapshot marker, capture time and plan. Each `batch` starts at the next expected sequence, beginning at zero. The [receiver](../crates/managed/src/sync/transfer.rs) converts source values with the same rules as standard snapshots. The counters, receipt and rows commit together. Only then does the gateway return an `ack` frame for that sequence. An identical retry during extraction returns the same acknowledgement. Changing an accepted sequence, repeating a record key or skipping ahead rejects the request without advancing the counters.
4. A `finish` must match the contiguous receipts, attempt counters and number of stored records. Passing these checks changes the run to `staged` in one transaction. Replaying that finish after staging or publication succeeds without another publication. A successful begin, finish or abort returns JSON `null`. A malformed frame returns HTTP 400 and a conflicting submission returns HTTP 409.
5. The normal worker rechecks authorization, configuration and warehouse conflicts before publication. [Migration 43](../crates/metadata/migrations/0043_snapshot_staging.sql) links staged rows to receipts and receipts to attempts. Publication, cancellation or failure removes the attempt and its dependent rows and receipts. A finish digest remains on the run for replay. An incomplete attempt stays private until it completes, aborts, is cancelled or the worker processes expiry.

## Accounting

The receiver counts compact UTF-8 row objects, one separator per row and one opening bracket across all batches. For a nonempty array the final separator accounts for the closing bracket. An empty array costs two bytes. Each batch is limited to 1,000 rows and each complete message to 524,288 bytes.

The logical staging budget reserves one message for run metadata. It charges the compact normalized record array including IDs, source hashes, original row lengths and unchanged flags, plus 64 bytes per row and 256 bytes per batch. The 16,000,000-byte ceiling is provisional. Database indexes, transaction logs and physical storage overhead need separate measurements.

## Local acceptance

Use Node.js 24 and the development Compose project.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:staging
npm run test:migrations
```

The [test harness](../scripts/sync-staging.mjs) assigns a plan in a disposable database and claims its lease on an authenticated poll. It sends synthetic full-snapshot frames through the gateway. The [PostgreSQL test](postgres-snapshots.md) covers connector extraction and delivery to a live agent.

| Check | Observed result |
| --- | --- |
| Gateway restart after a committed batch | Retrying returned the acknowledgement and kept one copy of the rows. Concurrent retries of the next batch produced one receipt. |
| Wrong identity, stale attempt, wrong lease, changed begin or mismatched projection | Rejected before accepting rows. |
| Duplicate keys within and across batches, changed replay, missing sequence or incorrect finish totals | Rejected. A deliberately removed receipt also prevented completion. |
| Two batches with three rows, including Unicode, null and empty text | Private during extraction. Published after verified completion. An identical finish succeeded again after cleanup. |
| Abort, expiry and cancellation | Attempt, receipts and staged rows removed. The previous publication remained available. |
| Cumulative limits | 10,002 rows totaling exactly 10,000,000 encoded bytes reached staging across 26 batches. One extra row and one extra byte failed independently. A simulated exhausted storage budget prevented progress. |

The large fixture was cancelled before publication. This establishes staging capacity only. Standard imports retain their 1,000-row and 512 KiB limits.
