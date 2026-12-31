# Mirror pair membership and refresh

**Development API and Studio controls, migrations 51 through 53.** Pairing pauses both mirrors immediately. Existing publications stay available. A [shared interval](#p10-06--shared-schedule) schedules both publications together. Use disposable mirrors for failure testing. See the [homelab deployment](phase-10-acceptance.md#homelab-deployment). [Phase 10](phase-10.md) tracks authorization, coordinated publication, scheduling and Studio controls separately.

## Operator control

`ARCAVIN_MIRROR_PAIRS` defaults to `false`. Set it to `true` on both the API and worker to allow pairing, manual refreshes and shared scheduling. Turning it off leaves paired mirrors paused. Owners can still inspect and unpair them, even after a source becomes unavailable. A worker with pairing disabled rejects a pending pair refresh and keeps both prior publications. The large transfer switches have no effect on pair eligibility.

Migration 59 adds a separate [pair capture setting](pair-snapshot-protocol.md). Existing pairs continue to read each source table independently.

## Owner workflow

Use the [client](../packages/api-client/src/index.ts) functions `mirrorPairs` and `changeMirrorPair`, or send GET and POST requests to `/api/v1/workspaces/{workspace}/sync/pairs`. Both require workspace management, table schema and table read permissions.

1. Review the imported source relationship and both mirrors in sync health. Keep the parent and child versions in relationship order. The two tables must be distinct, idle, use standard transfers and share one source and agent. A paused large schedule also blocks pairing. Resolve it in the individual settings before retrying.
2. Choose manual mode or a shared interval of 1 through 1,440 minutes. Each command requires a fresh request UUID. An identical retry returns the original receipt. A different command using the same UUID conflicts.
3. Read the pair list after changes. The response contains the operator flag `enabled` and a `pairs` array. Each entry has its ID, version, relationship ID, parent and child table IDs and `interval_minutes`. A null interval means manual. Match the table IDs to sync health to see the preserved individual intervals, methods and latest publications.
4. Use the [manual full refresh](#p10-04--manual-full-refresh) to update both publications together.
5. To resume independent work, unpair at the current pair version. Reload both mirrors, review the saved intervals and explicitly enable each desired mirror with its new version.

### Create

```json
{
  "request_id": "84a92f9b-ba2e-4b1e-8beb-a06690150a77",
  "change": {
    "action": "create",
    "relationship_id": "24d32f08-d09a-47df-aeca-cfcb080d68b7",
    "parent_version": 1,
    "child_version": 3,
    "cadence": { "mode": "manual" }
  }
}
```

### Change cadence or unpair

Send a new request with the same envelope. Replace `change` with one of the following objects and use the ID and current version from the server.

```json
{
  "action": "configure",
  "id": "27c7590a-f258-40ce-921b-f606f65f98ac",
  "expected_version": 1,
  "cadence": { "mode": "shared", "interval_minutes": 20 }
}
```

```json
{
  "action": "unpair",
  "id": "27c7590a-f258-40ce-921b-f606f65f98ac",
  "expected_version": 2
}
```

Creation returns version 1. Configuration increments it. Unpair returns the removed ID, its final version and `removed: true`. Membership changes increment both mirror versions. Stale requests, overlapping pairs, active work and individual sync or settings requests on paired members return HTTP 409. Read current state before submitting another command.

## Verification

The [migration](../crates/metadata/migrations/0051_mirror_pairs.sql) starts with no pairs. The database requires paired members to be paused with no next run and standard transfer size. The [command](../crates/managed/src/sync/pairs.rs) locks members in table ID order, checks active work after both locks, and commits membership, pauses, audit, outbox and request receipt together.

Run the following checks against the disposable development stack with Node.js 24 and Docker. The mixed report check also uses Chromium.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:migrations
npm run test:sync:pairs
npm run test:sync:pair-schedule
npm run test:sync:pair-recovery
npm run test:sync:schedule-options
npm run test:sync:mixed-reports
```

The [upgrade test](../scripts/migration-checks.mjs) interrupts migration 51, checks rollback at schema 50, and verifies repeat migration with six unchanged mirror definitions and grants. It includes a large schedule with missed intervals. No pair is created during upgrade.

The [membership test](../scripts/mirror-pairs.mjs) imports three linked PostgreSQL tables. Two concurrent creates produce one pair and one conflict. A second relationship using the child as its parent cannot claim it. A forced outbox failure rolls back both pauses. The suite also checks stale versions, request replay, active runs, mismatched sources, large schedules, restricted access, individual requests and recovery through a second API with the switch off.

## P10-03 · Pair authorization

Creating a pair or changing its cadence now requires valid authority for both mirrors. The API checks the current owner, both saved grants, both managed tables and the two mapped fields of the imported relationship. A grant delegated for one mirror cannot authorize its partner. If a credential has expired or been revoked, an owner can still unpair, review the individual settings and save fresh authorizations. Re-enabling an individual schedule remains an explicit action.

The [server authorization checks](../crates/managed/src/sync/pair_access.rs) keep the initiating owner separate from the [member grants](../crates/metadata/src/identity.rs). They bind the pair and relationship versions, table and mirror versions, grant identities, source and agent versions, connector, registered target, reviewed source tables and column mappings. The source must be enabled and its agent enrolled and unrevoked. The agent still enforces its local allowlist on each read.

A full read uses the two bound tables in stable ID order. Before publication the server reacquires locks and compares current authority with the dispatch state. A final check inside the transaction covers expiry during the writes. A failed check rolls back the transaction. Both mirrors remain paused and their previous publications stay available.

The worker stores a fingerprint of the original authorization state with the run. If a later check differs, both members fail together. The fingerprint contains no reusable credential.

### Reproduce the authorization test

With the development databases and API image prepared as above, run `npm run test:sync:pair-auth`. The [fixture](../scripts/pair-access.mjs) creates two distinct delegated grants and gives a viewer access to the child only. Pair listing, configuration, sync health and run history return generic denials. The relationship graph omits the inaccessible parent and its relationship.

The command runs the [Rust transaction test](../crates/managed/src/sync/pair_access_test.rs) against a disposable PostgreSQL workspace with a real agent. The standalone Rust suite skips this fixture because it requires the live test database. The dedicated CI step runs it explicitly.

| Change after both snapshots reach staging | Expected outcome |
| --- | --- |
| Source table changes, source disabled, source version changes or agent version changes | Reject all four cases |
| Owner loses role, token becomes restricted, token revoked, member grant expires or either grant is revoked | Reject all six cases |
| Pair, relationship or either mirror version changes | Reject all four cases |

All 14 cases preserved both previous publication IDs. A separate test invalidated a grant inside the transaction after both provisional writes. The final check rolled back both writes. With authority intact, both publication IDs advanced and no staging rows remained.

## P10-04 · Manual full refresh

Use `startPairRefresh(workspace, body, token)` from the [TypeScript client](../packages/api-client/src/index.ts) or send `POST /api/v1/workspaces/{workspace}/sync/pairs/refresh`. Supply the current pair ID and version from the pair list.

```json
{
  "request_id": "4403c6d8-0acd-4c92-976c-2713ab5db210",
  "id": "27c7590a-f258-40ce-921b-f606f65f98ac",
  "expected_version": 2
}
```

The receipt contains a shared `pair_run_id` and two queued `members`. Match each member by `table_id`. To follow progress, use `GET /api/v1/workspaces/{workspace}/tables/{id}/sync/runs` and match the same `pair_run_id`. Repeating the identical request returns the original receipt, even after publication. Use a fresh request UUID for a new refresh.

By default both members use full snapshots. Each has its own standard limit of 1,000 rows and 524,288 encoded result bytes. The saved methods and intervals stay unchanged. A second run, cadence change, unpair or single-member cancellation conflicts while the pair is busy. Owners can [cancel the whole pair run](#p10-07--cancellation-and-recovery).

### Publication and failure

[Migration 52](../crates/metadata/migrations/0052_pair_runs.sql) connects both member runs to one durable record. The [worker](../crates/managed/src/sync/pair_runs.rs) claims the shared run, validates current authority, and queues the two approved source reads. Both results must arrive and pass validation before staging commits. The worker checks row counts, local conflicts and authorization before committing both publications, history and events together. The source can change between reads. Both capture times remain available alongside one warehouse publication time.

A rejected snapshot or changed authorization fails both runs and clears staging. A transient storage failure rolls back the publication attempt and leaves both staged results available for worker retry. Readers continue to see the previous pair in either case.

### Regression checks

Run `npm run test:sync:pair-full` with the disposable stack described above. The [integration test](../scripts/pair-full.mjs) uses the [independent publication fixture](phase-10-baseline.md). A paired report should move directly from North with one volume and 100 pages to South with two volumes and 140 pages.

The PostgreSQL test injects a failure after the first mirror update and checks that both prior publication IDs and all three staging rows survive. On retry it holds the transaction between writes, starts a competing worker and sends five report requests. It checks the previous totals during contention and the new totals after commit. Replaying the command and running the worker again must leave exactly two publication events, one per member.

The December 30, 2026 local run passed 319 API assertions including the shared identity checks. PostgreSQL, MySQL and SQLite published both mirrors together. The PostgreSQL fixture also verified rollback after owner expiry, rejected a source version change while staged, and rejected an oversized result from either member. Two 1,000-row members staged 2,000 rows and published successfully. Staging was empty afterward.

## P10-05 · Incremental refresh

Set `use_saved_methods` to `true` in the [manual refresh request](#p10-04--manual-full-refresh) to use each mirror’s saved method. Check `incremental` on each member in the receipt. A pair can have two incremental members, two full members or one of each. Omit the option or set it to `false` for a full refresh of both. Changing the option requires a new request ID. Neither choice changes the saved settings.

An incremental read uses the last published hashes for that table. The agent scans the selected rows and returns changed values and unchanged keys. Both count toward the standard row limit. Unchanged records retain their revisions. Missing keys mark records absent, and returning keys reuse the same local record and annotations. A changed foreign key moves the record to its new group when the pair publishes.

If a source-owned value has changed in the warehouse, both runs fail with `warehouse_conflict`. Look for `conflict_record_id` on the affected member. The worker discards both staged results, including unchanged keys. Both published checkpoints and local notes survive. Investigate the local edit and restore the expected source-owned value before starting a fresh request.

Run `npm run test:sync:pair-incremental` on the disposable stack. The [integration test](../scripts/pair-incremental.mjs) checks staged row and key counts, report totals before and after relinking, disappearance and return, a conflict after staging, retry and a final unchanged refresh. It compares both publication pointers, timestamps and record metadata across failure and checks a local note on each mirror.

The local run passed on PostgreSQL, MySQL and SQLite with 625 API assertions including the shared identity checks. A volume moved from North to South, disappeared and returned with its original record ID. After a conflicting edit blocked publication, retry published the new West total of 120 pages. The final incremental reads transferred only unchanged keys.

## P10-06 · Shared schedule

Choose `{"mode":"shared","interval_minutes":20}` as the cadence when [creating or configuring a pair](#owner-workflow) to run every 20 minutes. The first refresh is due one interval after saving. Saving a new configuration resets the clock and its missed count. Both individual schedules remain paused. Each scheduled refresh uses the members’ saved methods and checks both grants. Each source read and publication uses its own member’s identity.

To pause future runs, configure the pair with `{"mode":"manual"}`. Wait for an active refresh to finish before changing the cadence or unpairing. Manual refresh remains available in either mode. Unpairing removes the shared clock and leaves both members paused.

[Migration 53](../crates/metadata/migrations/0053_pair_schedule.sql) initializes previously saved shared intervals one interval after upgrade. The worker skips pair scheduling while `ARCAVIN_MIRROR_PAIRS` is off. When enabled again, it can claim an overdue pair once. Review saved intervals before enabling the worker.

### Reading the pair list

| Field | Meaning |
| --- | --- |
| `next_run_at` | Next shared due time, or null in manual mode |
| `schedule_due_at` | Original due time of the last scheduled attempt, including a blocked slot |
| `missed_intervals` | Skipped slots at the latest scheduled attempt, plus any slots crossed while refreshing |
| `schedule_blocked_reason` | `schedule_authorization_unavailable` when the worker could not validate the pair, source or grants before admission |

The [worker](../crates/managed/src/sync/pair_runs.rs) locks a due pair and reserves both members in the same transaction that advances the clock. Competing workers skip locked pairs. The next due time stays aligned to the saved interval. For example, if a 20-minute schedule due at 10:00 first runs at 10:43, it runs once, counts two missed intervals and sets 11:00 as the next due time. A manual refresh that crosses 11:00 skips that slot and leaves 11:20 due. A blocked attempt counts every elapsed slot and starts neither member. The prior publications remain available. If a grant is revoked, unpair and review the individual authorizations before pairing again.

Use `npm run test:sync:pair-schedule` on the disposable stack. The [test](../scripts/pair-schedule.mjs) moves due times in the test database and starts fresh worker processes between steps. It races two manual requests and two workers, checks a third independent schedule, verifies separate grants for full and incremental reads, and exercises pause, resume, blocked dispatch and unpairing.

The local PostgreSQL run passed 196 API assertions including the shared identity checks. The scheduled pair skipped two intervals at admission and three during the refresh. The independent mirror published during the same test. Revoking the child grant blocked both members and counted three elapsed slots without creating another run.

## P10-07 · Cancellation and recovery

An owner can cancel a queued, extracting or staged refresh, including a scheduled refresh. Find the active `pair_run_id` in either member’s run history or the refresh receipt. Use `cancelPairRefresh(workspace, body, token)` or send `POST /api/v1/workspaces/{workspace}/sync/pairs/cancel`.

```json
{
  "request_id": "265e43a1-c944-4f31-918c-decdd265a873",
  "pair_run_id": "88288eb6-d253-48de-8fac-af7ffa19923f"
}
```

The [cancellation command](../crates/managed/src/sync/pair_cancel.rs) returns both members with state `cancelled` and reason `owner_cancelled`. The two published snapshots stay available. Cancellation leaves the shared interval in place and skips slots crossed during the run. To pause future refreshes, set the cadence to manual after cancellation.

If the response is lost, repeat the exact request with the same request ID. A new request for a run that has already finished returns HTTP 409. Check the member histories to see whether publication or cancellation committed. A stale cancellation cannot affect a later attempt.

### Recovery behavior

- **Disconnect.** A new reader lease can take over after the old lease expires. The gateway rejects replies from a superseded lease. A source query may finish after cancellation, but the result cannot publish.
- **Timeout.** An expired read job fails both members with `agent_timeout`. An expired pair member fails both with `run_expired`. The worker checks the run deadline again after writing both snapshots, while it can still roll back.
- **Failure or cancellation.** Both reservations are released. The worker or cancellation command clears staged rows, unchanged keys, job results and leases. To retry, send a [new refresh request](#p10-04--manual-full-refresh) with a fresh request ID. Incremental reads use the last committed checkpoints.
- **Worker restart.** If publication was interrupted before commit, the next worker can resume the same staged run while it remains valid. A committed run is already terminal. Replaying its original start request returns the original receipt. Read current status from run history.

Run `npm run test:sync:pair-recovery` on a disposable stack. The [PostgreSQL fixture](../scripts/pair-recovery.mjs) pauses the reader, exercises late replies through the gateway, forces an outbox failure during cancellation and checks manual and scheduled cleanup. It kills a worker between provisional writes and terminates its sleeping database session, then kills a replacement worker after both publications commit. It compares both checkpoints across failed attempts and checks each member’s terminal event in the audit log and outbox.

The local recovery run passed 230 API assertions including shared identity checks. Eight pair runs covered four cancellations, three timeouts and one successful retry. The committed retry updated one parent and inserted one child. Restart and request replay produced no duplicate publication events.

## P10-08 · Studio controls

Open [Synchronization](studio-administration.md#manage-a-mirror-pair) to manage pairs. The operator switch controls creation, schedule changes and refresh. Owners can still inspect, cancel and unpair when the switch is off. The table panel shows history and directs owners to the pair controls while paired.

Studio sends both reviewed mirror versions on creation and the reviewed pair version on schedule changes or removal. A retry includes `retry_pair_run_id`. Under the member locks the server checks that both latest runs belong to that attempt and are failed or cancelled. A stale retry returns HTTP 409 even if the pair settings have stayed the same. Cancellation always targets a specific pair run.

Run `npm run test:sync:pair-studio` with the disposable stack and Chromium. The [browser check](../scripts/pair-studio.mjs) covers keyboard navigation, a 375-pixel viewport, status announcements in the accessibility tree, both histories, a second session with stale settings, cancellation, timeout recovery, a stale retry, a one-time full refresh and paused unpairing. Automated accessibility checks cover the preview, failure and history panels. The [physical phone checks](pair-resources.md#physical-phone-checklist) cover spoken status and VoiceOver cursor placement.

The local Studio run passed 132 API assertions including the shared identity checks. Chromium rejected a stale interval edit and a retry after successful recovery. A revoked member grant showed the blocked schedule and repair instructions. Both tables stayed paused after unpairing. The three automated accessibility scans reported no violations in the pair panel. The test saves narrow-screen captures in `.local/p10-08/`.

## P10-09 · Reports and exports

A related report shows **Awaiting first paired publication** until both current publications come from one run of this pair. After that, it shows **Published together**. Staging, cancellation and failed attempts leave the previous published values and capture times in place. A shared publication time describes the warehouse commit. Check each source capture time separately.

Studio reads all dashboard charts and summaries through the [combined dashboard query](../crates/managed/src/interfaces/dashboard.rs). The query uses a single repeatable-read transaction and rechecks access to the selected relationship, fields and publication. Studio waits for a matching page refresh if the base mirror changes between reading the page and reading the dashboard. Exporting CSV performs a fresh authorized read, so a later download may contain a newer complete publication.

- Grouped results include `paired_publication` only for the selected paired relationship. The [query](../crates/managed/src/summaries.rs) checks both published run IDs against the same pair run. It omits pair and run identifiers from the report.
- A formula summary with `calculation_pending` set to true uses values calculated from the current snapshot while the background cache updates. Studio and the CSV Notes column mark this state. Once the cache reaches the current generation, the notice clears.
- Revoking access to the parent label blocks subsequent related queries and exports. Studio removes the affected published dashboard on its next access check. Existing downloaded files remain with their recipients.

Run `npm run test:sync:pair-reports` and `npm run test:sync:mixed-reports` on the disposable stack. The [paired test](../scripts/pair-reports.mjs) shares the [independent fixture](phase-10-baseline.md). It holds a viewer’s export transaction open, commits the pair, then releases the reader. The old transaction must still return North, one volume and 100 pages. A fresh query must return South, two volumes and 140 pages. The formula doubles the page count. Its total must move from 200 to 280 and stay at 280 after background calculation. The test writes its manifest and Studio CSV downloads to `.local/p10-09/`.

Pair admission and publication lock the child catalog row before its parent, matching the order used by related reports. Mirror reservations and run bindings stay in table ID order. The test holds the child as a reader, starts pair admission and requires the parent to remain immediately readable while the writer waits.

PostgreSQL, MySQL and SQLite passed locally. The paired suite completed 364 API assertions including shared identity checks. All 15 [paired downloads](evidence/p10-09/baseline.json) and 27 independent downloads matched their checkpoints. Compare the [failed refresh](evidence/p10-09/postgresql-paired-failed.csv) with the [recovered publication](evidence/p10-09/postgresql-paired-recovered.csv) and [cached result](evidence/p10-09/postgresql-paired-cached.csv). Only the independent runs showed North with 140 pages. The final concurrent checks recorded no warehouse deadlocks.
