# P8-07 · Larger incremental transfers

A workspace owner can refresh a published PostgreSQL, MySQL or SQLite mirror by transferring new and changed rows plus the IDs of unchanged rows. The agent still reads the entire selected projection in one consistent source transaction. A source without changes can therefore avoid sending row values, although exchanging fingerprints and IDs can cost more than sending very narrow rows.

See [Studio progress and recovery](studio-sync-progress.md) for the one-run controls in the mirror settings panel.

## Request a refresh

1. Drain active transfers before upgrading. Apply migrations through [48](../crates/metadata/migrations/0048_sync_progress.sql) and upgrade the API, gateway, worker and agent together.
2. Enable the appropriate [PostgreSQL](postgres-snapshots.md) or [MySQL or SQLite](mysql-sqlite-snapshots.md) snapshot setting on the API. They default to off. Wait for a fresh agent poll advertising version 1, the connector and `Arcavin-Incremental-Transfer: 1`.
3. Start with a published mirror. For a new large mirror, request a full snapshot with `transfer_version` set to 1. For the next refresh, send the following body with an authorized owner token to `POST /api/v1/workspaces/{workspace}/tables/{id}/sync`.

```json
{
  "request_id": "8e13edb0-929c-4cea-be73-79e738bbc978",
  "transfer_version": 1,
  "transfer_incremental": true
}
```

Use a fresh request UUID for each intended run. Repeat the same request to retrieve the existing run. The response identifies the run as incremental. An unavailable capability or missing baseline prevents the start. An explicit full retry cannot also request incremental transfer.

This choice applies to one run. Omitting `transfer_incremental` on a version 1 request selects a full snapshot even when the saved mirror mode is incremental. **Sync now** and manual requests without a transfer version keep the [standard sync behavior](inward-sync.md). Schedules default to standard. The [large incremental schedule](schedule-options.md#p9-05--scheduled-incremental-refreshes) requires separate operator and owner opt-ins. Disable the connector setting to stop new large runs. Drain any active run before downgrading.

## Checkpoint and publication

The [gateway](../crates/managed/src/sync/transfer.rs) reads present record IDs, ordered by ID, from the previous publication. A row needs a source fingerprint and its original encoded length to qualify. Older rows missing that length travel in full once. A successful publication records the length even if the row itself needs no update.

The [agent](../bins/agent/src/snapshot.rs) echoes the assigned open frame to request page zero. It acknowledges each checkpoint page to receive the next one. A final acknowledgement returns JSON null. An empty checkpoint has one empty final page. The gateway rejects skipped pages and premature capture. A repeated request for the current page returns the same result without renewing the lease. Only one request is outstanding at a time.

After receiving the whole checkpoint, the [connector](../crates/connectors/src/snapshot.rs) captures one snapshot and compares each source row with its fingerprint. Each batch contains at most 1,000 changed rows and unchanged IDs combined. Each direction keeps the 512 KiB message limit. Both the 10,002-row and 10,000,000-byte budgets apply to the full compact source row array before filtering.

The receiver stages one entry per key, using the stored hash and length for unchanged IDs. Unknown IDs, duplicates, overlap between changed and unchanged keys, and inconsistent finish totals block completion. The worker rechecks staging and warehouse integrity before publication. [Recovery](snapshot-recovery.md) replaces partial attempts with a new lease and checkpoint exchange. A failed run leaves the previous checkpoint intact.

Missing keys become absent only on complete publication. The warehouse retains their values and local annotations. They remain visible in unfiltered dashboards. Returning keys travel in full and count as updates.

## Local verification

With Node.js 24 and the development Compose project, run the [comparison suite](../scripts/incremental-transfer.mjs).

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:incremental
npm run test:sync:staging
npm run test:sync:recovery
npm run test:migrations
```

Each connector starts with 10,002 rows. After every change the suite compares an incremental publication against a separate full refresh of the same source. It compares record IDs, presence, source hashes, encoded lengths and every source field in both directions. It also checks publication counts, local notes and dashboard totals.

| Change | Present records | Present amount total | Unchanged IDs transferred |
| --- | ---: | ---: | ---: |
| No change | 10,002 | 50,025,003 | 10,002 |
| Update two amounts | 10,002 | 50,025,005 | 10,000 |
| Remove key 10,002 | 10,001 | 50,015,003 | 10,001 |
| Insert key 10,003 | 10,002 | 50,025,006 | 10,001 |
| Restore key 10,002 and remove 10,003 | 10,002 | 50,025,005 | 10,001 |

The PostgreSQL fixture also exercises a full-only agent, an empty legacy checkpoint, 11 checkpoint pages, duplicate acknowledgements, skipped pages, duplicate unchanged IDs, incorrect finish bytes, cleanup after abort and a 10,003rd source row.
