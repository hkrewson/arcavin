# P9-02 · Saved schedule options

**Phase 9, migrations 49 and 50.** The API can save a transfer size per mirror. The worker dispatches standard schedules and opt-in large full or incremental transfers. Owners can [edit schedules in Studio](#p9-08--studio-schedule-controls). The [alpha79 deployment](phase-9-acceptance.md#homelab-deployment) keeps both catalog schedules on standard transfers.

## Contract

Owners use `POST /api/v1/workspaces/{workspace}/mirrors` to create a mirror or `PATCH /api/v1/workspaces/{workspace}/tables/{id}/sync` to update it. The [generated client](../packages/api-client/src/generated.ts) exposes `schedule_transfer` on creation, configuration and mirror information. Table details and synchronization health return the saved size. Run progress describes the actual transfer used.

| Field | Meaning |
| --- | --- |
| `schedule_transfer` | `standard` or `large`. The size applies only to scheduled runs. New mirrors and batch imports default to standard. |
| `incremental` | Selects the saved full or incremental method independently of size. Omitting this field on update keeps the current method. |
| `interval_minutes` | Supply the complete interval on every save. An integer from 1 through 1,440 defines a schedule. Omitting it or sending null removes the schedule and clears the size to standard. |
| `enabled` | Set false with the interval still present to pause and retain the size. Re-enabling checks the baseline again. |
| `expected_version` | The current mirror version is required for a settings update. Each successful edit increments it. |
| `run_guard` | Optional on update. Supply an empty object when no run is active or include the confirmed `active_run_id`. A mismatch returns HTTP 409 and rolls back the edit. |
| `request_id` | A new UUID per command. An identical replay returns the original result. Reusing the UUID with different settings conflicts. |

Example settings update for a full schedule in a disposable workspace

```json
{
  "request_id": "57290162-f8d1-4676-9552-63156f02eb69",
  "expected_version": 3,
  "run_guard": {},
  "enabled": true,
  "interval_minutes": 15,
  "incremental": false,
  "schedule_transfer": "large"
}
```

An older client sending a new interval without `schedule_transfer` preserves the existing size. Sending `standard` explicitly switches back to standard. Missing fields on pre-upgrade command receipts decode as standard. Changing settings still cancels active work and uses the existing schedule authorization rules. Manual full and incremental actions leave the saved size unchanged.

Invalid sizes, explicit null for the size, invalid intervals and an explicit large size without an interval return HTTP 400. An enabled large incremental schedule requires a published large full run matching the current source version and mirror schema. A new mirror cannot meet that requirement. Missing baselines and stale versions return HTTP 409. See the [readiness requirements](#p9-03--authorization-and-readiness) before enabling a large schedule.

## P9-03 · Authorization and readiness

Large scheduled transfers default to off. Set `ARCAVIN_LARGE_SCHEDULES=true` and the corresponding connector option on both the API and worker in a disposable environment. The [development](../compose.yaml) and [homelab](../ops/homelab/compose.yaml) definitions pass these settings to both processes. The connector options also control manual large requests. Enabling all three alone leaves large schedules disabled.

| Source | Required connector option |
| --- | --- |
| PostgreSQL | `ARCAVIN_POSTGRES_SNAPSHOTS=true` |
| MySQL | `ARCAVIN_MYSQL_SNAPSHOTS=true` |
| SQLite | `ARCAVIN_SQLITE_SNAPSHOTS=true` |

Creating, editing or resuming an enabled large schedule requires an owner with workspace management, table schema and table read access. The enabled source and its enrolled, unrevoked agent must belong to the workspace. The [readiness check](../crates/managed/src/sync/readiness.rs) requires an authenticated poll within the last 30 seconds advertising transfer version 1 and support for the source connector. Incremental scheduling also requires incremental support and the compatible baseline described above. A missing permission at the operator level or an incompatible offer returns HTTP 409 with `unsupported_transfer`. Owners can pause, remove or switch a schedule to standard while the agent is unavailable.

The [worker](../crates/managed/src/sync/worker.rs) checks the bound owner credential or mirror-specific grant, active membership, source and agent versions, saved method, size and transfer readiness. It holds the authorization and definition locks while writing. Before committing a large scheduled publication, it checks readiness and the credential again using the database clock. A failed check rolls back the publication and keeps the prior records visible.

The [integration fixture](../scripts/schedule-options.mjs) advances a 10,002-row PostgreSQL mirror to its due time and lets the worker dispatch the scheduled transfer. It tests permission changes between staging and publication. Seven blocked cases preserved the previous publication and all record references. They covered each missing operator setting, a previous agent replacing the offer, a disabled source, a changed agent version, a revoked grant and expiry during publication. A valid grant then allowed publication. The mixed-version run used an agent built from the alpha66 source archive. Without a previous image the test sends an authenticated poll without transfer capabilities.

## P9-04 · Scheduled full snapshots

Use the full schedule example above with both operator settings enabled. No initial manual publication is required. The worker checks authorization and the agent offer at the due time. It commits the run, transfer plan, audit event and next due time together. The plan records the connector, source table, full method and selected columns. A first import of all columns discovers its projection during capture. Later runs use the accepted schema. When the enrolled agent claims the transfer, the gateway rechecks the schedule’s owner credential or mirror-specific grant.

The worker admits one large scheduled run at a time across the database. Other large schedules remain due while that run is active. Standard schedules remain eligible. If permissions or the offer are unavailable at dispatch, the mirror records the reason and advances to its next slot without creating a run. A successful publication clears the error. The prior publication stays visible throughout extraction and staging.

The [full schedule test](../scripts/schedule-full.mjs) runs the same checks on PostgreSQL, MySQL and SQLite. It stops the agent after a fresh poll, verifies the saved plan after the worker exits, then starts a new agent process to claim it. A separate worker invocation publishes the staged result. The fixture advances a 15-minute schedule to 31 minutes overdue and checks that its next slot is exactly 45 minutes after the original due time.

| Check on each connector | Rows | Total | Total excluding ID 10,002 |
| --- | ---: | ---: | ---: |
| First scheduled publication | 10,002 | 50,025,003 | 50,015,001 |
| Blocked slot after editing ID 1, prior publication retained | 10,002 | 50,025,003 | 50,015,001 |
| Next scheduled publication | 10,002 | 50,025,004 | 50,015,002 |

All six publications matched the source and dashboard totals. Each refresh updated one record and kept 10,001 unchanged. All source keys retained their managed record IDs and the local note survived. No attempts, batch receipts or staged rows remained after publication.

## P9-05 · Scheduled incremental refreshes

Start with a successful large full publication. In the settings example above, set `incremental` to `true`, keep `schedule_transfer` set to `"large"` and use the latest mirror version and a new request UUID. The agent must advertise incremental support on its latest poll. Manual requests leave the saved schedule unchanged.

At each due time the worker verifies a large full publication for the current source version and accepted schema. It saves the incremental method in the run and its transfer plan. The agent uses the [paged checkpoint](incremental-transfers.md#checkpoint-and-publication) from the latest publication and reads the full source projection in one consistent snapshot. It sends IDs for unchanged rows and values for new and changed rows. Missing records stay in the mirror with their local fields and relationships. Returning keys reuse their original record IDs.

If the source version or schema no longer matches the baseline, the worker records `schedule_baseline_required` on the mirror. The blocked slot creates no run and the previous publication remains visible. Review the source and accepted columns, then request a large full snapshot. A successful publication restores eligibility for the next scheduled incremental refresh.

The [scheduled checks](../scripts/schedule-incremental.mjs) use the [independent full mirror comparison](../scripts/incremental-transfer.mjs) on PostgreSQL, MySQL and SQLite. Each case compares source fields, record IDs, presence, fingerprints and encoded lengths across both mirrors. It also checks local notes, a link to the disappearing record, revisions of unchanged rows and the next due time. All 18 scheduled publications matched the independent full mirrors. Each connector also skipped one invalidated slot before recovery. The totals below include present rows only. Unfiltered dashboards also include retained records.

| Source change | Present rows | Amount total |
| --- | ---: | ---: |
| No change | 10,002 | 50,025,003 |
| Increase amounts for IDs 2 and 9,999 by one | 10,002 | 50,025,005 |
| Remove ID 10,002 | 10,001 | 50,015,003 |
| Insert ID 10,003 | 10,002 | 50,025,006 |
| Remove ID 10,003 and return ID 10,002 | 10,002 | 50,025,005 |
| Refresh after a source version change and a new full publication | 10,002 | 50,025,005 |

## P9-06 · Cadence and concurrency

A due mirror keeps its place in the schedule until the worker can admit it. The worker allows one active run per mirror and one scheduled large transfer across the database. Other large mirrors wait with a due timestamp. They consume no run, lease or staging space while waiting. A standard mirror with an available agent can still refresh.

The [worker](../crates/managed/src/sync/worker.rs) locks the mirror and checks its version, original due time and active runs again before dispatch. The scheduled request event records `due_at` and `queue_delay_ms`. This delay includes downtime and time waiting for capacity, measured from the original slot to run creation. The two-minute large transfer deadline begins at run creation. It includes waiting for the agent and stays fixed across attempts.

The next due time advances by whole intervals on the original schedule. If a scheduled run spans more slots, publication, cancellation or failure skips those elapsed slots as well. Errors that pause the schedule still leave the due time empty. A manual refresh leaves the scheduled slot in place. If it wins the race, the schedule can run once after that manual request finishes. If the schedule wins, the competing manual start returns HTTP 409.

The [concurrency test](../scripts/schedule-concurrency.mjs) uses an isolated PostgreSQL workspace, two workers and two enrolled agents. It holds a source row lock to control the order of competing requests and adjusts due times only in the fixture.

| Scenario | Verified result |
| --- | --- |
| Two large mirrors due 1,441 and 61 minutes ago on 15-minute schedules | One large transfer starts. The other mirror keeps its due time without creating a backlog of runs. |
| Delayed large agent | The second agent publishes three records on a standard schedule before the first agent claims its transfer. |
| Competing workers at publication | Both 10,002-row mirrors publish once each. Each publication has one audit event and matching outbox entry. |
| More intervals elapse during a run | Successful, cancelled and expired runs retain the original cadence without immediately replaying missed slots. |
| Manual start and settings edits | The first admitted request wins. A pause during admission prevents stale dispatch. An interval edit cancels the old attempt and preserves the latest publication. |

These checks cover contention at a single large scheduled transfer limit. See the [P9-10 measurements](schedule-resources.md) for repeated cycles with one and two large mirrors, including the delay to a standard mirror.

## P9-07 · Failure, cancellation and recovery

A scheduled large transfer follows the [snapshot recovery rules](snapshot-recovery.md). Only a committed publication changes the visible records, source checkpoint and publication timestamp. An interrupted publication may leave a complete staged copy for a worker to retry while permissions, capabilities and the deadline remain valid.

| Situation | Outcome and next action |
| --- | --- |
| Capture or delivery stops | After 30 seconds without progress, the worker can replace an idle attempt within the original 120-second deadline. An eligible agent starts a new capture. Expired attempts cannot add batches. |
| The run expires or exhausts three attempts | The run fails and its staging is removed. Check the source and agent before the next interval. |
| An owner cancels the run | The active attempt ends. The next future slot remains on the original cadence. |
| An owner pauses the schedule | The active run is cancelled and the due time clears. Resume with the current mirror version and a fresh agent offer. |
| The agent identity rotates | The old run is cancelled with `agent_rotated`. Enroll the replacement and confirm its connector offer. The saved schedule remains eligible for a later interval. |
| The agent is revoked | The old run is cancelled with `agent_revoked`. The revoked identity cannot resume it or receive new work. |

[Agent identity changes](../crates/agents/src/lib.rs) and [scheduled transfer cancellation](../crates/metadata/src/schedule.rs) commit together. Cancellation removes attempt leases, receipts and staged rows. A replacement identity cannot continue an old attempt.

The [scheduled recovery test](../scripts/schedule-recovery.mjs) uses a disposable 10,002-row PostgreSQL mirror. It interrupts a real incremental capture and stops a publication during its outbox insert. Two workers then recover one publication and retain a local edit. Authenticated partial batches exercise expiry, cancellation, pause and rotation. The test compares publication IDs, timestamps, records and checkpoint data before and after each failure. After rotation, a new scheduled full snapshot raises the dashboard total from 50,025,006 to 50,025,007, matching the edited source. Revoking the agent after the next incremental capture removes all 10,002 staged rows and preserves that total.

## P9-08 · Studio schedule controls

Open the mirror in its dataset and expand **Sync settings and run history**. The saved schedule shows its current size, method, interval and next due time in local time. Choose an interval and **Scheduled transfer size**, then review the estimate before choosing **Save sync settings**. Saving restarts the interval from the server time at save. An unresolved schema or warehouse conflict keeps scheduling paused.

- **Sync method** applies to scheduled runs and **Sync now**. **Sync now** uses standard limits. The large full and incremental buttons request one run each and leave the schedule unchanged.
- For a large incremental schedule, first publish a compatible large full snapshot. The preview checks the operator settings, source, agent offer and baseline. The worker checks readiness again at dispatch. Agent contact alone cannot guarantee a successful source read.
- Clear **Synchronization enabled** and choose **Pause sync** to suspend both manual and scheduled runs. Leave the other settings unchanged to keep them. Check the box and choose **Resume sync** to restart. To keep manual runs available and remove the schedule, choose **Manual** while enabled and save.
- If a sync is active, Studio asks before cancelling it. Dismiss the confirmation to leave it running. If another owner changes settings, the draft stays visible. **Reload sync settings** replaces it with the saved values.

Studio refreshes the owner-only `GET /api/v1/workspaces/{workspace}/tables/{id}/sync/schedule` preview every 15 seconds while open and checks again before saving. The response includes the mirror, server time, active run ID and eligibility for standard, large full and large incremental runs. The settings command checks both the mirror version and the reviewed run under the mirror lock. Older clients that omit the guard retain their existing cancellation behavior.

The [Studio test](../scripts/schedule-studio.mjs) uses two owner sessions and a viewer, a 375-pixel viewport, keyboard selection and a 10,002-row PostgreSQL publication. It queues a run between preview and save, checks both confirmation choices, and verifies that pausing retains the publication. The viewer can read the table and receives HTTP 403 for the preview and settings update.

## P9-09 · Health, freshness and repair

Open **Synchronization** to compare the last successful publication, the latest run and the saved schedule. Times appear in local time. **Open table** leads to the settings and one-time transfer actions.

| What Studio shows | What happened | What to do |
| --- | --- | --- |
| Schedule overdue | The interval is still due. Another large schedule may be using the available capacity. | Check the worker and active runs. The due time stays in place while waiting. |
| Schedule blocked | The worker checked the schedule and started no run. Each elapsed interval counts as missed. | Follow the displayed action and check the next due time. Restore agent polling, check operator settings or renew schedule access as indicated. A missing incremental baseline requires a compatible large full publication. |
| Skipped intervals | One run started. Additional intervals elapsed before admission or while it was active. | Check the run outcome and next due time. The worker keeps the original cadence and skips replay of elapsed intervals. |
| Last run failed | A run started and failed. A later blocked interval can appear alongside it. | Review the run error and fix its cause. Retry applies to the latest failed attempt only. |

[Migration 50](../crates/metadata/migrations/0050_schedule_health.sql) adds the latest scheduling decision. Table details and owner health expose it as `mirror.schedule_check`. It contains the original `due_at`, optional `blocked_reason` and `missed_intervals` for that decision. The count includes skipped slots through completion. Each new decision replaces the previous one. Saving settings clears it. Existing mirrors start with no decision and no reconstructed history. Manual runs leave the decision intact. Use `latest_error` on the health response for the latest attempt and `published_at` on the mirror for the retained data.

The [related report check](../scripts/related-freshness.mjs) blocks three 15-minute intervals, restores the worker option and holds the next large parent snapshot in staging. Two child records remain grouped under the published parent title. Studio and the downloaded CSV identify the separate capture and publication times for both mirrors. Removing the viewer’s parent access clears the related dashboard and denies the report and export before and after publication. The base-only report stays readable. The owner sees the new title after publication.

## Upgrade and verification

[Migration 49](../crates/metadata/migrations/0049_schedule_transfer.sql) adds a non-null text column with a standard default and a database constraint. It leaves the token binding untouched. This avoids triggering grant replacement on existing schedules. Apply migrations with matching API, gateway and worker binaries.

The [migration test](../scripts/migration-checks.mjs) stops at the alpha78 schema and compares mirror settings and associated token records across the upgrade and repeat migration. The [API test](../scripts/schedule-options.mjs) exercises old and new request shapes, permissions, replay, stale versions, pause and resume, a 10,002-row manual full publication, baseline validation and manual reset. The [schedule baseline](phase-9-baseline.md) covers unchanged standard behavior on all three connectors.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:migrations
npm run test:sync:postgres
npm run test:sync:schedule-options
npm run test:sync:schedule-baseline
npm run test:sync:schedule-full
npm run test:sync:schedule-incremental
npm run test:sync:schedule-concurrency
npm run test:sync:schedule-recovery
npm run test:sync:schedule-studio
npm run test:sync:schedule-health
```

To repeat the mixed-version check with a locally available pre-transfer image, set `ARCAVIN_PREVIOUS_AGENT_IMAGE` for `npm run test:sync:schedule-options`.
