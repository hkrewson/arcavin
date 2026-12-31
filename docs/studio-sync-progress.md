# P8-08 · Studio sync progress and recovery

Open **Tables → Sync settings and run history** on a mirror to see the latest run and recent history. **Synchronization** shows progress across mirrors. The saved method describes the settings for ordinary runs. Each run shows its actual method separately.

## Run a larger refresh

Apply [migration 48](../crates/metadata/migrations/0048_sync_progress.sql) and use matching API, worker, gateway, agent and Studio builds. Enable the desired [PostgreSQL](postgres-snapshots.md) or [MySQL or SQLite](mysql-sqlite-snapshots.md) option. Leave other connectors disabled unless needed.

- Choose **Start large full snapshot** for a first publication or a complete refresh.
- Once the mirror has a publication, choose **Start large incremental sync** to exchange [fingerprints and changed values](incremental-transfers.md).
- **Sync now** uses standard limits. Each large action runs once and leaves the saved settings unchanged. With migration 49 and large schedules enabled, owners can [choose a recurring large transfer](schedule-options.md#p9-08--studio-schedule-controls).

The open settings panel checks run history every three seconds. The overview checks every 15 seconds while idle and every three seconds when a run is active. Elapsed time uses the server clock and includes queue time and previous attempts. The row count tracks durable receipts in the current attempt, including unchanged IDs. A standard run receives its complete count at staging. A new large attempt starts at zero. The last publication stays visible until the next successful commit.

[Mobile progress during the second attempt](evidence/p8-08/progress-mobile.png) · [Recovery after a source timeout](evidence/p8-08/recovery.png)

## Cancel and retry

Choose **Cancel sync** in the table to review a queued, extracting or staged run. Choose **Confirm cancellation** to stop it. Choose **Keep syncing** or press Escape to leave it running. The button returns to **Cancel sync** in the same position. Cancellation removes private staging and invalidates outstanding work. A source read already in progress may finish locally. Its result can no longer publish. Cancellation leaves mirror settings, the latest publication and local fields intact. A due schedule can run at the next worker check.

After a failure, review the reason and correct the cause. **Retry sync** requests the failed transfer mode again. For an incremental failure the overview also offers **Retry full snapshot**. A retry creates a new run. If another owner already recovered the mirror, refresh the status. For a cancelled run, start a new sync when ready.

## API

Run history and workspace health include a `progress` summary with `large_transfer`, `incremental`, `scheduled`, `rows_received`, `attempt` and `elapsed_seconds`. The attempt number applies to large transfers after the worker prepares the first attempt. Old runs without retained counters use the complete record count when available.

An unrestricted owner with workspace management, table schema and table read access can call `POST /api/v1/workspaces/{workspace}/tables/{id}/sync/cancel`. Supply the active run ID and a fresh command UUID.

```json
{
  "run_id": "4fa95718-9231-466d-80f4-419fe1773618",
  "request_id": "3ad15940-95e0-4e52-83b2-a3f969b484ec"
}
```

Repeating the same command returns the original result. A new command for an inactive run returns HTTP 409. Cancellation records a `table.sync_cancelled` event. The worker and gateway serialize publication and cancellation on the mirror. A due schedule waits for an active run to finish and skips missed slots.

## Verification

The [browser integration suite](../scripts/sync-progress.mjs) uses two isolated Chromium contexts, a disposable database, an authenticated agent and separate worker invocations. It combines real PostgreSQL publications with controlled agent messages to interrupt delivery at a known row count.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:progress
npm run test:sync:staging
npm run test:migrations
```

Use Node.js 24 and a Playwright browser, or set `ARCAVIN_CHROMIUM_PATH` to an installed Chromium executable. The test checks batch replay, attempt replacement, stale leases, cancellation permissions, schedule exclusion, retry from a second session, retained publication and a successful 10,002-row incremental recovery. It checks horizontal overflow at 390 pixels and runs automated accessibility checks on the settings panel.
