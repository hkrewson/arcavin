# P9-01 · Scheduled refresh baseline

The Phase 8 scheduler uses standard limits even after an owner publishes a larger snapshot. On PostgreSQL, MySQL and SQLite, a scheduled refresh over either limit reported `result_too_large`. The last complete publication stayed available. An owner could recover with a manual large transfer without moving the next scheduled time.

## Local results

On December 30, 2026, all 24 cases met expectations. Eighteen published and six correctly rejected oversized standard refreshes. The final run passed 372 API assertions, including the shared identity checks. No disposable databases remained. The homelab was unchanged.

| Connector | Highest worker peak (bytes) | Highest agent peak (KiB) | Largest staged tuple total (bytes) |
| --- | ---: | ---: | ---: |
| PostgreSQL | 11,730,944 | 12,336 | 1,846,338 |
| MySQL | 10,379,264 | 12,632 | 1,846,338 |
| SQLite | 10,194,944 | 13,296 | 1,846,338 |

The local run used memory-backed storage for the auxiliary MySQL and PostgreSQL fixture containers to conserve Docker disk space. These measurements describe one local pass. The workload and storage layout can affect timing and memory use.

## What the tests establish

The [baseline suite](../scripts/schedule-baseline.mjs) exercises eight runs per connector through an isolated API, gateway, agent and worker. The [run measurements](evidence/p9-01/baseline.json) contain aggregate results only. The [mixed-version suite](../scripts/sync-acceptance.mjs) separately covers the previous agent. P9-01 uses the current agent throughout, so an older agent cannot account for the failures.

| Source data | Request | Expected result per connector |
| --- | --- | --- |
| 35 rows | Two standard scheduled full runs | Insert 35, then update one and keep 34 unchanged. |
| 150 rows with 3,400-byte labels | Standard scheduled full | Publish 513,493 compact row bytes. Replacing one original key leaves 150 present and one retained. |
| Same 150 keys with 3,500-byte labels | Standard scheduled full, then manual large full | Reject 528,493 compact row bytes. Keep the prior publication and retained record. The manual refresh publishes all 150. |
| 10,002 integer keys and amounts | Manual large full | Publish 297,853 compact row bytes. The amount sum is 50,025,003. Excluding the final ID returns 10,001 rows totaling 50,015,001. |
| Increase the first amount by one | Standard scheduled full | Reject the row count. Both dashboard results and the local note stay unchanged. |
| Same edited source | Manual large incremental | Update one record and retain 10,001 unchanged. Full and filtered sums become 50,025,004 and 50,015,002. Both agree with the source. |

The standard ceiling is 1,000 rows and 512 KiB for the **whole result**, including metadata. The narrow fixture isolates the row limit. The wide fixture crosses the byte limit below 1,000 rows and keeps every cell below 4 KiB. The harness calculates compact input bytes from known fixture values and checks them against staged source lengths on success. A failure has no staged payload. Its byte count describes the input.

For each scheduled case, only the disposable mirror's due time moves to 31 minutes before the test. A single run advances the due time by exactly three 15-minute intervals. The test checks this after both success and failure. Manual runs must leave the due time unchanged. Failure checks compare the published run ID, capture time and fingerprints of mirror metadata and warehouse rows before and after. Sync quality verifies present and retained counts and key integrity. Every terminal state must leave zero staging rows, batch receipts and attempts.

## Checks to preserve in Phase 9

- [Manual requests](../crates/managed/src/sync/mod.rs) authorize the owner, lock the source, honor request replay and validate transfer version, connector setting, a recent agent offer, connector support and the incremental baseline before attaching a plan.
- The [scheduler](../crates/managed/src/sync/worker.rs) resolves the mirror's [schedule authorization](../crates/metadata/src/identity.rs), checks management access, locks the source and claims a due mirror only if enabled and idle. It queues the saved method directly. A prior manual transfer plan has no effect on the next slot.
- Both paths bind source, agent and mirror versions. Worker transitions recheck authorization and versions. [Transfer receipt](../crates/managed/src/sync/transfer.rs) verifies agent identity, the active plan and the attempt. Publication checks staged completeness and warehouse conflicts before committing. Preserve these checks when introducing a saved transfer size. The final post-publication authorization recheck inside the transaction currently applies to manual transfers. Cover expiring scheduled credentials explicitly in P9-03.

## Reproduce

Use Node.js 24 and Docker with Linux cgroup v2. The fixture harness starts disposable database containers and mounts a read-only SQLite reporting file for the agent. Only the test writer replaces the file. No live credentials or homelab access are needed.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:schedule-baseline
```

The command writes `.local/p9-01/baseline.json`. Review the results before replacing the evidence. Times use the database clock from run creation through the terminal transaction's recorded finish. Worker memory is the largest cgroup peak across one-shot invocations for a case. Agent memory is the fresh process's resident high-water mark in KiB. Staged bytes sum stored tuple sizes and exclude indexes and logs. SQLite's version refers to the fixture writer. The dashboard array lists count, total, filtered count and filtered total in that order.
