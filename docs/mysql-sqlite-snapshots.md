# P8-06 · Larger MySQL and SQLite full snapshots

An owner can request a full refresh of up to **10,002 rows and 10,000,000 encoded row bytes**. Both limits apply together. Each message fits within 512 KiB. Source cells remain limited to 4,096 bytes. **Sync now**, schedules and ordinary requests keep the [standard limits](inward-sync.md#limits-and-mapping).

See [Studio progress and recovery](studio-sync-progress.md) for the one-run controls in the mirror settings panel.

## Enable a connector

1. Drain active transfers. Upgrade the API, worker, gateway and agent together and apply migrations through [48](../crates/metadata/migrations/0048_sync_progress.sql). The connector migration preserves an agent's last PostgreSQL offer. Each authenticated poll replaces the list of supported connectors.
2. Check the [read-only source configuration](connectors.md) and the allowed table. Set only the desired option on the API and recreate that service. Both options default to false.
3. Wait for an agent poll advertising `Arcavin-Snapshot-Transfer: 1` and the matching capability. A PostgreSQL offer alone cannot enable either connector.

| Source | API setting | Agent poll header |
| --- | --- | --- |
| MySQL | `ARCAVIN_MYSQL_SNAPSHOTS=true` | `Arcavin-MySQL-Snapshots: 1` |
| SQLite | `ARCAVIN_SQLITE_SNAPSHOTS=true` | `Arcavin-SQLite-Snapshots: 1` |

Use the mirror table ID and an owner token to call `POST /api/v1/workspaces/{workspace}/tables/{id}/sync`. Supply a fresh request UUID for each refresh. Reuse it for retries of that request.

```json
{
  "request_id": "a496b244-b48c-4171-886b-2706dce7c7ad",
  "transfer_version": 1
}
```

The selected run is a full refresh. A published mirror can also use [incremental transfers](incremental-transfers.md). The saved mirror mode stays unchanged. To disable new starts, set the corresponding option to false and recreate the API. Allow existing runs to finish before a downgrade.

## What the agent reads

The [connector](../crates/connectors/src/integer.rs) checks the schema and reads rows in integer primary key order within one read-only transaction. A first import without a mapping takes all supported columns of a readable table. An explicit mapping selects only approved columns. A refresh checks the bound schema. The agent closes the transaction before sending the encoded batches. The eight-second capture timeout can reject slow reads within the size limits.

- MySQL uses InnoDB, verified TLS, restricted grants and repeatable read. DECIMAL values travel as decimal strings and publish as numeric fields.
- SQLite opens the reporting file read-only. Use TEXT for exact decimal strings. SQLite REAL and NUMERIC columns remain unsupported. For replacement, prepare a complete, closed, self-contained file and atomically rename it into place in the mounted directory. An open read finishes against the original file. A fresh capture opens the replacement.
- Both connectors preserve SQL NULL, empty text and a single space as distinct values. The agent clock supplies capture time. The extraction ID identifies one attempt. [Recovery](snapshot-recovery.md) discards partial rows and starts a new read when that attempt expires.

## Local verification

With Node.js 24 and the development Compose project, run the [connector suite](../scripts/integer-snapshots.mjs) and the Unix file replacement test.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:mysql-sqlite
bash scripts/cargo.sh test --locked -p arcavin-connectors sqlite_replacement_keeps_one_file_per_capture
```

The suite exercises each connector through the API, authenticated gateway, agent and separate worker processes.

| Case | Expected result |
| --- | --- |
| Wide projection | 150 rows in two batches, 603,493 encoded bytes. The excluded field stays absent. |
| Full import | 10,002 rows in 11 batches, 2,018,194 encoded bytes. The dashboard totals 50,025,003. Filtering out the final key gives 50,015,001. |
| Exact values | All 10,002 prices retain `9007199254740993.123456789012345678`. The first three labels preserve NULL, empty text and one space. |
| Interrupted transfer | The agent stops during batch two. A fresh attempt drops partial staging and includes all three source edits. |
| Interrupted publication | Rollback retains the prior dashboard and local edit. Two workers recover one publication with a total of 50,025,006 and one audit and outbox event each. |
| Combined limits | Exactly 10,000,000 bytes across 10,002 rows publish in 20 batches. One extra row, one extra byte or schema drift leaves the last publication intact. |
