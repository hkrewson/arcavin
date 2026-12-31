# P8-05 · Snapshot recovery and atomic publication

A larger PostgreSQL refresh keeps the last publication available until a complete replacement commits. A lost response can mean that the server already accepted a message. The agent retries the same bytes once. If delivery remains uncertain, the server decides whether to publish or request a fresh capture.

## How a run recovers

[Migration 45](../crates/metadata/migrations/0045_snapshot_recovery.sql) adds an attempt number and progress time to each active transfer. Apply it with matching API, worker, gateway and agent builds. Keep the [PostgreSQL option](postgres-snapshots.md) off until the upgrade finishes. For large scheduled transfers, see [scheduled recovery](schedule-options.md#p9-07--failure-cancellation-and-recovery).

| Situation | Behavior |
| --- | --- |
| A poll response is lost or the agent stops during capture | The lease expires after 30 seconds without progress. The next worker check replaces the attempt. An eligible agent can claim the new assignment. |
| Delivery stops after some batches | The worker removes partial receipts and rows and issues a new attempt ID and lease token in the same transaction. The next capture starts at the beginning under a new source snapshot. |
| An acknowledgement is lost | An identical batch can be replayed during the active lease. It gets the same acknowledgement without extending the lease. An identical finish can be replayed after staging or publication while authorization and configuration still match. |
| The worker stops during publication | The database rolls back the warehouse changes, presence flags, checkpoint, audit event and outbox together. Another worker can publish the complete staged copy without reconnecting to the source. |
| Access is withdrawn or the mirror changes | The gateway refuses further work. The worker checks authority and versions before publication. Failure or cancellation removes private staging and preserves the previous publication. |

The [receiver](../crates/managed/src/sync/transfer.rs) starts the inactivity clock at dispatch. New checkpoint pages, final checkpoint confirmation, a newly accepted begin and new batches renew it. It rejects expired frames even before the worker rotates the lease. A queued replacement has no inactivity clock until dispatch. There are at most **three attempts within the original 120-second run budget**. The worker reports `transfer_attempts_exhausted` after three stalled attempts or `run_expired` at the run deadline. Cleanup and replacement require a running worker. After a terminal failure, correct the cause and start a new run with a fresh request ID.

If two workers pick the same run, a transaction-scoped advisory lock lets one proceed while the other yields before locking the source. The [publication worker](../crates/managed/src/sync/worker.rs) checks the staged schema, record count, receipt sequence, byte totals and attempt ownership again before applying changes. A missing row fails the run with `snapshot_rejected`. A source-owned warehouse conflict blocks publication. A local field edit stays on the record. The transaction locks the relevant permissions and versions and rechecks the initiating credential or schedule grant before commit.

## Local acceptance

Use the development Compose project and Node.js 24. Both integration suites create disposable source and warehouse databases.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:recovery
npm run test:sync:staging
npm run test:migrations
```

The [PostgreSQL recovery test](../scripts/snapshot-recovery.mjs) stopped an agent while its read waited on a source lock. After a source edit committed, the replacement captured 10,002 rows in 11 batches. A local note was edited after staging. The test then interrupted the database session during the outbox insert, after the warehouse writes and audit insert. The previous total of **50,025,003** remained visible. After rollback, all 10,002 staged rows were still present, and neither event had committed.

With the agent stopped, two workers competed to publish that copy. The dashboard total became **50,025,006**. The test verified one publication audit event, one outbox entry, the expected record revision, the edited note and empty staging. An additional worker pass did not repeat publication.

The [gateway tests](../scripts/sync-staging.mjs) discarded batch and finish response bodies, restarted the gateway, tried stale leases, exhausted the attempt budget, removed a staged row and revoked the initiating token during extraction and after staging. The previous publication and checkpoint remained intact on failure. The tests move timestamps in the disposable database to exercise timeout boundaries without a real-time wait. They also stage and cancel a 10,002-row, 10,000,000-byte fixture.

These checks cover process interruption and database rollback in the local PostgreSQL pilot. The [MySQL and SQLite suite](mysql-sqlite-snapshots.md) also interrupts a partially staged transfer on each connector. They do not measure recovery latency under sustained load.
