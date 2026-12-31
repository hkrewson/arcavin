# Background processing and live updates — P1-05

Implemented locally on 2026-12-17. `docker compose up --build -d --wait` now starts a separate Rust `worker` process alongside the API, Studio and databases. Worker logic is in `crates/managed/src/jobs.rs`; `bins/worker` owns process lifecycle. No user JavaScript runs in this worker.

## Durable recalculation

Migration 0005 adds a calculation job per managed table and a derived record cache. Existing managed tables receive an initial pending job. All supported table/field/formula/record mutations schedule work through the shared metadata event path. Variable changes invalidate every managed table in the variable's scope, so even variable pickers without formula dependencies refresh. Table permissions also cause a change signal. Other identity events remain outside this calculation queue.

Scheduling is part of the same database transaction as the source write, audit event, outbox event and retry receipt. Each change increments a per-table generation, clears the scan cursor and invalidates any old lease. Duplicate command retries replay their receipt without scheduling a second generation. `outbox.processed_at` means this event has been handed to the durable calculation queue; it does not mean the calculation has finished. Pre-P1-05 outbox rows remain historical; the migration schedules current table state rather than replaying history.

Workers claim pending jobs with `FOR UPDATE SKIP LOCKED`, a fresh random lease token and a 30-second lease. Multiple workers can run against the same database. Each pass evaluates at most 100 rows, using the existing Rust formula engine within a repeatable-read snapshot. The scan cursor and cached page commit together. Jobs yield between pages and are ordered by availability, allowing other tables to progress.

Publication locks the job row and checks the generation, token and lease expiry. A superseded generation or replaced/expired lease cannot publish. Source mutations acquire the job row when invalidating; therefore publication either precedes the mutation and is immediately invalidated, or sees the new generation and is rejected. Workers never lock source/catalog rows after taking the publication lock.

Only a fully completed generation is available to API reads. Partial pages and old generations are not served. Reads authorize the caller first and use one repeatable-read transaction; when the cache is absent or pending they evaluate current inputs directly. This preserves correctness while workers are stopped or retrying. Base record revisions, formula revisions, variable revisions and explicit calculation errors are retained in cached results. A formula error is a completed calculation with an error value, not a queue failure or zero.

Failures roll back page publication and retain durable work. Retry delay increases from one second to a maximum of 60 seconds, without silently discarding jobs. A process kill or timeout leaves a lease that another worker can reclaim after expiry. A replacement generation resets retry state. Each process enforces a 20-second page timeout and database statement timeouts; unsupported or unusually expensive workloads still need measurement. Cache cleanup occurs when the next generation starts, removing deleted record snapshots. The cache is derived and can be rebuilt from managed data and metadata.

## Open clients

Studio checks the selected table's calculation status every two seconds using the normal Authorization header. This is authenticated polling, not WebSocket/SSE push. There are no bearer tokens in URLs or persistent browser storage. Requests are sequential, cancelled when the selected table/session closes, and back off to 15 seconds after repeated failures. Every check revalidates current credentials and table permissions.

A generation change or background completion refreshes the visible page and permissions. On reconnect, comparing durable generations catches changes made while disconnected; no notification replay buffer is required. A disconnected client labels displayed data as potentially out of date. Permission loss removes the table and closes editors; revoked credentials clear the session.

Open record/schema/formula editors retain drafts. The grid updates, while a notice explains that the editor still contains its original inputs. Reload record/table explicitly loads current input or definitions and discards drafts. Base record revision checks continue to reject stale saves. When no editor is open, table metadata refreshes automatically. Newly created tables in another session still require reloading the table list.

The UI distinguishes connected/interrupted live checks from pending/current/retrying background calculations. "Current" means the worker completed the table generation; formula runtime errors can still exist in its records. API readiness remains independent of worker availability because reads and writes continue safely without it.

## Interface and operation

`GET /api/v1/workspaces/{workspace}/tables/{table}/calculation` returns `generation`, `completed_generation`, `state` (`pending`, `calculating`, `retrying`, `current`) and `attempts`. It requires the same table-read authority as records, returns no record values, and uses non-cacheable responses. Workspace or table scope cannot be widened by this route.

```sh
# Inspect/start/stop the local calculation process.
docker compose logs --tail 50 worker
docker compose stop worker
docker compose up -d worker

# Isolated integration checks; development records are not changed.
npm run test:jobs
npm run test:jobs:browser
```

The worker uses the existing trusted application database role, without DDL privileges. A distinct worker-only role, operational metrics/alerts, cache retention controls, queue administration UI and production sizing remain future hardening. This implementation recomputes entire affected tables in bounded pages; it does not yet optimize to affected records or dependency subgraphs. Sustained mutations can postpone completion, while reads continue to calculate fresh values. Raw external SQL writes are outside the supported mutation path and do not schedule recalculation. Remote-source events will join this path when connectors/sync are implemented.

## Verification

The isolated integration suite exercises two workers, multi-page results, changes during a blocked calculation, killed-worker recovery, expired-owner fencing, committed cursor recovery, publication rollback/retry, explicit error values, deletion cleanup and authorized status access. Browser checks cover automatic refresh, preserved drafts, reconnection and permission loss. The real-browser workflow changes a variable in a second open client while the first keeps an unsaved record draft, then stops/restarts the worker and checks pending/current states. See [evidence](evidence/p1-05/report.json). Production backup/restore guarantees remain P1-11.
