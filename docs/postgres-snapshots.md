# P8-04 · Larger PostgreSQL full snapshots

A workspace owner can request a larger full refresh of one PostgreSQL mirror through the API. The operator setting defaults to off. An enabled run accepts up to **10,002 rows and 10,000,000 encoded row bytes** together. The existing field, cell, key and type restrictions still apply.

See [Studio progress and recovery](studio-sync-progress.md) for the one-run controls in the mirror settings panel.

## Enable one run

1. Apply [migration 44](../crates/metadata/migrations/0044_postgres_snapshot.sql), [migration 45](../crates/metadata/migrations/0045_snapshot_recovery.sql) and subsequent migrations through [48](../crates/metadata/migrations/0048_sync_progress.sql) with matching API, worker and gateway builds. Install the agent with PostgreSQL extraction support. Keep the source credentials read-only and confirm the table is allowed.
2. Set `ARCAVIN_POSTGRES_SNAPSHOTS=true` on the API and recreate that service. The development Compose project reads this value from the environment. Start with a disposable mirror and no schedule.
3. Use the mirror's table ID and an authorized owner token to call `POST /api/v1/workspaces/{workspace}/tables/{id}/sync`. Supply a new request UUID for each intended run. Reuse the UUID only when retrying the same request.

```json
{
  "request_id": "00000000-0000-4000-8000-000000000001",
  "transfer_version": 1
}
```

4. Follow the returned ID in `GET /api/v1/workspaces/{workspace}/tables/{id}/sync/runs`. Wait for `published` before comparing the dashboard with the source. A failed run leaves the previous publication visible.

This request selects a **full snapshot** even on an incremental mirror. The saved mode stays unchanged. **Sync now**, schedules and requests without `transfer_version` continue to use the standard 1,000-row and 512 KiB limits. A larger table needs the explicit option on every refresh. See [MySQL and SQLite](mysql-sqlite-snapshots.md) for their separate settings. For a published mirror, add [the incremental option](incremental-transfers.md) to send changed values and unchanged IDs.

Disable new larger starts by reverting the API setting and recreating the service. Drain any active run before changing versions. An older agent cannot complete a larger refresh. Keep the last published copy available during a downgrade.

## Capture and delivery

An eligible poll advertises both `Arcavin-Snapshot-Transfer: 1` and `Arcavin-Postgres-Snapshots: 1`. The API checks the latest authenticated offer, connector and operator setting. The worker checks the offer again before preparing the attempt. The [gateway](../crates/managed/src/sync/transfer.rs) returns the assignment on an idle poll after checking authorization, certificate, source, configuration versions and attempt ownership. A protocol-only agent receives no assignment.

The [PostgreSQL connector](../crates/connectors/src/snapshot.rs) checks the local source binding and reads the catalog and rows under one read-only repeatable-read transaction. A mapped mirror selects its approved columns. For an unmapped first import, an empty column list on the open message requests the full supported schema. The gateway binds that schema on the first accepted begin message. Subsequent captures must match it, including column order, types and nullability.

Rows are ordered by the native integer or UUID key. The connector buffers encoded batches and one batch under construction. It closes the source transaction before delivery. The byte ceiling measures the compact UTF-8 row array, including punctuation. Process memory also includes framing, driver buffers and decoded values. The existing eight-second capture timeout, three-second statement timeout and one-second lock timeout can reject slow sources within the row and byte limits.

The [agent](../bins/agent/src/snapshot.rs) sends a begin message, acknowledged batches and a finish message through [durable staging](snapshot-staging.md). Each message fits within 512 KiB. The agent retries an unconfirmed frame once with the same bytes. It verifies the run, attempt, lease and sequence before sending the next batch. The worker publishes only after completion checks pass. Each attempt is dispatched once. The [recovery worker](snapshot-recovery.md) replaces an incomplete attempt after 30 seconds without progress and can publish a verified staged copy after interruption.

## Local acceptance

The [integration test](../scripts/postgres-snapshot.mjs) uses a disposable PostgreSQL source, the public API, a certificate-authenticated agent and gateway, and separate worker processes. It enables the option only in the test API.

| Case | Observed result |
| --- | --- |
| Integer primary key | 10,002 rows and 1,408,075 encoded bytes published in 11 batches. The saved dashboard totaled 50,025,003. Excluding the final ID returned 10,001 rows totaling 50,015,001. |
| Concurrent source edits | A transaction changed the first and last records while the agent waited to read. The initial snapshot retained both original values. The next publication updated two records, kept 10,000 unchanged and totaled 50,025,005. The filtered total became 50,015,002. |
| UUID primary key and explicit projection | 150 rows and 610,693 encoded bytes published in two batches. Every record retained its UUID. The excluded column was absent. An ordinary incremental request still hit the standard result limit. |
| Combined ceilings | 10,002 rows and exactly 10,000,000 encoded bytes published in 20 batches. |
| Rejected captures | An extra row, an extra byte and an added unmapped source column failed safely. The last published run, dashboard totals and local note survived. |
| Compatibility | A protocol-only agent could not start a larger import. The staging suite also checks disabled starts, legacy polls, repeated claims and replay after a gateway restart. |

Repeat with the development Compose project and Node.js 24.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:postgres
npm run test:sync:staging
npm run test:migrations
```
